/**
 * assignments.js
 * Counselor-Student Assignment System UI Controller:
 * - Student Allocation / Manage Students (Centralized registration list, multi-select, Assign to Me)
 * - My Students Dashboard (Strictly logged-in counselor's assigned students + complete profiles)
 * - Assignment Requests & History
 * - Administrator Oversight (Counselor counts, specific assign, reassign preserving history, request approval)
 */

import { API } from "./api.js";
import { openStudentDrillDown } from "./modals.js";
import { state } from "./state.js";
import { debounce, escapeHtml, formatDateTime, showToast } from "./ui.js";

let allocationSelectedIds = new Set();
let lastOverviewCache = null;

export function initAssignmentListeners() {
  const triggerAllocRefresh = debounce(() => loadAllocationSection(), 250);
  ["alloc-search", "alloc-usn", "alloc-name"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", triggerAllocRefresh);
  });
  ["alloc-department", "alloc-semester", "alloc-status"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => loadAllocationSection());
  });

  document.getElementById("alloc-select-all")?.addEventListener("change", (e) => {
    const checked = e.target.checked;
    document.querySelectorAll(".alloc-row-check:not(:disabled)").forEach((cb) => {
      cb.checked = checked;
      const sid = parseInt(cb.value, 10);
      if (checked) allocationSelectedIds.add(sid);
      else allocationSelectedIds.delete(sid);
    });
    updateSelectionCounter();
  });

  document.getElementById("btn-alloc-assign-me")?.addEventListener("click", async () => {
    const ids = [...allocationSelectedIds];
    if (ids.length === 0) {
      showToast("Select at least one unassigned student first.", "warning");
      return;
    }
    try {
      const res = await API.assignStudentsToMe(ids);
      allocationSelectedIds.clear();
      showToast(res.message);
      await loadAllocationSection();
      await loadMyStudentsSection();
    } catch (err) {
      showToast("Assignment failed: " + err.message, "error");
      await loadAllocationSection();
    }
  });

  document.getElementById("btn-admin-assign")?.addEventListener("click", async () => {
    const ids = [...allocationSelectedIds];
    const counselorId = parseInt(document.getElementById("admin-alloc-counselor-select")?.value || "0", 10);
    if (ids.length === 0 || !counselorId) {
      showToast("Select unassigned students and choose a counselor.", "warning");
      return;
    }
    try {
      const res = await API.adminAssignStudents({
        student_ids: ids,
        counselor_id: counselorId,
        notes: "Allocated by Administrator",
      });
      allocationSelectedIds.clear();
      showToast(res.message);
      await loadAllocationSection();
    } catch (err) {
      showToast("Admin allocation failed: " + err.message, "error");
    }
  });

  document.getElementById("admin-reassign-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const studentId = parseInt(document.getElementById("admin-reassign-student")?.value || "0", 10);
    const newCounselorId = parseInt(document.getElementById("admin-reassign-counselor")?.value || "0", 10);
    const notes = document.getElementById("admin-reassign-notes")?.value.trim() || null;
    if (!studentId || !newCounselorId) {
      showToast("Choose both a student and target counselor.", "warning");
      return;
    }
    try {
      const updated = await API.adminReassignStudent({
        student_id: studentId,
        new_counselor_id: newCounselorId,
        notes,
      });
      e.target.reset();
      showToast(`Reassigned ${updated.name} (${updated.usn}) to ${updated.assigned_counselor_name}. All history preserved.`);
      await loadAllocationSection();
    } catch (err) {
      showToast("Reassignment failed: " + err.message, "error");
    }
  });

  document.getElementById("req-type-select")?.addEventListener("change", (e) => {
    document
      .getElementById("req-target-counselor-wrap")
      ?.classList.toggle("hidden", e.target.value !== "REASSIGN");
  });

  document.getElementById("req-reassign-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const studentId = parseInt(document.getElementById("req-student-select")?.value || "0", 10);
    const requestType = document.getElementById("req-type-select")?.value || "REASSIGN";
    const targetVal = document.getElementById("req-target-counselor")?.value;
    const reason = document.getElementById("req-reason")?.value.trim() || "";
    if (!studentId || !reason) {
      showToast("Select a student and provide a reason.", "warning");
      return;
    }
    if (requestType === "REASSIGN" && !targetVal) {
      showToast("Select a Target Counselor to reassign this student to.", "warning");
      return;
    }
    try {
      await API.createAssignmentRequest({
        student_id: studentId,
        request_type: requestType,
        target_counselor_id: requestType === "REASSIGN" && targetVal ? parseInt(targetVal, 10) : null,
        reason,
      });
      e.target.reset();
      showToast("Assignment request submitted for administrator review.");
      await loadAllocationSection();
    } catch (err) {
      showToast("Request failed: " + err.message, "error");
    }
  });

  const triggerMyRefresh = debounce(() => loadMyStudentsSection(), 250);
  document.getElementById("my-students-search")?.addEventListener("input", triggerMyRefresh);
  document.getElementById("my-students-risk-filter")?.addEventListener("change", () => loadMyStudentsSection());
}

