/**
 * counselorConnect.js
 * Integrated Counselor-Student Communication & Monitoring Subsystems:
 * - Student Quick Wellbeing Check-In ("I'm doing fine" / "I need support" / "I want to talk")
 * - Student Talk to Counselor (Private 2-Way Messaging)
 * - Student Announcements & Follow-Up Schedule
 * - Counselor 10-Tab Section Navigation (Overview, All Students, Wellness Monitoring,
 *   Risk Alerts with Click-to-Call, Student Messages, Announcements, Follow-ups,
 *   Analytics, Reports, Settings & Audit Log)
 */

import { API } from "./api.js";
import { loadAllocationSection, loadMyStudentsSection } from "./assignments.js";
import { loadAdminCounselorMonitoring, loadCounselorSurveillance, refreshAlerts } from "./counselorDashboard.js";
import { openManageAlertModal, openStudentDrillDown } from "./modals.js";
import { navigateToPage } from "./navigation.js";
import { state, updateStoredUser } from "./state.js";
import { debounce, escapeHtml, formatDateTime, showToast, showUnassignedCounselorPopup } from "./ui.js";
import { loadCounselorWellbeingDashboard } from "./wellbeingReports.js";

let activeCounselorSection = "overview";
let activeMessageStudentId = null;
let activeMessageStudentPhone = null;
let editingAnnouncementId = null;
let selectedWellbeingChoice = "I'm doing fine";
let isStudentChatAssigned = true;

// =========================================================================
// STUDENT QUICK WELLBEING CHECK-IN
// =========================================================================

