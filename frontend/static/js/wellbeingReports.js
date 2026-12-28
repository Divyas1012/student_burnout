/**
 * wellbeingReports.js
 * Complete Student Wellbeing & Progress Monitoring System (Replaces Daily Pulse):
 * - 5-Section Structured Student Wellbeing Report (A: Emotional, B: Academic, C: Lifestyle, D: Personal, E: Support)
 * - Independent "Request Counselor Support" Flow
 * - Weekly Cadence Reminders & Configurable Submission Frequency
 * - "My Wellbeing Progress" with Chart.js Trends & Previous-vs-Latest Report Comparison
 * - Counselor Student Wellbeing Monitoring Dashboard (5 Non-Diagnostic Categories, Support Interventions, Drilldown Tab)
 */

import { API } from "./api.js";
import { openStudentDrillDown } from "./modals.js";
import { state, updateStoredUser } from "./state.js";
import { escapeHtml, formatDateTime, showToast, showUnassignedCounselorPopup } from "./ui.js";

let wbProgressChart = null;
let activeWbCategoryFilter = "ALL";
let dashboardCache = null;
let wellbeingActionHooks = { onRespondToStudent: null };

async function ensureStudentCounselorAssigned() {
  if (state.authenticatedUser?.role !== "student") return true;
  if (state.currentStudentProfile?.assigned_counselor_id || state.authenticatedUser?.assigned_counselor_id) {
    return true;
  }
  try {
    const freshUser = await API.getMe();
    if (freshUser) {
      updateStoredUser(freshUser);
      state.currentStudentProfile = freshUser;
      const counselorEl = document.getElementById("hero-assigned-counselor");
      if (counselorEl) {
        counselorEl.textContent = freshUser.assigned_counselor_name
          ? `Assigned Counselor: ${freshUser.assigned_counselor_name}`
          : "Counselor Allocation: Pending Assignment";
      }
      return Boolean(freshUser.assigned_counselor_id);
    }
  } catch {
    // Fall through to cached state
  }
  return Boolean(state.currentStudentProfile?.assigned_counselor_id || state.authenticatedUser?.assigned_counselor_id);
}

export function registerWellbeingActionHooks(hooks = {}) {
  wellbeingActionHooks = { ...wellbeingActionHooks, ...hooks };
}

// =========================================================================
// STUDENT: WEEKLY REPORT FORM, STANDALONE SUPPORT REQUEST, PROGRESS CHARTS
// =========================================================================