function updateSelectionCounter() {
  const el = document.getElementById("alloc-selected-count");
  if (el) el.textContent = `${allocationSelectedIds.size} selected`;
}

export async function loadAllocationSection() {
  const role = state.authenticatedUser?.role;
  const isAdmin = role === "admin";

  document.getElementById("admin-allocation-panel")?.classList.toggle("hidden", !isAdmin);
  document.getElementById("btn-alloc-assign-me")?.classList.toggle("hidden", isAdmin);
  document.getElementById("counselor-request-panel")?.classList.toggle("hidden", isAdmin);

  const opts = {
    search: document.getElementById("alloc-search")?.value.trim() || "",
    usn: document.getElementById("alloc-usn")?.value.trim() || "",
    name: document.getElementById("alloc-name")?.value.trim() || "",
    department: document.getElementById("alloc-department")?.value || "ALL",
    semester: document.getElementById("alloc-semester")?.value || "",
    assignmentStatus: document.getElementById("alloc-status")?.value || "Unassigned",
  };

  try {
    const [overview, rows, allRows, requests, history] = await Promise.all([
      API.getAssignmentOverview(),
      API.getAllocationStudents(opts),
      API.getAllocationStudents({ assignmentStatus: "ALL" }),
      API.listAssignmentRequests("ALL"),
      API.getAssignmentHistory(null, 50),
    ]);

    lastOverviewCache = overview;
    renderOverviewAndDropdowns(overview, allRows);
    renderAllocationTable(rows, isAdmin);
    renderRequestsList(requests, isAdmin);
    renderHistoryList(history);
    populateAllocationDepartmentFilter(allRows);
  } catch (err) {
    showToast("Failed to load student allocation: " + err.message, "error");
  }
}

function populateAllocationDepartmentFilter(allRows) {
  const sel = document.getElementById("alloc-department");
  if (!sel) return;
  const prev = sel.value || "ALL";
  const depts = [...new Set((allRows || []).map((r) => r.department).filter(Boolean))].sort();
  sel.innerHTML = `<option value="ALL">All Departments</option>` +
    depts.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

function renderOverviewAndDropdowns(overview, allRows) {
  const setTxt = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v ?? 0);
  };
  setTxt("alloc-kpi-total", overview.total_students);
  setTxt("alloc-kpi-unassigned", overview.unassigned_count);
  setTxt("alloc-kpi-assigned", overview.assigned_count);
  setTxt("alloc-kpi-requests", overview.pending_requests_count);

  const workloadEl = document.getElementById("admin-counselor-workloads");
  if (workloadEl) {
    const counselors = overview.counselors || [];
    workloadEl.innerHTML =
      counselors.length === 0
        ? `<p class="text-xs text-on-surface-variant italic">No active counselors registered yet.</p>`
        : counselors
            .map(
              (c) => `
              <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/40 flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0">
                  <div class="font-bold text-on-surface truncate">${escapeHtml(c.name)}</div>
                  <div class="text-[11px] text-on-surface-variant truncate">${escapeHtml(c.email)}</div>
                </div>
                <div class="text-right shrink-0">
                  <div class="font-display text-base font-extrabold text-primary">${c.assigned_count}</div>
                  <div class="text-[10px] text-on-surface-variant">Assigned (${c.pending_alerts} alerts)</div>
                </div>
              </div>`
            )
            .join("");
  }

  const counselorOpts =
    `<option value="">Select counselor...</option>` +
    (overview.counselors || [])
      .map((c) => `<option value="${c.counselor_id}">${escapeHtml(c.name)} (${c.assigned_count} students)</option>`)
      .join("");

  ["admin-alloc-counselor-select", "admin-reassign-counselor"].forEach((id) => {
    const sel = document.getElementById(id);
    if (sel) {
      const prev = sel.value;
      sel.innerHTML = counselorOpts;
      if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
    }
  });
  const reqTargetSel = document.getElementById("req-target-counselor");
  if (reqTargetSel) {
    const prev = reqTargetSel.value;
    const myId = state.authenticatedUser?.id;
    const targetOpts =
      `<option value="">Select target counselor...</option>` +
      (overview.counselors || [])
        .filter((c) => c.counselor_id !== myId)
        .map((c) => `<option value="${c.counselor_id}">${escapeHtml(c.name)} (${c.assigned_count} students)</option>`)
        .join("");
    reqTargetSel.innerHTML = targetOpts;
    if (prev && [...reqTargetSel.options].some((o) => o.value === prev)) reqTargetSel.value = prev;
  }

  const reassignStudentSel = document.getElementById("admin-reassign-student");
  if (reassignStudentSel) {
    const prev = reassignStudentSel.value;
    reassignStudentSel.innerHTML =
      `<option value="">Select student...</option>` +
      (allRows || [])
        .map(
          (s) =>
            `<option value="${s.student_id}">${escapeHtml(s.name)} (${escapeHtml(s.usn)}) — ${escapeHtml(
              s.assigned_counselor_name || "Unassigned"
            )}</option>`
        )
        .join("");
    if (prev && [...reassignStudentSel.options].some((o) => o.value === prev)) reassignStudentSel.value = prev;
  }
}