export function initWellbeingWidget() {
  const btns = document.querySelectorAll(".wellbeing-choice-btn");
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      btns.forEach((b) => {
        b.classList.remove("border-primary", "bg-primary-fixed/60", "text-primary", "font-bold");
        b.classList.add("border-outline-variant/40", "bg-surface-container");
      });
      btn.classList.add("border-primary", "bg-primary-fixed/60", "text-primary", "font-bold");
      btn.classList.remove("border-outline-variant/40", "bg-surface-container");
      selectedWellbeingChoice = btn.dataset.choice || "I'm doing fine";
    });
  });

  document.getElementById("btn-submit-wellbeing-quick")?.addEventListener("click", async () => {
    if (
      selectedWellbeingChoice !== "I'm doing fine" &&
      !(state.currentStudentProfile?.assigned_counselor_id || state.authenticatedUser?.assigned_counselor_id)
    ) {
      showUnassignedCounselorPopup();
      return;
    }
    const noteEl = document.getElementById("wellbeing-quick-note");
    const btn = document.getElementById("btn-submit-wellbeing-quick");
    if (btn) btn.disabled = true;
    try {
      await API.submitWellbeingCheckin({
        status_choice: selectedWellbeingChoice,
        note: noteEl?.value.trim() || null,
      });
      if (noteEl) noteEl.value = "";
      showToast(`Status logged: "${selectedWellbeingChoice}"`);
      await loadMyWellbeingHistory();
    } catch (err) {
      showToast("Could not save wellbeing status: " + err.message, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

export async function loadMyWellbeingHistory() {
  const listEl = document.getElementById("wellbeing-recent-list");
  if (!listEl || state.authenticatedUser?.role !== "student") return;
  try {
    const rows = await API.getMyWellbeingCheckins();
    if (!rows || rows.length === 0) {
      listEl.innerHTML = `<span class="text-[11px] text-on-surface-variant italic">No daily wellbeing updates logged yet.</span>`;
      return;
    }
    listEl.innerHTML = rows
      .slice(0, 3)
      .map(
        (r) => `
        <div class="text-[11px] flex items-center justify-between gap-2 p-2 rounded-lg bg-surface-container">
          <span class="font-semibold text-on-surface">${escapeHtml(r.status_choice)}</span>
          <span class="text-on-surface-variant">${escapeHtml(formatDateTime(r.created_at))}</span>
        </div>`
      )
      .join("");
  } catch {
    // Ignore
  }
}

// =========================================================================
// STUDENT: TALK TO COUNSELOR, ANNOUNCEMENTS, FOLLOW-UPS
// =========================================================================

export function initStudentConnectListeners() {
  initWellbeingWidget();

  document.getElementById("student-chat-input")?.addEventListener("click", () => {
    if (!isStudentChatAssigned) {
      showUnassignedCounselorPopup();
    }
  });

  document.getElementById("student-chat-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isStudentChatAssigned) {
      showUnassignedCounselorPopup();
      return;
    }
    const input = document.getElementById("student-chat-input");
    const body = input?.value.trim() || "";
    if (!body) return;

    const btn = document.getElementById("student-chat-send-btn");
    if (btn) btn.disabled = true;
    try {
      await API.studentSendMessage(body);
      input.value = "";
      await loadStudentMessagesPage();
      showToast("Message sent to your counselor.");
    } catch (err) {
      if ((err.message || "").toLowerCase().includes("not assigned")) {
        showUnassignedCounselorPopup();
      } else {
        showToast("Message failed: " + err.message, "error");
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

export async function loadStudentMessagesPage() {
  const container = document.getElementById("student-chat-messages");
  const headerEl = document.getElementById("student-chat-counselor-name");
  const chatInput = document.getElementById("student-chat-input");
  const chatBtn = document.getElementById("student-chat-send-btn");
  if (!container) return;

  try {
    const thread = await API.studentGetThread();
    const isAssigned = Boolean(thread.counselor_id);
    isStudentChatAssigned = isAssigned;

    if (state.currentStudentProfile) {
      state.currentStudentProfile.assigned_counselor_id = thread.counselor_id || null;
      if (thread.counselor_id && thread.counselor_name) {
        state.currentStudentProfile.assigned_counselor_name = thread.counselor_name;
      }
    }
    if (state.authenticatedUser && state.authenticatedUser.role === "student") {
      updateStoredUser({
        ...state.authenticatedUser,
        assigned_counselor_id: thread.counselor_id || null,
        assigned_counselor_name: thread.counselor_id ? thread.counselor_name : null,
      });
    }

    if (headerEl) {
      headerEl.textContent = isAssigned
        ? thread.counselor_name
        : "Pending Counselor Assignment";
    }
    if (chatInput) {
      chatInput.disabled = false;
      chatInput.readOnly = !isAssigned;
      chatInput.required = isAssigned;
      chatInput.placeholder = isAssigned
        ? "Write a private message to your counselor..."
        : "You are not assigned to any counselor yet — click Send to learn more.";
    }
    if (chatBtn) chatBtn.disabled = false;

    if (!isAssigned) {
      container.innerHTML = `<div class="p-6 text-center text-xs text-on-surface-variant">Your account is currently awaiting counselor allocation. You are not able to send messages until a counselor is assigned to you.</div>`;
      return;
    }

    if (thread.unread_count > 0) {
      await API.studentMarkThreadRead().catch(() => {});
    }

    renderChatMessages(container, thread.messages || [], "student");
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-error text-center py-6">${escapeHtml(err.message)}</p>`;
  }
}

export async function loadStudentAnnouncementsPage() {
  const container = document.getElementById("student-announcements-list");
  if (!container) return;

  try {
    const items = await API.studentListAnnouncements();
    if (!items || items.length === 0) {
      container.innerHTML = `
        <div class="mp-empty-state">
          <span class="material-symbols-outlined text-3xl text-primary/60">campaign</span>
          <p class="text-xs font-semibold text-on-surface">No Active Announcements</p>
          <p class="text-[11px] text-on-surface-variant">Updates from your campus counselor will appear here.</p>
        </div>`;
      return;
    }

    container.innerHTML = items
      .map((a) => {
        const prioBadge =
          a.priority === "Urgent" || a.priority === "High"
            ? "mp-badge-high"
            : a.priority === "Normal"
            ? "mp-badge-low"
            : "mp-badge-neutral";
        return `
          <div class="mp-card p-5 space-y-2.5 ${a.is_read ? "" : "border-l-4 border-l-primary"}">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <h3 class="font-display text-base font-bold text-on-surface">${escapeHtml(a.title)}</h3>
                <span class="mp-badge ${prioBadge}">${escapeHtml(a.priority)}</span>
                ${!a.is_read ? '<span class="mp-badge mp-badge-info">Unread</span>' : ""}
              </div>
              <span class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(a.publish_at))}</span>
            </div>
            <p class="text-xs text-on-surface-variant leading-relaxed whitespace-pre-line">${escapeHtml(a.description)}</p>
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline-variant/30 text-xs">
              <div class="flex items-center gap-3 text-[11px] text-on-surface-variant">
                <span>From: <strong class="text-on-surface">${escapeHtml(a.counselor_name)}</strong></span>
                ${
                  a.attachment_url
                    ? `<a href="${escapeHtml(a.attachment_url)}" target="_blank" rel="noopener noreferrer" class="text-primary font-semibold hover:underline inline-flex items-center gap-1"><span class="material-symbols-outlined text-sm">attach_file</span>${escapeHtml(a.attachment_name || "Attachment")}</a>`
                    : ""
                }
              </div>
              ${
                !a.is_read
                  ? `<button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-read-announcement" data-ann-id="${a.id}">Mark as Read</button>`
                  : `<span class="text-[11px] text-primary font-semibold">Read</span>`
              }
            </div>
          </div>`;
      })
      .join("");

    container.querySelectorAll(".btn-read-announcement").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await API.studentReadAnnouncement(parseInt(btn.dataset.annId, 10));
          await loadStudentAnnouncementsPage();
          showToast("Announcement marked as read.");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}

export async function loadStudentFollowupsPage() {
  const container = document.getElementById("student-followups-list");
  if (!container) return;

  try {
    const items = await API.studentListFollowups();
    if (!items || items.length === 0) {
      container.innerHTML = `
        <div class="mp-empty-state">
          <span class="material-symbols-outlined text-3xl text-primary/60">event_available</span>
          <p class="text-xs font-semibold text-on-surface">No Scheduled Follow-Ups</p>
          <p class="text-[11px] text-on-surface-variant">When your counselor schedules a check-in or consultation, it will appear here.</p>
        </div>`;
      return;
    }

    container.innerHTML = items
      .map((f) => {
        const badgeClass =
          f.status === "Completed"
            ? "mp-badge-low"
            : f.status === "Pending"
            ? "mp-badge-moderate"
            : "mp-badge-neutral";
        return `
          <div class="mp-card p-5 space-y-2 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-display text-sm font-bold text-on-surface">${escapeHtml(f.title)}</h3>
              <span class="mp-badge ${badgeClass}">${escapeHtml(f.status)}</span>
            </div>
            <div class="text-on-surface-variant flex flex-wrap gap-4">
              <span><strong>When:</strong> ${escapeHtml(formatDateTime(f.scheduled_for))}</span>
              <span><strong>Method:</strong> ${escapeHtml(f.contact_method)}</span>
              <span><strong>Counselor:</strong> ${escapeHtml(f.counselor_name)}</span>
            </div>
            ${f.notes ? `<p class="text-on-surface-variant pt-1">${escapeHtml(f.notes)}</p>` : ""}
          </div>`;
      })
      .join("");
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}

function renderChatMessages(container, messages, viewerRole) {
  if (!messages || messages.length === 0) {
    container.innerHTML = `<div class="p-6 text-center text-xs text-on-surface-variant italic">No messages yet. Start a private, confidential conversation below.</div>`;
    return;
  }

  container.innerHTML = messages
    .map((m) => {
      const isMine = m.sender_role === viewerRole;
      return `
        <div class="flex flex-col ${isMine ? "items-end" : "items-start"}">
          <div class="max-w-[82%] p-3 rounded-2xl text-xs leading-relaxed ${
            isMine
              ? "bg-primary text-white rounded-br-sm"
              : "bg-surface-container text-on-surface border border-outline-variant/40 rounded-bl-sm"
          }">
            <div class="font-semibold text-[10px] opacity-80 mb-0.5">${escapeHtml(m.sender_name)} (${escapeHtml(m.sender_role)})</div>
            <div class="whitespace-pre-line">${escapeHtml(m.body)}</div>
          </div>
          <span class="text-[10px] text-on-surface-variant mt-1 px-1">${escapeHtml(formatDateTime(m.created_at))}${isMine && m.is_read ? " • Read" : ""}</span>
        </div>`;
    })
    .join("");
  container.scrollTop = container.scrollHeight;
}

// =========================================================================
// COUNSELOR CONNECT NAVIGATION & SECTIONS
// =========================================================================

export function switchCounselorSection(sectionName) {
  const valid = [
    "overview",
    "counselor-oversight",
    "allocation",
    "my-students",
    "wellness",
    "alerts",
    "messages",
    "announcements",
    "followups",
  ];
  const target = valid.includes(sectionName) ? sectionName : "overview";
  activeCounselorSection = target;

  document.querySelectorAll(".counselor-subnav-btn").forEach((btn) => {
    const active = btn.dataset.section === target;
    btn.classList.toggle("bg-primary", active);
    btn.classList.toggle("text-white", active);
    btn.classList.toggle("bg-surface-container", !active);
    btn.classList.toggle("text-on-surface-variant", !active);
  });

  const isAdmin = state.authenticatedUser?.role === "admin";
  // Each panel uses data-counselor-sections="overview,my-students,..." so panels can appear in overview + dedicated tab
  document.querySelectorAll("[data-counselor-sections]").forEach((panel) => {
    const allowed = (panel.dataset.counselorSections || "").split(",").map((s) => s.trim());
    const adminBlocked = panel.dataset.adminOnly === "true" && !isAdmin;
    panel.classList.toggle("hidden", adminBlocked || !allowed.includes(target));
  });

  if (target === "counselor-oversight" && isAdmin) loadAdminCounselorMonitoring();
  else if (target === "overview" && isAdmin) loadAdminCounselorMonitoring();
  else if (target === "allocation") loadAllocationSection();
  else if (target === "my-students") loadMyStudentsSection();
  else if (target === "wellness") {
    loadCounselorWellbeingDashboard();
    loadCounselorWellnessSection();
  }
  else if (target === "alerts") loadPriorityAlertsCards();
  else if (target === "messages") loadCounselorMessagesSection();
  else if (target === "announcements") loadCounselorAnnouncementsSection();
  else if (target === "followups") loadCounselorFollowupsSection();
}

export function handleCounselorDeepLink(target) {
  const [, section] = target.split(":");
  navigateToPage("counselor");
  setTimeout(() => switchCounselorSection(section || "overview"), 50);
}

export function initCounselorConnectListeners() {
  document.querySelectorAll(".counselor-subnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchCounselorSection(btn.dataset.section));
  });

  // Counselor Messages Search & Reply
  document.getElementById("counselor-msg-search")?.addEventListener(
    "input",
    debounce(() => loadCounselorMessagesSection(), 250)
  );

  document.getElementById("counselor-chat-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeMessageStudentId) return;
    const input = document.getElementById("counselor-chat-input");
    const body = input?.value.trim() || "";
    if (!body) return;

    const btn = document.getElementById("counselor-chat-send-btn");
    if (btn) btn.disabled = true;
    try {
      await API.counselorReplyMessage(activeMessageStudentId, body);
      input.value = "";
      await openCounselorThread(activeMessageStudentId);
      await loadCounselorMessagesSection(false);
      showToast("Reply sent to student.");
    } catch (err) {
      showToast("Reply failed: " + err.message, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("counselor-chat-flag-btn")?.addEventListener("click", async () => {
    if (!activeMessageStudentId) return;
    try {
      const res = await API.counselorFlagThread(activeMessageStudentId);
      showToast(res.flagged_for_followup ? "Conversation flagged for follow-up." : "Follow-up flag cleared.");
      await openCounselorThread(activeMessageStudentId);
      await loadCounselorMessagesSection(false);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("counselor-chat-call-btn")?.addEventListener("click", async () => {
    if (!activeMessageStudentId) return;
    if (!activeMessageStudentPhone) {
      showToast("No phone number recorded for this student.", "error");
      return;
    }
    await handleClickToCall(activeMessageStudentId, "student", activeMessageStudentPhone);
  });

  // Announcements Target Type Toggle & Form Submit
  const targetTypeSel = document.getElementById("ann-target-type");
  targetTypeSel?.addEventListener("change", () => {
    const val = targetTypeSel.value;
    document.getElementById("ann-target-dept-wrap")?.classList.toggle("hidden", val !== "DEPARTMENT");
    document.getElementById("ann-target-sem-wrap")?.classList.toggle("hidden", val !== "SEMESTER");
    document.getElementById("ann-target-selected-wrap")?.classList.toggle("hidden", val !== "SELECTED");
  });

  document.getElementById("announcement-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const targetType = document.getElementById("ann-target-type")?.value || "ALL";
    let targetValue = null;
    let targetStudentIds = null;

    if (targetType === "DEPARTMENT") {
      targetValue = document.getElementById("ann-target-dept")?.value.trim() || "";
    } else if (targetType === "SEMESTER") {
      targetValue = document.getElementById("ann-target-sem")?.value || "";
    } else if (targetType === "SELECTED") {
      const sel = document.getElementById("ann-target-students");
      targetStudentIds = [...(sel?.selectedOptions || [])].map((o) => parseInt(o.value, 10));
    }

    const pubVal = document.getElementById("ann-publish-at")?.value;
    const expVal = document.getElementById("ann-expires-at")?.value;

    const payload = {
      title: document.getElementById("ann-title")?.value.trim(),
      description: document.getElementById("ann-description")?.value.trim(),
      priority: document.getElementById("ann-priority")?.value || "Normal",
      target_type: targetType,
      target_value: targetValue,
      target_student_ids: targetStudentIds,
      attachment_name: document.getElementById("ann-attachment-name")?.value.trim() || null,
      attachment_url: document.getElementById("ann-attachment-url")?.value.trim() || null,
      publish_at: pubVal ? new Date(pubVal).toISOString() : null,
      expires_at: expVal ? new Date(expVal).toISOString() : null,
    };

    try {
      if (editingAnnouncementId) {
        await API.counselorUpdateAnnouncement(editingAnnouncementId, payload);
        editingAnnouncementId = null;
        document.getElementById("ann-submit-btn").textContent = "Publish Announcement";
        showToast("Announcement updated.");
      } else {
        await API.counselorCreateAnnouncement(payload);
        showToast("Announcement published & student notifications sent.");
      }
      e.target.reset();
      targetTypeSel.dispatchEvent(new Event("change"));
      await loadCounselorAnnouncementsSection();
    } catch (err) {
      showToast("Announcement failed: " + err.message, "error");
    }
  });

  // Follow-ups Form & Status Filter
  document.getElementById("followup-create-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const studentId = parseInt(document.getElementById("fu-student-select")?.value || "0", 10);
    const sched = document.getElementById("fu-scheduled-for")?.value;
    if (!studentId || !sched) {
      showToast("Please select a student and date/time.", "warning");
      return;
    }
    try {
      await API.counselorCreateFollowup({
        student_id: studentId,
        scheduled_for: new Date(sched).toISOString(),
        title: document.getElementById("fu-title")?.value.trim(),
        contact_method: document.getElementById("fu-method")?.value || "In-Person",
        notes: document.getElementById("fu-notes")?.value.trim() || null,
      });
      e.target.reset();
      showToast("Follow-up scheduled & student notified.");
      await loadCounselorFollowupsSection();
    } catch (err) {
      showToast("Failed to schedule follow-up: " + err.message, "error");
    }
  });

  document.getElementById("fu-filter-status")?.addEventListener("change", loadCounselorFollowupsSection);
  document.getElementById("settings-stale-days")?.addEventListener("change", (e) => {
    const mainSel = document.getElementById("stale-days-select");
    if (mainSel) mainSel.value = e.target.value;
    loadCounselorSurveillance();
    showToast(`Updated inactivity threshold to ${e.target.value} days.`);
  });
}

// =========================================================================
// COUNSELOR SECTION LOADERS
// =========================================================================

export async function loadCounselorWellnessSection() {
  const staleDays = parseInt(document.getElementById("stale-days-select")?.value || "7", 10);
  try {
    const data = await API.getCounselorWellnessActivity(staleDays);

    const noticeEl = document.getElementById("wellness-inactivity-notice");
    if (noticeEl) noticeEl.textContent = data.inactivity_notice || "";

    const renderUpdates = (id, items, emptyText, formatter) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (!items || items.length === 0) {
        el.innerHTML = `<p class="text-xs text-on-surface-variant italic">${escapeHtml(emptyText)}</p>`;
        return;
      }
      el.innerHTML = items.map(formatter).join("");
      el.querySelectorAll("[data-open-profile]").forEach((b) =>
        b.addEventListener("click", () =>
          openStudentDrillDown(parseInt(b.dataset.openProfile, 10), loadCounselorSurveillance)
        )
      );
    };

    renderUpdates(
      "wellness-latest-updates",
      data.latest_updates,
      "No recent wellness updates.",
      (u) => `
        <div class="p-3 rounded-xl bg-surface-container flex items-center justify-between gap-2 text-xs">
          <div class="min-w-0">
            <div class="font-bold text-on-surface">${escapeHtml(u.name)} <span class="font-mono text-primary">(${escapeHtml(u.usn)})</span> • <span class="text-secondary">${escapeHtml(u.update_type)}</span></div>
            <div class="text-on-surface-variant truncate">${escapeHtml(u.summary)}</div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(u.timestamp))}</span>
            <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm" data-open-profile="${u.student_id}">Profile</button>
          </div>
        </div>`
    );

    const studentMiniCard = (s, extraHtml) => `
      <div class="p-3 rounded-xl bg-surface-container flex items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <div class="font-bold text-on-surface">${escapeHtml(s.name)} <span class="font-mono text-primary">(${escapeHtml(s.usn)})</span></div>
          <div class="text-[11px] text-on-surface-variant">${extraHtml}</div>
        </div>
        <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm shrink-0" data-open-profile="${s.id}">Profile</button>
      </div>`;

    renderUpdates(
      "wellness-recent-changes",
      data.recent_changes,
      "No significant risk score shifts.",
      (s) =>
        studentMiniCard(
          s,
          `${escapeHtml(s.risk_trend)} (${s.risk_delta > 0 ? "+" : ""}${s.risk_delta}%) • Latest: ${s.latest_risk_score}%`
        )
    );

    renderUpdates(
      "wellness-missing-updates",
      data.missing_updates,
      "All students submitted recent updates.",
      (s) =>
        studentMiniCard(
          s,
          s.days_since_update === null ? "No assessment recorded yet" : `Last update ${s.days_since_update} days ago`
        )
    );

    renderUpdates(
      "wellness-requiring-followup",
      data.requiring_followup,
      "No students pending follow-up.",
      (s) =>
        studentMiniCard(
          s,
          `Status: ${escapeHtml(s.counselor_status)}${s.wellbeing_status ? " • Check-in: " + escapeHtml(s.wellbeing_status) : ""}`
        )
    );

    renderUpdates(
      "wellness-improved-students",
      data.improved_students,
      "No recent downward risk shifts.",
      (s) => studentMiniCard(s, `Improved (${s.risk_delta}%) • Latest: ${s.latest_risk_score}%`)
    );

    renderUpdates(
      "wellness-continued-monitoring",
      data.continued_monitoring,
      "No students currently in continued monitoring.",
      (s) => studentMiniCard(s, `${escapeHtml(s.latest_risk_level)} Risk • Status: ${escapeHtml(s.counselor_status)}`)
    );
  } catch (err) {
    showToast("Failed to load wellness monitoring: " + err.message, "error");
  }
}

export async function loadPriorityAlertsCards() {
  const container = document.getElementById("priority-alerts-cards");
  if (!container) return;

  try {
    const alerts = await API.getAlerts("ALL");
    if (!alerts || alerts.length === 0) {
      container.innerHTML = `<div class="mp-empty-state"><p class="text-xs text-on-surface-variant">No risk alerts recorded.</p></div>`;
      return;
    }

    container.innerHTML = alerts
      .map((a) => {
        const factorsHtml = (a.contributing_factors || [])
          .slice(0, 3)
          .map((f) => `<li>• ${escapeHtml(f)}</li>`)
          .join("");
        const prevTxt =
          typeof a.previous_risk_score === "number" ? ` (Prev: ${a.previous_risk_score}%)` : "";
        return `
          <div class="mp-card p-5 space-y-3 border-l-4 ${a.status === "RESOLVED" || a.status === "Resolved" ? "border-l-primary" : "border-l-error"}">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <h4 class="font-display text-base font-bold text-on-surface">${escapeHtml(a.student_name)}</h4>
                  <span class="font-mono text-xs text-primary font-semibold">${escapeHtml(a.student_id_number)}</span>
                  <span class="mp-badge mp-badge-high">${Number(a.risk_score).toFixed(0)}% ${escapeHtml(a.risk_level)}${prevTxt}</span>
                  <span class="mp-badge mp-badge-info">${escapeHtml(a.status)}</span>
                </div>
                <p class="text-xs text-on-surface-variant mt-1">${escapeHtml(a.alert_reason || "Human counselor review recommended.")} • ${escapeHtml(formatDateTime(a.created_at))}</p>
              </div>
            </div>
            ${factorsHtml ? `<ul class="text-xs text-on-surface-variant space-y-0.5 bg-surface-container p-3 rounded-xl">${factorsHtml}</ul>` : ""}
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-pa-profile" data-sid="${a.student_id}">
                <span class="material-symbols-outlined text-sm">person</span>Profile
              </button>
              ${
                a.phone
                  ? `<button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-pa-call" data-sid="${a.student_id}" data-target="student" data-phone="${escapeHtml(a.phone)}"><span class="material-symbols-outlined text-sm">call</span>Call Student (${escapeHtml(a.phone)})</button>`
                  : `<span class="text-[11px] text-on-surface-variant italic">No student phone</span>`
              }
              ${
                a.parent_contact
                  ? `<button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-pa-call" data-sid="${a.student_id}" data-target="parent" data-phone="${escapeHtml(a.parent_contact)}"><span class="material-symbols-outlined text-sm">family_restroom</span>Call Parent (${escapeHtml(a.parent_contact)})</button>`
                  : ""
              }
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-pa-msg" data-sid="${a.student_id}">
                <span class="material-symbols-outlined text-sm">chat</span>Message
              </button>
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-pa-triage" data-aid="${a.id}">
                <span class="material-symbols-outlined text-sm">edit_note</span>Intervention / Status
              </button>
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-pa-followup" data-sid="${a.student_id}">
                <span class="material-symbols-outlined text-sm">event</span>Schedule Follow-up
              </button>
            </div>
          </div>`;
      })
      .join("");

    container.querySelectorAll(".btn-pa-profile").forEach((b) =>
      b.addEventListener("click", () => openStudentDrillDown(parseInt(b.dataset.sid, 10), loadCounselorSurveillance))
    );
    container.querySelectorAll(".btn-pa-call").forEach((b) =>
      b.addEventListener("click", () => handleClickToCall(parseInt(b.dataset.sid, 10), b.dataset.target, b.dataset.phone))
    );
    container.querySelectorAll(".btn-pa-msg").forEach((b) =>
      b.addEventListener("click", () => openCounselorMessageForStudent(parseInt(b.dataset.sid, 10)))
    );
    container.querySelectorAll(".btn-pa-triage").forEach((b) =>
      b.addEventListener("click", () => {
        const alertObj = alerts.find((x) => x.id === parseInt(b.dataset.aid, 10));
        openManageAlertModal(alertObj, () => {
          loadCounselorSurveillance();
          loadPriorityAlertsCards();
        });
      })
    );
    container.querySelectorAll(".btn-pa-followup").forEach((b) =>
      b.addEventListener("click", () => openFollowupSchedulerForStudent(parseInt(b.dataset.sid, 10)))
    );
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}

export async function handleClickToCall(studentId, target, phoneNumber) {
  try {
    const res = await API.recordClickToCall(studentId, {
      target,
      phone_number: phoneNumber,
      update_status: true,
    });
    showToast(`Logged ${target} outreach call (${res.phone_number}). Opening dialer...`);
    window.location.href = res.tel_uri;
    await loadCounselorSurveillance();
    if (activeCounselorSection === "alerts") await loadPriorityAlertsCards();
  } catch (err) {
    showToast("Click-to-call error: " + err.message, "error");
  }
}

export async function openCounselorMessageForStudent(studentId) {
  switchCounselorSection("messages");
  await loadCounselorMessagesSection(false);
  await openCounselorThread(studentId);
}

export async function openFollowupSchedulerForStudent(studentId) {
  switchCounselorSection("followups");
  await loadCounselorFollowupsSection();
  const sel = document.getElementById("fu-student-select");
  if (sel) sel.value = String(studentId);
  document.getElementById("fu-title")?.focus();
}

export async function loadCounselorMessagesSection(autoSelectFirst = true) {
  const listEl = document.getElementById("counselor-conversations-list");
  if (!listEl) return;

  const search = document.getElementById("counselor-msg-search")?.value.trim() || "";
  try {
    const convs = await API.counselorListMessages(search);
    if (!convs || convs.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-on-surface-variant italic p-3">No student conversations found.</p>`;
      return;
    }

    listEl.innerHTML = convs
      .map((c) => {
        const isActive = c.student_id === activeMessageStudentId;
        return `
          <div class="p-3 rounded-xl cursor-pointer border transition ${
            isActive
              ? "border-primary bg-primary-fixed/40"
              : "border-outline-variant/40 bg-surface-container hover:bg-surface-container-high"
          }" data-conv-sid="${c.student_id}">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-xs text-on-surface truncate">${escapeHtml(c.student_name)}</span>
              <div class="flex items-center gap-1 shrink-0">
                ${c.flagged_for_followup ? '<span class="material-symbols-outlined text-sm text-error" title="Flagged">flag</span>' : ""}
                ${c.unread_count > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-primary text-white text-[10px] font-bold">${c.unread_count}</span>` : ""}
              </div>
            </div>
            <div class="text-[10px] font-mono text-primary">${escapeHtml(c.usn)}</div>
            <div class="text-[11px] text-on-surface-variant truncate mt-1">${escapeHtml(c.last_message_preview)}</div>
          </div>`;
      })
      .join("");

    listEl.querySelectorAll("[data-conv-sid]").forEach((item) => {
      item.addEventListener("click", () => openCounselorThread(parseInt(item.dataset.convSid, 10)));
    });

    if (autoSelectFirst && !activeMessageStudentId && convs.length > 0) {
      await openCounselorThread(convs[0].student_id);
    }
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-error p-3">${escapeHtml(err.message)}</p>`;
  }
}

async function openCounselorThread(studentId) {
  activeMessageStudentId = studentId;
  activeMessageStudentPhone = null;
  const headerEl = document.getElementById("counselor-chat-header");
  const container = document.getElementById("counselor-chat-messages");
  const flagBtn = document.getElementById("counselor-chat-flag-btn");
  const callBtn = document.getElementById("counselor-chat-call-btn");
  if (!container) return;

  try {
    const thread = await API.counselorGetThread(studentId);
    activeMessageStudentPhone = thread.student_phone || null;
    if (headerEl) headerEl.textContent = `${thread.student_name} (${thread.usn})`;
    if (callBtn) {
      callBtn.classList.remove("hidden");
      callBtn.textContent = activeMessageStudentPhone
        ? `Call (${activeMessageStudentPhone})`
        : "Call Student";
      callBtn.title = activeMessageStudentPhone
        ? `Call ${thread.student_name} at ${activeMessageStudentPhone}`
        : "No phone number recorded for this student";
    }
    if (flagBtn) {
      flagBtn.classList.toggle("bg-rose-100", thread.flagged_for_followup);
      flagBtn.classList.toggle("text-rose-800", thread.flagged_for_followup);
      flagBtn.textContent = thread.flagged_for_followup ? "Flagged ✓" : "Flag Follow-up";
    }
    if (thread.unread_count > 0) {
      await API.counselorMarkThreadRead(studentId).catch(() => {});
    }
    renderChatMessages(container, thread.messages || [], "counselor");
  } catch (err) {
    if (callBtn) callBtn.classList.add("hidden");
    container.innerHTML = `<p class="text-xs text-error p-4">${escapeHtml(err.message)}</p>`;
  }
}

export async function loadCounselorAnnouncementsSection() {
  const listEl = document.getElementById("counselor-announcements-list");
  const multiSel = document.getElementById("ann-target-students");
  try {
    const [announcements, students] = await Promise.all([
      API.counselorListAnnouncements(),
      API.getStudentsRoster({}),
    ]);

    if (multiSel && students) {
      multiSel.innerHTML = students
        .map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.usn)})</option>`)
        .join("");
    }

    if (!listEl) return;
    if (!announcements || announcements.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No announcements published yet.</p>`;
      return;
    }

    listEl.innerHTML = announcements
      .map((a) => `
        <div class="mp-card p-4 space-y-2 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-sm text-on-surface">${escapeHtml(a.title)}</span>
              <span class="mp-badge mp-badge-info">${escapeHtml(a.priority)}</span>
              <span class="mp-badge ${a.status === "Published" ? "mp-badge-low" : "mp-badge-neutral"}">${escapeHtml(a.status)}</span>
            </div>
            <span class="text-[11px] text-on-surface-variant">Target: <strong>${escapeHtml(a.target_type)}${a.target_value ? ` (${escapeHtml(a.target_value)})` : ""}</strong></span>
          </div>
          <p class="text-on-surface-variant">${escapeHtml(a.description)}</p>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline-variant/30">
            <span class="text-[11px] text-on-surface-variant">Delivered: <strong>${a.total_recipients}</strong> • Read: <strong>${a.read_count}</strong> • Published: ${escapeHtml(formatDateTime(a.publish_at))}</span>
            <div class="flex items-center gap-1.5">
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-ann-edit" data-id="${a.id}">Edit</button>
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-ann-archive" data-id="${a.id}">Archive</button>
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm text-error btn-ann-withdraw" data-id="${a.id}">Withdraw</button>
            </div>
          </div>
        </div>`
      )
      .join("");

    listEl.querySelectorAll(".btn-ann-edit").forEach((b) =>
      b.addEventListener("click", () => {
        const ann = announcements.find((x) => x.id === parseInt(b.dataset.id, 10));
        if (!ann) return;
        editingAnnouncementId = ann.id;
        document.getElementById("ann-title").value = ann.title;
        document.getElementById("ann-description").value = ann.description;
        document.getElementById("ann-priority").value = ann.priority;
        document.getElementById("ann-submit-btn").textContent = "Save Announcement Changes";
        document.getElementById("ann-title").focus();
      })
    );
    listEl.querySelectorAll(".btn-ann-archive").forEach((b) =>
      b.addEventListener("click", async () => {
        await API.counselorUpdateAnnouncement(parseInt(b.dataset.id, 10), { status: "Archived" });
        showToast("Announcement archived.");
        await loadCounselorAnnouncementsSection();
      })
    );
    listEl.querySelectorAll(".btn-ann-withdraw").forEach((b) =>
      b.addEventListener("click", async () => {
        await API.counselorUpdateAnnouncement(parseInt(b.dataset.id, 10), { status: "Withdrawn" });
        showToast("Announcement withdrawn.");
        await loadCounselorAnnouncementsSection();
      })
    );
  } catch (err) {
    if (listEl) listEl.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}

export async function loadCounselorFollowupsSection() {
  const listEl = document.getElementById("counselor-followups-list");
  const studentSel = document.getElementById("fu-student-select");
  const statusFilter = document.getElementById("fu-filter-status")?.value || "ALL";

  try {
    const [followups, students] = await Promise.all([
      API.counselorListFollowups(statusFilter),
      API.getStudentsRoster({}),
    ]);

    if (studentSel && students) {
      const prev = studentSel.value;
      studentSel.innerHTML = `<option value="">Select student...</option>` +
        students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.usn)})</option>`).join("");
      if (prev) studentSel.value = prev;
    }

    if (!listEl) return;
    if (!followups || followups.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No follow-ups match the selected filter.</p>`;
      return;
    }

    listEl.innerHTML = followups
      .map((f) => `
        <div class="mp-card p-4 space-y-2 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="font-bold text-sm text-on-surface">${escapeHtml(f.title)}</span>
              <span class="text-on-surface-variant ml-2">${escapeHtml(f.student_name)} (${escapeHtml(f.usn)})</span>
            </div>
            <span class="mp-badge ${f.status === "Completed" ? "mp-badge-low" : f.status === "Pending" ? "mp-badge-moderate" : "mp-badge-neutral"}">${escapeHtml(f.status)}</span>
          </div>
          <div class="text-on-surface-variant flex flex-wrap gap-4">
            <span><strong>Scheduled:</strong> ${escapeHtml(formatDateTime(f.scheduled_for))}</span>
            <span><strong>Method:</strong> ${escapeHtml(f.contact_method)}</span>
          </div>
          ${f.notes ? `<p class="text-on-surface-variant">${escapeHtml(f.notes)}</p>` : ""}
          ${f.outcome_notes ? `<div class="p-2 rounded-lg bg-surface-container text-on-surface"><strong>Outcome:</strong> ${escapeHtml(f.outcome_notes)}</div>` : ""}
          <div class="flex flex-wrap gap-2 pt-1">
            ${
              f.status !== "Completed"
                ? `<button type="button" class="mp-btn mp-btn-primary mp-btn-sm btn-fu-complete" data-id="${f.id}">Mark Completed</button>`
                : `<button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-fu-reopen" data-id="${f.id}">Reopen Case</button>`
            }
          </div>
        </div>`
      )
      .join("");

    listEl.querySelectorAll(".btn-fu-complete").forEach((b) =>
      b.addEventListener("click", async () => {
        await API.counselorUpdateFollowup(parseInt(b.dataset.id, 10), {
          status: "Completed",
          outcome_notes: "Follow-up completed by counselor.",
        });
        showToast("Follow-up marked completed.");
        await loadCounselorFollowupsSection();
        await loadCounselorSurveillance();
      })
    );
    listEl.querySelectorAll(".btn-fu-reopen").forEach((b) =>
      b.addEventListener("click", async () => {
        await API.counselorUpdateFollowup(parseInt(b.dataset.id, 10), {
          reopen_case: true,
          outcome_notes: "Case reopened for continued follow-up.",
        });
        showToast("Case reopened.");
        await loadCounselorFollowupsSection();
        await loadCounselorSurveillance();
      })
    );
  } catch (err) {
    if (listEl) listEl.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}

export async function loadCounselorSettingsSection() {
  const auditEl = document.getElementById("counselor-audit-logs-list");
  if (!auditEl) return;
  try {
    const logs = await API.getAuditLogs(30);
    if (!logs || logs.length === 0) {
      auditEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No audit events recorded yet.</p>`;
      return;
    }
    auditEl.innerHTML = logs
      .map(
        (l) => `
        <div class="p-2.5 rounded-lg bg-surface-container flex items-center justify-between gap-2 text-xs">
          <div>
            <span class="font-bold text-primary">${escapeHtml(l.action)}</span>
            <span class="text-on-surface-variant ml-1">(${escapeHtml(l.target_type)} #${l.target_id ?? "—"}) ${escapeHtml(l.details || "")}</span>
          </div>
          <span class="text-[11px] text-on-surface-variant shrink-0">${escapeHtml(formatDateTime(l.created_at))}</span>
        </div>`
      )
      .join("");
  } catch (err) {
    auditEl.innerHTML = `<p class="text-xs text-error">${escapeHtml(err.message)}</p>`;
  }
}