export function initWellbeingReportsListeners() {
  document.querySelectorAll(".wb-subtab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchStudentWellbeingTab(btn.dataset.tab));
  });

  // Independent "Request Counselor Support" buttons (Dashboard & Wellbeing Report page)
  document.querySelectorAll(".btn-open-support-request").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!(await ensureStudentCounselorAssigned())) {
        showUnassignedCounselorPopup();
        return;
      }
      document.getElementById("support-request-modal")?.classList.remove("hidden");
    });
  });

  document.getElementById("support-request-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!(await ensureStudentCounselorAssigned())) {
      document.getElementById("support-request-modal")?.classList.add("hidden");
      showUnassignedCounselorPopup();
      return;
    }
    const types = [...document.querySelectorAll(".sr-type-cb:checked")].map((cb) => cb.value);
    const msg = document.getElementById("sr-message")?.value.trim() || "";
    if (!msg) {
      showToast("Please describe how your counselor can support you.", "warning");
      return;
    }
    const submitBtn = document.getElementById("btn-submit-support-request");
    if (submitBtn) submitBtn.disabled = true;
    try {
      await API.requestCounselorSupport({
        support_types: types.length ? types : ["I want to speak with my counselor."],
        message: msg,
      });
      e.target.reset();
      document.getElementById("support-request-modal")?.classList.add("hidden");
      showToast("Support request sent to your assigned counselor.");
      await loadStudentWellbeingPage();
    } catch (err) {
      if ((err.message || "").toLowerCase().includes("not assigned")) {
        document.getElementById("support-request-modal")?.classList.add("hidden");
        showUnassignedCounselorPopup();
      } else {
        showToast("Failed to submit support request: " + err.message, "error");
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("wellbeing-report-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("btn-submit-wellbeing-report");
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="material-symbols-outlined text-base animate-spin">refresh</span><span>Submitting Report...</span>`;
    }

    const payload = {
      // Section A
      emotional_state: document.getElementById("wb-a-emotional-state")?.value || "Balanced",
      stress_level: parseInt(document.getElementById("wb-a-stress")?.value || "5", 10),
      motivation_level: parseInt(document.getElementById("wb-a-motivation")?.value || "6", 10),
      concentration_difficulty: document.getElementById("wb-a-concentration")?.value || "Mild",
      loneliness_level: document.getElementById("wb-a-loneliness")?.value || "Rarely",
      daily_activity_interest: document.getElementById("wb-a-interest")?.value || "Moderate",
      wants_counselor_discussion: Boolean(document.getElementById("wb-a-wants-talk")?.checked),
      emotional_private_note: document.getElementById("wb-a-note")?.value.trim() || null,

      // Section B
      subject_understanding_difficulty: parseInt(document.getElementById("wb-b-subject-diff")?.value || "4", 10),
      assignment_completion_status: document.getElementById("wb-b-assignments")?.value || "On Track",
      exam_prep_difficulty: parseInt(document.getElementById("wb-b-exam-diff")?.value || "5", 10),
      academic_workload_level: document.getElementById("wb-b-workload")?.value || "Moderate",
      attendance_difficulty: document.getElementById("wb-b-attendance")?.value || "None",
      time_management_rating: parseInt(document.getElementById("wb-b-time-mgmt")?.value || "6", 10),
      project_practical_difficulty: parseInt(document.getElementById("wb-b-project-diff")?.value || "4", 10),
      academic_motivation: parseInt(document.getElementById("wb-b-motivation")?.value || "6", 10),
      academic_progress_satisfaction: parseInt(document.getElementById("wb-b-satisfaction")?.value || "6", 10),
      biggest_academic_difficulties: [...document.querySelectorAll(".wb-acad-diff-cb:checked")].map((c) => c.value),

      // Section C
      sleep_hours: parseFloat(document.getElementById("wb-c-sleep-hours")?.value || "7"),
      sleep_quality_rating: document.getElementById("wb-c-sleep-quality")?.value || "Fair",
      meal_regularity: document.getElementById("wb-c-meals")?.value || "Regular",
      appetite_changes: document.getElementById("wb-c-appetite")?.value || "No Change",
      physical_activity_level: document.getElementById("wb-c-activity")?.value || "Moderate (2-3 days)",
      daily_screen_time_hours: parseFloat(document.getElementById("wb-c-screen")?.value || "5"),
      social_interaction_level: document.getElementById("wb-c-social")?.value || "Moderate",
      energy_level: parseInt(document.getElementById("wb-c-energy")?.value || "6", 10),
      routine_consistency: document.getElementById("wb-c-routine")?.value || "Consistent",

      // Section D
      personal_concerns: [...document.querySelectorAll(".wb-personal-cb:checked")].map((c) => c.value),
      social_support_availability: document.getElementById("wb-d-support-avail")?.value || "Moderate",
      personal_private_note: document.getElementById("wb-d-note")?.value.trim() || null,

      // Section E
      support_options: [...document.querySelectorAll(".wb-support-opt-cb:checked")].map((c) => c.value),
      private_message_to_counselor: document.getElementById("wb-e-message")?.value.trim() || null,
    };

    try {
      await API.submitWellbeingReport(payload);
      e.target.reset();
      showToast("Wellbeing & Progress Report submitted and shared with your assigned counselor.");
      await loadStudentWellbeingPage();
      switchStudentWellbeingTab("progress");
    } catch (err) {
      showToast("Error submitting wellbeing report: " + err.message, "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `<span class="material-symbols-outlined text-lg">send</span><span>Submit Wellbeing Report</span>`;
      }
    }
  });

  // Counselor Wellbeing Monitoring Controls
  document.querySelectorAll(".wb-cat-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeWbCategoryFilter = btn.dataset.cat || "ALL";
      document.querySelectorAll(".wb-cat-filter-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("bg-primary", active);
        b.classList.toggle("text-white", active);
        b.classList.toggle("bg-surface-container-high", !active);
        b.classList.toggle("text-on-surface-variant", !active);
      });
      if (dashboardCache) renderCounselorCategoryList(dashboardCache);
    });
  });

  document.getElementById("wb-cadence-days-select")?.addEventListener("change", async (e) => {
    const days = parseInt(e.target.value || "7", 10);
    try {
      await API.updateWellbeingFrequency({ frequency_days: days });
      showToast(`Weekly report cadence updated to every ${days} days.`);
      await loadCounselorWellbeingDashboard();
    } catch (err) {
      showToast("Failed to update cadence: " + err.message, "error");
    }
  });
}

export function switchStudentWellbeingTab(tabName) {
  const target = tabName === "progress" ? "progress" : "submit";
  document.querySelectorAll(".wb-subtab-btn").forEach((b) => {
    const active = b.dataset.tab === target;
    b.classList.toggle("bg-primary", active);
    b.classList.toggle("text-white", active);
    b.classList.toggle("bg-surface-container-high", !active);
    b.classList.toggle("text-on-surface-variant", !active);
  });
  document.getElementById("wb-panel-submit")?.classList.toggle("hidden", target !== "submit");
  document.getElementById("wb-panel-progress")?.classList.toggle("hidden", target !== "progress");
  if (target === "progress") {
    setTimeout(() => window.dispatchEvent(new Event("resize")), 40);
  }
}

export async function loadDashboardWellbeingSummary() {
  if (state.authenticatedUser?.role !== "student") return;
  const msgEl = document.getElementById("dash-wb-reminder-text");
  const badgeEl = document.getElementById("dash-wb-status-badge");
  if (!msgEl) return;

  try {
    const st = await API.getMyWellbeingStatus();
    msgEl.textContent = st.reminder_message;
    if (badgeEl) {
      badgeEl.textContent = st.counselor_requested_additional
        ? "Counselor Requested Update"
        : st.submitted_this_period
        ? "Weekly Report Logged"
        : "Weekly Report Due";
      badgeEl.className = `mp-badge ${
        st.counselor_requested_additional
          ? "mp-badge-high"
          : st.submitted_this_period
          ? "mp-badge-low"
          : "mp-badge-moderate"
      }`;
    }
  } catch {
    // Ignore
  }
}

export async function loadStudentWellbeingPage() {
  if (state.authenticatedUser?.role !== "student") return;
  try {
    const data = await API.getMyWellbeingReports();
    renderCadenceBanner(data.cadence);
    renderComparisonSection(data.comparison);
    renderStudentProgressChart(data.reports || []);
    renderStudentReportsHistory(data.reports || []);
    renderStudentSupportRequests(data.support_requests || []);
  } catch (err) {
    showToast("Could not load wellbeing progress: " + err.message, "error");
  }
}

function renderCadenceBanner(cadence) {
  const msgEl = document.getElementById("wb-cadence-reminder");
  const metaEl = document.getElementById("wb-cadence-meta");
  if (msgEl && cadence) msgEl.textContent = cadence.reminder_message;
  if (metaEl && cadence) {
    metaEl.textContent = `Schedule: Every ${cadence.frequency_days} days • Total Submitted: ${cadence.total_reports}${
      cadence.counselor_requested_additional ? " • Follow-Up Requested by Counselor" : ""
    }`;
  }
}

function renderComparisonSection(comp) {
  const box = document.getElementById("wb-comparison-box");
  const improvedEl = document.getElementById("wb-areas-improved");
  const supportEl = document.getElementById("wb-areas-support");
  const noteEl = document.getElementById("wb-comparison-note");
  if (!box) return;

  if (noteEl && comp?.comparison_note) noteEl.textContent = comp.comparison_note;

  if (!comp || !comp.has_comparison) {
    box.innerHTML = `<p class="text-xs text-on-surface-variant italic">${escapeHtml(comp?.comparison_note || "Submit at least two reports to compare progress over time.")}</p>`;
  } else {
    box.innerHTML = `
      <div class="mp-table-wrap">
        <table class="mp-table">
          <thead>
            <tr>
              <th>Indicator</th>
              <th>Previous Report</th>
              <th>Latest Report</th>
            </tr>
          </thead>
          <tbody>
            ${(comp.metrics || [])
              .map(
                (m) => `
                <tr>
                  <td class="font-semibold text-xs text-on-surface">${escapeHtml(m.metric)}</td>
                  <td class="text-xs text-on-surface-variant">${escapeHtml(m.previous)}</td>
                  <td class="text-xs font-bold text-primary">${escapeHtml(m.latest)}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`;
  }

  if (improvedEl) {
    const arr = comp?.areas_improved || [];
    improvedEl.innerHTML = arr.length
      ? arr.map((x) => `<li class="text-xs text-primary flex items-center gap-1.5"><span class="material-symbols-outlined text-sm">trending_up</span>${escapeHtml(x)}</li>`).join("")
      : `<li class="text-xs text-on-surface-variant italic">No verified upward shift across consecutive reports yet.</li>`;
  }
  if (supportEl) {
    const arr = comp?.areas_needing_support || [];
    supportEl.innerHTML = arr.length
      ? arr.map((x) => `<li class="text-xs text-tertiary flex items-center gap-1.5"><span class="material-symbols-outlined text-sm">support</span>${escapeHtml(x)}</li>`).join("")
      : `<li class="text-xs text-on-surface-variant italic">No urgent difficulty areas highlighted in latest report.</li>`;
  }
}

function renderStudentProgressChart(reports) {
  const canvas = document.getElementById("wb-progress-chart");
  if (!canvas || typeof Chart === "undefined") return;
  if (wbProgressChart) {
    wbProgressChart.destroy();
    wbProgressChart = null;
  }

  const ordered = [...reports].reverse();
  const ctx = canvas.getContext("2d");
  const labels = ordered.map((r) => new Date(r.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }));

  wbProgressChart = new Chart(ctx, {
    type: "line",
    data: {
      labels: labels.length ? labels : ["No Reports Yet"],
      datasets: [
        {
          label: "Stress (1–10)",
          data: ordered.map((r) => r.stress_level),
          borderColor: "#c52222",
          backgroundColor: "rgba(197,34,34,0.08)",
          tension: 0.3,
        },
        {
          label: "Motivation (1–10)",
          data: ordered.map((r) => r.motivation_level),
          borderColor: "#2f5d4a",
          backgroundColor: "rgba(47,93,74,0.08)",
          tension: 0.3,
        },
        {
          label: "Sleep (Hours)",
          data: ordered.map((r) => r.sleep_hours),
          borderColor: "#545582",
          borderDash: [5, 4],
          tension: 0.3,
        },
        {
          label: "Energy (1–10)",
          data: ordered.map((r) => r.energy_level),
          borderColor: "#8a5624",
          tension: 0.3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { min: 0, max: 14 } },
    },
  });
}

function renderStudentReportsHistory(reports) {
  const el = document.getElementById("wb-reports-history");
  if (!el) return;
  if (!reports.length) {
    el.innerHTML = `<div class="mp-empty-state"><p class="text-xs text-on-surface-variant">No wellbeing reports submitted yet.</p></div>`;
    return;
  }

  el.innerHTML = reports
    .map(
      (r) => `
      <div class="mp-card p-4 space-y-2 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-bold text-sm text-on-surface">${escapeHtml(r.emotional_state)}</span>
            <span class="mp-badge ${r.support_requested ? "mp-badge-high" : r.management_category === "Needs Attention" ? "mp-badge-moderate" : "mp-badge-low"}">${escapeHtml(r.management_category)}</span>
            ${r.is_requested_followup ? '<span class="mp-badge mp-badge-info">Requested Follow-Up</span>' : ""}
          </div>
          <span class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(r.created_at))}</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-surface-container p-2.5 rounded-xl">
          <div><span class="text-on-surface-variant block">Stress / Motivation</span><strong>${r.stress_level}/10 • ${r.motivation_level}/10</strong></div>
          <div><span class="text-on-surface-variant block">Workload / Tasks</span><strong>${escapeHtml(r.academic_workload_level)} • ${escapeHtml(r.assignment_completion_status)}</strong></div>
          <div><span class="text-on-surface-variant block">Sleep &amp; Routine</span><strong>${r.sleep_hours}h (${escapeHtml(r.sleep_quality_rating)})</strong></div>
          <div><span class="text-on-surface-variant block">Social Interaction</span><strong>${escapeHtml(r.social_interaction_level)}</strong></div>
        </div>
        ${r.biggest_academic_difficulties?.length ? `<div class="text-on-surface-variant"><strong>Academic Difficulties:</strong> ${escapeHtml(r.biggest_academic_difficulties.join(", "))}</div>` : ""}
        ${r.lifestyle_support_highlights?.length ? `<div class="text-primary text-[11px]"><strong>Lifestyle Notes:</strong> ${escapeHtml(r.lifestyle_support_highlights.join(" • "))}</div>` : ""}
        ${r.private_message_to_counselor ? `<div class="p-2 rounded-lg bg-surface-container text-on-surface-variant"><strong>Message to Counselor:</strong> ${escapeHtml(r.private_message_to_counselor)}</div>` : ""}
      </div>`
    )
    .join("");
}

function renderStudentSupportRequests(reqs) {
  const el = document.getElementById("wb-my-support-requests");
  if (!el) return;
  if (!reqs.length) {
    el.innerHTML = `<p class="text-xs text-on-surface-variant italic">No counselor support requests submitted yet.</p>`;
    return;
  }

  el.innerHTML = reqs
    .map(
      (sr) => `
      <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/40 text-xs space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-bold text-on-surface">${escapeHtml((sr.support_types || []).join(", ") || "Support Request")}</span>
          <span class="mp-badge ${sr.status === "Resolved" ? "mp-badge-low" : "mp-badge-moderate"}">${escapeHtml(sr.status)}</span>
        </div>
        <p class="text-on-surface-variant">${escapeHtml(sr.message || "")}</p>
        ${sr.follow_up_date ? `<div class="text-primary font-semibold">Scheduled Follow-Up: ${escapeHtml(sr.follow_up_date)}</div>` : ""}
        <div class="text-[10px] text-on-surface-variant">${escapeHtml(formatDateTime(sr.created_at))}</div>
      </div>`
    )
    .join("");
}

// =========================================================================
// COUNSELOR: STUDENT WELLBEING MONITORING DASHBOARD & SUPPORT INTERVENTIONS
// =========================================================================

export async function loadCounselorWellbeingDashboard() {
  if (!["counselor", "admin"].includes(state.authenticatedUser?.role)) return;
  const staleDays = parseInt(document.getElementById("stale-days-select")?.value || "7", 10);
  try {
    const data = await API.getCounselorWellbeingDashboard(staleDays);
    dashboardCache = data;
    const sum = data.summary || {};
    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(v ?? 0);
    };
    setTxt("wb-kpi-assigned", sum.total_assigned_students);
    setTxt("wb-kpi-submitted", sum.submitted_reports_count);
    setTxt("wb-kpi-no-recent", sum.no_recent_report_count);
    setTxt("wb-kpi-difficulties", sum.reporting_difficulties_count);
    setTxt("wb-kpi-support-req", sum.support_requested_count);
    setTxt("wb-kpi-followup-pending", sum.followup_pending_count);
    setTxt("wb-kpi-improved", sum.improved_wellbeing_count);

    const noticeEl = document.getElementById("wb-category-notice");
    if (noticeEl && data.category_notice) noticeEl.textContent = data.category_notice;

    renderCounselorCategoryList(data);
    renderCounselorSupportRequests(data.support_requests || []);
  } catch (err) {
    showToast("Failed to load wellbeing monitoring dashboard: " + err.message, "error");
  }
}

function renderCounselorCategoryList(data) {
  const el = document.getElementById("wb-category-students-list");
  if (!el) return;
  const cats = data.categories || {};
  const mapKey = {
    "Doing Well": cats.doing_well || [],
    "Needs Attention": cats.needs_attention || [],
    "Support Requested": cats.support_requested || [],
    "Follow-up Pending": cats.followup_pending || [],
    "No Recent Update": cats.no_recent_update || [],
  };

  let items = [];
  if (activeWbCategoryFilter === "ALL") {
    items = [
      ...(cats.support_requested || []),
      ...(cats.needs_attention || []),
      ...(cats.followup_pending || []),
      ...(cats.no_recent_update || []),
      ...(cats.doing_well || []),
    ];
  } else {
    items = mapKey[activeWbCategoryFilter] || [];
  }

  if (!items.length) {
    el.innerHTML = `<p class="text-xs text-on-surface-variant italic col-span-full">No assigned students in this category.</p>`;
    return;
  }

  el.innerHTML = items
    .map((s) => {
      const catBadge =
        s.category === "Support Requested"
          ? "mp-badge-high"
          : s.category === "Needs Attention" || s.category === "Follow-up Pending"
          ? "mp-badge-moderate"
          : s.category === "Doing Well"
          ? "mp-badge-low"
          : "mp-badge-neutral";
      return `
        <div class="mp-card p-4 space-y-2.5 text-xs">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="font-bold text-sm text-on-surface">${escapeHtml(s.name)} <span class="font-mono text-primary text-xs">(${escapeHtml(s.usn)})</span></div>
              <div class="text-[11px] text-on-surface-variant">${escapeHtml(s.department)} • Sem ${s.semester}</div>
            </div>
            <span class="mp-badge ${catBadge}">${escapeHtml(s.category)}</span>
          </div>
          <div class="text-[11px] text-on-surface-variant">
            Emotional State: <strong>${escapeHtml(s.emotional_state)}</strong>${
              s.stress_level !== null ? ` • Stress ${s.stress_level}/10 • Motivation ${s.motivation_level}/10` : ""
            }
          </div>
          ${s.private_message ? `<div class="p-2 rounded-lg bg-surface-container text-[11px] text-on-surface"><strong>Student Note:</strong> ${escapeHtml(s.private_message)}</div>` : ""}
          <div class="flex flex-wrap items-center gap-1.5 pt-1">
            <button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-wb-open-profile" data-sid="${s.student_id}">Complete Wellbeing Profile</button>
            <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-wb-respond" data-sid="${s.student_id}">Respond</button>
            <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-wb-req-report" data-sid="${s.student_id}">Request Follow-Up Report</button>
          </div>
        </div>`;
    })
    .join("");

  el.querySelectorAll(".btn-wb-open-profile").forEach((b) =>
    b.addEventListener("click", () =>
      openStudentDrillDown(parseInt(b.dataset.sid, 10), loadCounselorWellbeingDashboard, "wellbeing")
    )
  );
  el.querySelectorAll(".btn-wb-respond").forEach((b) =>
    b.addEventListener("click", () => {
      const sid = parseInt(b.dataset.sid, 10);
      if (wellbeingActionHooks.onRespondToStudent) {
        wellbeingActionHooks.onRespondToStudent(sid);
      }
    })
  );
  el.querySelectorAll(".btn-wb-req-report").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await API.requestAdditionalWellbeingReport(parseInt(b.dataset.sid, 10));
        showToast("Follow-up wellbeing report requested & student notified.");
      } catch (err) {
        showToast(err.message, "error");
      }
    })
  );
}