function renderAllocationTable(rows, isAdmin) {
  const tbody = document.getElementById("alloc-table-body");
  const selectAll = document.getElementById("alloc-select-all");
  if (selectAll) selectAll.checked = false;
  if (!tbody) return;

  if (!rows || rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center py-6 text-xs text-on-surface-variant italic">No students match the selected allocation filters.</td></tr>`;
    updateSelectionCounter();
    return;
  }

  tbody.innerHTML = rows
    .map((s) => {
      const isAssigned = s.assignment_status === "Assigned" || Boolean(s.assigned_counselor_id);
      const badgeClass = isAssigned ? "mp-badge-low" : "mp-badge-moderate";
      const statusText = isAssigned
        ? `Assigned (${s.assigned_counselor_name || "Counselor"})`
        : "Unassigned";
      const checked = allocationSelectedIds.has(s.student_id) && !isAssigned ? "checked" : "";

      let actionHtml = "";
      if (!isAssigned && !isAdmin) {
        actionHtml = `<button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-single-assign-me" data-sid="${s.student_id}">Assign to Me</button>`;
      } else if (isAssigned && isAdmin) {
        actionHtml = `<button type="button" class="mp-btn mp-btn-outline mp-btn-sm text-error btn-admin-unassign" data-sid="${s.student_id}">Remove Assignment</button>`;
      } else {
        actionHtml = `<span class="text-[11px] text-on-surface-variant">${isAssigned ? "Allocated" : "Select above"}</span>`;
      }

      return `
        <tr>
          <td>
            <input type="checkbox" class="alloc-row-check w-4 h-4 accent-primary cursor-pointer" value="${s.student_id}" ${checked} ${isAssigned ? "disabled" : ""} />
          </td>
          <td>
            <div class="font-bold text-xs text-on-surface">${escapeHtml(s.name)}</div>
            <div class="text-[11px] text-on-surface-variant">${escapeHtml(s.email)}</div>
          </td>
          <td class="font-mono text-xs text-primary font-semibold">${escapeHtml(s.usn)}</td>
          <td class="text-xs">${escapeHtml(s.department)}</td>
          <td class="text-xs">Yr ${s.year_of_study} • Sem ${s.semester}</td>
          <td class="text-xs">${escapeHtml(s.phone || "—")}</td>
          <td class="text-xs text-on-surface-variant whitespace-nowrap">${escapeHtml(formatDateTime(s.registered_at))}</td>
          <td><span class="mp-badge ${badgeClass}">${escapeHtml(statusText)}</span></td>
          <td class="text-right">${actionHtml}</td>
        </tr>`;
    })
    .join("");

  tbody.querySelectorAll(".alloc-row-check").forEach((cb) => {
    cb.addEventListener("change", () => {
      const sid = parseInt(cb.value, 10);
      if (cb.checked) allocationSelectedIds.add(sid);
      else allocationSelectedIds.delete(sid);
      updateSelectionCounter();
    });
  });

  tbody.querySelectorAll(".btn-single-assign-me").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = parseInt(btn.dataset.sid, 10);
      try {
        const res = await API.assignStudentsToMe([sid]);
        allocationSelectedIds.delete(sid);
        showToast(res.message);
        await loadAllocationSection();
        await loadMyStudentsSection();
      } catch (err) {
        showToast("Assignment blocked: " + err.message, "error");
        await loadAllocationSection();
      }
    });
  });

  tbody.querySelectorAll(".btn-admin-unassign").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = parseInt(btn.dataset.sid, 10);
      try {
        await API.unassignStudent(sid, "Removed by Administrator");
        showToast("Assignment removed; student returned to Unassigned pool.");
        await loadAllocationSection();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  updateSelectionCounter();
}