function renderCounselorSupportRequests(requests) {
  const el = document.getElementById("wb-counselor-support-requests");
  if (!el) return;
  if (!requests.length) {
    el.innerHTML = `<p class="text-xs text-on-surface-variant italic">No student support requests recorded yet.</p>`;
    return;
  }

  const statuses = ["New Request", "Under Review", "Student Contacted", "Follow-up Required", "Monitoring", "Resolved"];

  el.innerHTML = requests
    .map(
      (sr) => `
      <div class="mp-card p-4 space-y-2.5 text-xs border-l-4 ${sr.status === "Resolved" ? "border-l-primary" : "border-l-error"}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="font-bold text-sm text-on-surface">${escapeHtml(sr.student_name)}</span>
            <span class="font-mono text-primary ml-1">(${escapeHtml(sr.usn)})</span>
            <span class="text-on-surface-variant ml-2">${escapeHtml(formatDateTime(sr.created_at))}</span>
          </div>
          <span class="mp-badge ${sr.status === "Resolved" ? "mp-badge-low" : "mp-badge-high"}">${escapeHtml(sr.status)}</span>
        </div>
        <div class="font-semibold text-on-surface">${escapeHtml((sr.support_types || []).join(" • "))}</div>
        ${sr.message ? `<p class="text-on-surface-variant bg-surface-container p-2.5 rounded-xl">${escapeHtml(sr.message)}</p>` : ""}
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1 items-center">
          <select class="mp-select text-xs py-1.5 sr-status-sel" data-id="${sr.id}">
            ${statuses.map((st) => `<option value="${st}" ${st === sr.status ? "selected" : ""}>${st}</option>`).join("")}
          </select>
          <input type="date" class="mp-input text-xs py-1.5 sr-followup-date" data-id="${sr.id}" value="${escapeHtml(sr.follow_up_date || "")}" title="Follow-up date"/>
          <input type="text" class="mp-input text-xs py-1.5 sr-note-input sm:col-span-2" data-id="${sr.id}" placeholder="Confidential intervention note..."/>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-sr-profile" data-sid="${sr.student_id}">View Complete Profile</button>
            <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-sr-respond" data-sid="${sr.student_id}">Respond</button>
          </div>
          <button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-sr-save" data-id="${sr.id}">Save Intervention &amp; Status</button>
        </div>
      </div>`
    )
    .join("");

  el.querySelectorAll(".btn-sr-profile").forEach((b) =>
    b.addEventListener("click", () =>
      openStudentDrillDown(parseInt(b.dataset.sid, 10), loadCounselorWellbeingDashboard, "wellbeing")
    )
  );
  el.querySelectorAll(".btn-sr-respond").forEach((b) =>
    b.addEventListener("click", () => {
      const sid = parseInt(b.dataset.sid, 10);
      if (wellbeingActionHooks.onRespondToStudent) {
        wellbeingActionHooks.onRespondToStudent(sid);
      }
    })
  );
  el.querySelectorAll(".btn-sr-save").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = parseInt(b.dataset.id, 10);
      const status = el.querySelector(`.sr-status-sel[data-id="${id}"]`)?.value || "Under Review";
      const followUpDate = el.querySelector(`.sr-followup-date[data-id="${id}"]`)?.value || null;
      const notes = el.querySelector(`.sr-note-input[data-id="${id}"]`)?.value.trim() || null;
      try {
        await API.interveneSupportRequest(id, {
          status,
          action_type: "Counselor Intervention",
          notes,
          follow_up_date: followUpDate || null,
        });
        showToast("Support status & confidential intervention recorded.");
        await loadCounselorWellbeingDashboard();
      } catch (err) {
        showToast("Intervention failed: " + err.message, "error");
      }
    })
  );
}

// =========================================================================
// DRILLDOWN COMPLETE STUDENT WELLBEING PROFILE TAB
// =========================================================================

export async function loadDrilldownWellbeingTab(studentId) {
  const container = document.getElementById("drilldown-panel-wellbeing");
  if (!container) return;
  container.innerHTML = `<p class="text-xs text-on-surface-variant italic py-4">Loading wellbeing profile...</p>`;
  try {
    const data = await API.getCounselorStudentWellbeingProfile(studentId);
    const st = data.student || {};
    const rep = data.latest_report;
    const comp = data.comparison || {};
    const reqs = data.support_requests || [];
    const ivs = data.interventions || [];

    const latestHtml = !rep
      ? `<p class="text-xs text-on-surface-variant italic">No Student Wellbeing &amp; Progress Report submitted yet.</p>`
      : `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div class="mp-card-subtle p-3.5 space-y-1">
            <div class="font-bold text-primary uppercase text-[11px]">Section A: Emotional Wellbeing</div>
            <div>State: <strong>${escapeHtml(rep.emotional_state)}</strong> • Stress: <strong>${rep.stress_level}/10</strong> • Motivation: <strong>${rep.motivation_level}/10</strong></div>
            <div>Concentration Difficulty: ${escapeHtml(rep.concentration_difficulty)} • Loneliness: ${escapeHtml(rep.loneliness_level)}</div>
            ${rep.emotional_private_note ? `<div class="italic text-on-surface-variant pt-1">Note: ${escapeHtml(rep.emotional_private_note)}</div>` : ""}
          </div>
          <div class="mp-card-subtle p-3.5 space-y-1">
            <div class="font-bold text-secondary uppercase text-[11px]">Section B: Academic Performance &amp; Pressure</div>
            <div>Workload: <strong>${escapeHtml(rep.academic_workload_level)}</strong> • Assignments: <strong>${escapeHtml(rep.assignment_completion_status)}</strong></div>
            <div>Subject Diff: ${rep.subject_understanding_difficulty}/10 • Exam Prep Diff: ${rep.exam_prep_difficulty}/10 • Time Mgmt: ${rep.time_management_rating}/10</div>
            ${rep.biggest_academic_difficulties?.length ? `<div>Difficulties: <strong>${escapeHtml(rep.biggest_academic_difficulties.join(", "))}</strong></div>` : ""}
          </div>
          <div class="mp-card-subtle p-3.5 space-y-1">
            <div class="font-bold text-primary uppercase text-[11px]">Section C: Lifestyle &amp; Daily Routine</div>
            <div>Sleep: <strong>${rep.sleep_hours}h (${escapeHtml(rep.sleep_quality_rating)})</strong> • Energy: <strong>${rep.energy_level}/10</strong></div>
            <div>Meals: ${escapeHtml(rep.meal_regularity)} • Activity: ${escapeHtml(rep.physical_activity_level)} • Routine: ${escapeHtml(rep.routine_consistency)}</div>
          </div>
          <div class="mp-card-subtle p-3.5 space-y-1">
            <div class="font-bold text-tertiary uppercase text-[11px]">Section D &amp; E: Personal Challenges &amp; Support</div>
            <div>Personal Concerns: <strong>${escapeHtml((rep.personal_concerns || []).join(", ") || "None shared")}</strong></div>
            <div>Support Options: <strong>${escapeHtml((rep.support_options || []).join(", ") || "None selected")}</strong></div>
            ${rep.personal_private_note ? `<div class="italic text-on-surface-variant">Personal note: ${escapeHtml(rep.personal_private_note)}</div>` : ""}
            ${rep.private_message_to_counselor ? `<div class="p-2 mt-1 rounded bg-white border border-outline-variant/40"><strong>Message to Counselor:</strong> ${escapeHtml(rep.private_message_to_counselor)}</div>` : ""}
          </div>
        </div>`;

    const compHtml = comp.has_comparison
      ? `<div class="mp-table-wrap"><table class="mp-table"><thead><tr><th>Indicator</th><th>Previous Report</th><th>Latest Report</th></tr></thead><tbody>${(comp.metrics || []).map((m) => `<tr><td class="text-xs font-semibold">${escapeHtml(m.metric)}</td><td class="text-xs">${escapeHtml(m.previous)}</td><td class="text-xs font-bold text-primary">${escapeHtml(m.latest)}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="text-xs text-on-surface-variant italic">${escapeHtml(comp.comparison_note || "Awaiting second report for comparison.")}</p>`;

    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-surface-container text-xs">
        <div>Assigned Counselor: <strong>${escapeHtml(st.assigned_counselor_name)}</strong> • Reports Submitted: <strong>${(data.reports || []).length}</strong></div>
        <button id="btn-drilldown-req-wb-report" type="button" class="mp-btn mp-btn-secondary mp-btn-sm">Request Additional Wellbeing Report</button>
      </div>
      <div class="space-y-2">
        <h4 class="text-xs font-bold uppercase tracking-wider text-on-surface-variant">Latest Wellbeing Report Responses</h4>
        ${latestHtml}
      </div>
      <div class="space-y-2">
        <h4 class="text-xs font-bold uppercase tracking-wider text-on-surface-variant">Report Progress Comparison (Previous vs Latest)</h4>
        ${compHtml}
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div class="space-y-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-on-surface-variant">Support Requests (${reqs.length})</h4>
          ${reqs.length ? reqs.map((sr) => `<div class="p-2.5 rounded-lg bg-surface-container"><strong>${escapeHtml(sr.status)}</strong> — ${escapeHtml(sr.message || "")}</div>`).join("") : `<p class="text-on-surface-variant italic">No support requests.</p>`}
        </div>
        <div class="space-y-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-on-surface-variant">Wellbeing Interventions (${ivs.length})</h4>
          ${ivs.length ? ivs.map((iv) => `<div class="p-2.5 rounded-lg bg-surface-container"><strong>${escapeHtml(iv.action_type)} (${escapeHtml(iv.status_after)})</strong>: ${escapeHtml(iv.notes)}</div>`).join("") : `<p class="text-on-surface-variant italic">No wellbeing interventions logged yet.</p>`}
        </div>
      </div>`;

    document.getElementById("btn-drilldown-req-wb-report")?.addEventListener("click", async () => {
      try {
        await API.requestAdditionalWellbeingReport(studentId);
        showToast("Requested additional wellbeing report from student.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}