export async function loadMyStudentsSection() {
  const container = document.getElementById("my-students-grid");
  const reqStudentSel = document.getElementById("req-student-select");
  if (!container) return;

  const opts = {
    search: document.getElementById("my-students-search")?.value.trim() || "",
    riskFilter: document.getElementById("my-students-risk-filter")?.value || "ALL",
  };

  try {
    const students = await API.getMyAssignedStudents(opts);

    if (reqStudentSel) {
      const prev = reqStudentSel.value;
      reqStudentSel.innerHTML =
        `<option value="">Select your assigned student...</option>` +
        (students || [])
          .map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.usn)})</option>`)
          .join("");
      if (prev && [...reqStudentSel.options].some((o) => o.value === prev)) reqStudentSel.value = prev;
    }

    if (!students || students.length === 0) {
      container.innerHTML = `
        <div class="mp-empty-state col-span-full">
          <span class="material-symbols-outlined text-3xl text-primary/60">group_add</span>
          <p class="text-xs font-semibold text-on-surface">No Assigned Students Found</p>
          <p class="text-[11px] text-on-surface-variant">Open <strong>Student Allocation</strong> to claim unassigned students into your supervision list.</p>
        </div>`;
      return;
    }

    container.innerHTML = students
      .map((s) => {
        const tierClass =
          s.latest_risk_level === "High"
            ? "mp-badge-high"
            : s.latest_risk_level === "Moderate"
            ? "mp-badge-moderate"
            : s.latest_risk_level === "Low"
            ? "mp-badge-low"
            : "mp-badge-neutral";
        const scoreTxt =
          s.latest_risk_score_value !== null && s.latest_risk_score_value !== undefined
            ? `${Number(s.latest_risk_score_value).toFixed(0)}%`
            : "Unassessed";
        return `
          <div class="mp-card p-5 space-y-3 flex flex-col justify-between">
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <h4 class="font-display text-base font-bold text-on-surface">${escapeHtml(s.name)}</h4>
                  <div class="text-[11px] font-mono text-primary font-semibold">${escapeHtml(s.usn)} • ${escapeHtml(s.department)} • Sem ${s.semester}</div>
                </div>
                <span class="mp-badge ${tierClass}">${escapeHtml(s.latest_risk_level)} (${scoreTxt})</span>
              </div>
              <div class="grid grid-cols-2 gap-2 text-[11px] bg-surface-container p-2.5 rounded-xl">
                <div><span class="text-on-surface-variant block">Contact</span><strong>${escapeHtml(s.phone || "No phone")}</strong></div>
                <div><span class="text-on-surface-variant block">Pending Alerts</span><strong class="${(s.open_alerts_count || 0) > 0 ? "text-error" : "text-on-surface"}">${s.open_alerts_count ?? 0}</strong></div>
                <div><span class="text-on-surface-variant block">Assessments</span><strong>${s.total_assessments ?? 0}</strong></div>
                <div><span class="text-on-surface-variant block">Last Assessment</span><strong>${s.last_assessment_at ? escapeHtml(formatDateTime(s.last_assessment_at)) : "None"}</strong></div>
              </div>
              <div class="text-[11px] text-on-surface-variant">
                Latest update: <strong>${s.last_activity_at ? escapeHtml(formatDateTime(s.last_activity_at)) : "—"}</strong> • Status: <strong>${escapeHtml(s.counselor_status)}</strong>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-outline-variant/30">
              <button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-my-open-profile" data-sid="${s.id}">View Profile</button>
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm text-error btn-my-release" data-sid="${s.id}">Release</button>
            </div>
          </div>`;
      })
      .join("");

    container.querySelectorAll(".btn-my-open-profile").forEach((btn) =>
      btn.addEventListener("click", () =>
        openStudentDrillDown(parseInt(btn.dataset.sid, 10), loadMyStudentsSection)
      )
    );
    container.querySelectorAll(".btn-my-release").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try {
          await API.unassignStudent(parseInt(btn.dataset.sid, 10), "Released by counselor");
          showToast("Student released back to the Unassigned allocation pool.");
          await loadMyStudentsSection();
          await loadAllocationSection();
        } catch (err) {
          showToast(err.message, "error");
        }
      })
    );
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}

function renderRequestsList(requests, isAdmin) {
  const el = document.getElementById("assignment-requests-list");
  if (!el) return;
  if (!requests || requests.length === 0) {
    el.innerHTML = `<p class="text-xs text-on-surface-variant italic">No reassignment or release requests found.</p>`;
    return;
  }

  el.innerHTML = requests
    .map((r) => {
      const badge =
        r.status === "Approved"
          ? "mp-badge-low"
          : r.status === "Rejected"
          ? "mp-badge-high"
          : "mp-badge-moderate";
      const adminBtns =
        isAdmin && r.status === "Pending"
          ? `<div class="flex flex-wrap items-center gap-1.5 pt-1">
               ${
                 r.request_type !== "RELEASE" && !r.target_counselor_id
                   ? `<select class="mp-select text-xs py-1 px-2 req-approve-target" data-id="${r.id}">
                        <option value="">Choose target counselor...</option>
                        ${(lastOverviewCache?.counselors || [])
                          .filter((c) => c.counselor_id !== r.requesting_counselor_id)
                          .map((c) => `<option value="${c.counselor_id}">${escapeHtml(c.name)} (${c.assigned_count})</option>`)
                          .join("")}
                      </select>`
                   : ""
               }
               <button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-req-approve" data-id="${r.id}" data-type="${escapeHtml(r.request_type)}" data-target="${r.target_counselor_id || ""}">Approve</button>
               <button type="button" class="mp-btn mp-btn-outline mp-btn-sm text-error btn-req-reject" data-id="${r.id}">Reject</button>
             </div>`
          : "";
      return `
        <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/40 text-xs space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-bold text-on-surface">${escapeHtml(r.student_name)} (${escapeHtml(r.usn)}) • ${escapeHtml(r.request_type)}</span>
            <span class="mp-badge ${badge}">${escapeHtml(r.status)}</span>
          </div>
          <div class="text-[11px] text-on-surface-variant">
            By <strong>${escapeHtml(r.requesting_counselor_name)}</strong>${
              r.target_counselor_name ? ` → Target: <strong>${escapeHtml(r.target_counselor_name)}</strong>` : ""
            } • ${escapeHtml(formatDateTime(r.created_at))}
          </div>
          <p class="text-on-surface-variant">${escapeHtml(r.reason)}</p>
          ${adminBtns}
        </div>`;
    })
    .join("");

  el.querySelectorAll(".btn-req-approve").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const reqId = parseInt(btn.dataset.id, 10);
      const reqType = btn.dataset.type || "REASSIGN";
      const cardSel = el.querySelector(`.req-approve-target[data-id="${reqId}"]`);
      const targetId = btn.dataset.target
        ? parseInt(btn.dataset.target, 10)
        : cardSel?.value
        ? parseInt(cardSel.value, 10)
        : null;
      if (reqType !== "RELEASE" && !targetId) {
        showToast("Choose a target counselor before approving this transfer request.", "warning");
        return;
      }
      try {
        await API.reviewAssignmentRequest(reqId, {
          decision: "Approved",
          target_counselor_id: targetId,
          review_notes: "Approved by Administrator",
        });
        showToast(
          reqType === "RELEASE"
            ? "Release approved; student returned to Unassigned pool."
            : "Transfer approved; student reassigned to the target counselor."
        );
        await loadAllocationSection();
        await loadMyStudentsSection();
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );
  el.querySelectorAll(".btn-req-reject").forEach((btn) =>
    btn.addEventListener("click", async () => {
      try {
        await API.reviewAssignmentRequest(parseInt(btn.dataset.id, 10), {
          decision: "Rejected",
          review_notes: "Rejected by Administrator",
        });
        showToast("Assignment request rejected.");
        await loadAllocationSection();
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );
}

function renderHistoryList(history) {
  const el = document.getElementById("assignment-history-list");
  if (!el) return;
  if (!history || history.length === 0) {
    el.innerHTML = `<p class="text-xs text-on-surface-variant italic">No assignment changes recorded yet.</p>`;
    return;
  }

  el.innerHTML = history
    .map(
      (h) => `
      <div class="p-2.5 rounded-lg bg-surface-container flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <span class="mp-badge mp-badge-info mr-1">${escapeHtml(h.action)}</span>
          <strong>${escapeHtml(h.student_name)}</strong> (${escapeHtml(h.usn)})
          <span class="text-on-surface-variant">
            ${h.previous_counselor_name ? `from ${escapeHtml(h.previous_counselor_name)}` : ""}
            ${h.counselor_name ? `→ ${escapeHtml(h.counselor_name)}` : ""}
            ${h.notes ? `• ${escapeHtml(h.notes)}` : ""}
          </span>
        </div>
        <span class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(h.created_at))}</span>
      </div>`
    )
    .join("");
}
