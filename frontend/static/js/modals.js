/**
 * modals.js
 * Shared Modal Controllers:
 * - Assessment Results & Circular Gauge
 * - Counselor Alert Triage & Case Notes
 * - Student Profile Drilldown (Trend + Drivers + Case History)
 * - ML Algorithm Benchmark
 * - 24/7 Crisis Helplines
 * - Recovery Buffer Editor & Info Disclosures
 */

import { API } from "./api.js";
import { renderBenchmarkChart, renderTrendChart } from "./charts.js";
import { state } from "./state.js";
import {
  closeAllModals,
  escapeHtml,
  formatDateTime,
  renderActionRecommendationsHtml,
  renderSubmissionFeedbackHtml,
  showToast,
} from "./ui.js";

let modalActionHooks = {
  onCallStudentOrParent: null,
  onMessageStudent: null,
  onScheduleFollowup: null,
  onLoadDrilldownWellbeing: null,
};

export function registerModalActionHooks(hooks) {
  modalActionHooks = { ...modalActionHooks, ...hooks };
}

export function initModalListeners() {
  document.querySelectorAll(".modal-close-btn").forEach((btn) => {
    btn.addEventListener("click", closeAllModals);
  });

  document.querySelectorAll(".modal-container").forEach((modal) => {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) {
        modal.classList.add("hidden");
      }
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllModals();
    }
  });
}

export function openCrisisModal() {
  document.getElementById("crisis-modal")?.classList.remove("hidden");
}

export function displayAssessmentModal(assessment, isPreview = false) {
  state.lastAssessmentResult = assessment;
  const modal = document.getElementById("assessment-modal");
  if (!modal) return;

  const title = document.getElementById("modal-risk-title");
  const score = document.getElementById("modal-risk-score");
  const badge = document.getElementById("modal-risk-badge");
  const driversList = document.getElementById("modal-drivers-list");
  const protectiveList = document.getElementById("modal-protective-list");
  const feedbackContainer = document.getElementById("modal-submission-feedback");
  const recsContainer = document.getElementById("modal-recs-container");
  const meterArc = document.getElementById("modal-meter-arc");
  const previewBanner = document.getElementById("modal-preview-banner");

  if (previewBanner) previewBanner.classList.toggle("hidden", !isPreview);
  if (title) title.textContent = `${assessment.risk_level} Risk Level Detected`;
  if (score) score.textContent = `${Number(assessment.risk_score).toFixed(0)}%`;
  if (badge) {
    badge.textContent = assessment.risk_level;
    badge.className = "mp-badge uppercase tracking-wider ";
    if (assessment.risk_level === "High") {
      badge.classList.add("badge-high", "alert-pulse-high");
    } else if (assessment.risk_level === "Moderate") {
      badge.classList.add("badge-moderate");
    } else {
      badge.classList.add("badge-low");
    }
  }

  let strokeColor = "#2f5d4a";
  if (assessment.risk_level === "High") strokeColor = "#c52222";
  else if (assessment.risk_level === "Moderate") strokeColor = "#8a5624";

  if (meterArc) {
    meterArc.style.stroke = strokeColor;
    const offset = 283 - (Number(assessment.risk_score) / 100) * 283;
    meterArc.style.strokeDashoffset = Math.max(0, offset);
  }

  if (feedbackContainer) {
    feedbackContainer.innerHTML = renderSubmissionFeedbackHtml(assessment.submission_feedback);
  }

  if (driversList) {
    driversList.innerHTML = (assessment.primary_drivers || [])
      .map(
        (d) => `
        <li class="flex items-start text-xs text-on-surface-variant gap-2">
          <span class="text-error font-bold shrink-0">•</span>
          <span>${escapeHtml(d)}</span>
        </li>`
      )
      .join("");
  }

  if (protectiveList) {
    protectiveList.innerHTML = (assessment.protective_factors || [])
      .map(
        (p) => `
        <li class="flex items-start text-xs text-on-surface-variant gap-2">
          <span class="text-primary font-bold shrink-0">✓</span>
          <span>${escapeHtml(p)}</span>
        </li>`
      )
      .join("");
  }

  if (recsContainer) {
    recsContainer.innerHTML = renderActionRecommendationsHtml(assessment.recommendations);
  }

  modal.classList.remove("hidden");
}

export function openManageAlertModal(alertObj, onUpdated) {
  if (!alertObj) return;
  const modal = document.getElementById("manage-alert-modal");
  if (!modal) return;

  document.getElementById("modal-alert-student").textContent = `${alertObj.student_name} (${alertObj.student_id_number})`;
  document.getElementById("modal-alert-score").textContent = `${Number(alertObj.risk_score).toFixed(0)}% (${alertObj.risk_level} Risk)`;
  const statusSelectEl = document.getElementById("modal-alert-status-select");
  if (statusSelectEl) {
    const legacyToFriendly = {
      NEW: "New Alert",
      IN_REVIEW: "Under Review",
      CONTACTED: "Student Contacted",
      RESOLVED: "Resolved",
    };
    const desired = alertObj.status;
    const hasExact = [...statusSelectEl.options].some((o) => o.value === desired);
    statusSelectEl.value = hasExact ? desired : (legacyToFriendly[desired] || "New Alert");
  }

  const notesList = document.getElementById("modal-alert-notes-list");
  if (notesList) {
    if (alertObj.recent_notes && alertObj.recent_notes.length > 0) {
      notesList.innerHTML = alertObj.recent_notes
        .map(
          (n) => `
          <div class="p-3 bg-white rounded-lg text-xs space-y-1 border border-outline-variant/30">
            <div class="flex justify-between gap-2 font-semibold text-on-surface">
              <span>${escapeHtml(n.counselor_name)}</span>
              <span class="text-on-surface-variant font-normal">${escapeHtml(formatDateTime(n.created_at))}</span>
            </div>
            <p class="text-on-surface-variant">${escapeHtml(n.note_content)}</p>
            <span class="inline-block px-2 py-0.5 bg-surface-container rounded text-on-surface-variant font-mono text-[10px]">${escapeHtml(n.action_taken)}</span>
          </div>`
        )
        .join("");
    } else {
      notesList.innerHTML = `<p class="text-xs text-on-surface-variant italic">No clinical notes recorded yet.</p>`;
    }
  }

  const saveBtn = document.getElementById("btn-save-alert-update");
  if (saveBtn) {
    saveBtn.onclick = async () => {
      const newStatus = document.getElementById("modal-alert-status-select").value;
      const newNoteEl = document.getElementById("modal-alert-new-note");
      const newActionEl = document.getElementById("modal-alert-action-taken");
      const counselorName = state.authenticatedUser?.name || "Campus Counselor";

      saveBtn.disabled = true;
      try {
        await API.updateAlertStatus(alertObj.id, {
          status: newStatus,
          counselor_name: counselorName,
          note_content: newNoteEl?.value || "",
          action_taken: newActionEl?.value || "",
        });
        if (newNoteEl) newNoteEl.value = "";
        if (newActionEl) newActionEl.value = "";
        modal.classList.add("hidden");
        showToast("Alert status & case note updated.");
        if (typeof onUpdated === "function") await onUpdated();
      } catch (err) {
        showToast("Error updating alert: " + err.message, "error");
      } finally {
        saveBtn.disabled = false;
      }
    };
  }

  modal.classList.remove("hidden");
}

export async function openStudentDrillDown(studentId, onUpdated = null, initialTab = "overview") {
  const modal = document.getElementById("student-drilldown-modal");
  if (!modal) return;

  try {
    const detail = await API.getStudentDetail(studentId);
    renderDrilldownProfile(detail, onUpdated);
    setDrilldownTab(initialTab || "overview");
    if (typeof modalActionHooks.onLoadDrilldownWellbeing === "function") {
      modalActionHooks.onLoadDrilldownWellbeing(studentId);
    }
    modal.classList.remove("hidden");
    setTimeout(() => {
      renderTrendChart("drilldown-trend-chart", detail.history || []);
    }, 40);
  } catch (err) {
    showToast("Could not load student profile: " + err.message, "error");
  }
}

function setDrilldownTab(tabName) {
  document.querySelectorAll(".drilldown-tab-btn").forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("bg-primary", active);
    btn.classList.toggle("text-white", active);
    btn.classList.toggle("bg-surface-container-high", !active);
    btn.classList.toggle("text-on-surface-variant", !active);
  });
  document.querySelectorAll(".drilldown-tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== `drilldown-panel-${tabName}`);
  });
  if (tabName === "overview") {
    setTimeout(() => window.dispatchEvent(new Event("resize")), 40);
  }
}

function renderDrilldownProfile(detail, onUpdated) {
  document.getElementById("drilldown-name").textContent = detail.name;
  document.getElementById("drilldown-meta").textContent =
    `USN: ${detail.usn || detail.student_id_number} • ${detail.department} • Year ${detail.year_of_study} (Semester ${detail.semester || "—"}) • ${detail.email}`;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("drilldown-phone", detail.phone || "Not provided");
  setText("drilldown-parent", detail.parent_contact || "Not provided");
  setText("drilldown-last-assessment", detail.last_assessment_at ? formatDateTime(detail.last_assessment_at) : "Never assessed");
  setText("drilldown-last-activity", detail.last_activity_at ? formatDateTime(detail.last_activity_at) : "—");
  setText("drilldown-total-assessments", `${(detail.assessments || []).length} recorded`);

  const deltaTxt =
    typeof detail.risk_delta === "number"
      ? ` (${detail.risk_delta > 0 ? "+" : ""}${detail.risk_delta.toFixed(1)}%)`
      : "";
  setText("drilldown-risk-trend", `${detail.risk_trend || "—"}${deltaTxt}`);

  const attentionEl = document.getElementById("drilldown-attention-reasons");
  if (attentionEl) {
    if (detail.attention_reasons && detail.attention_reasons.length > 0) {
      attentionEl.innerHTML = detail.attention_reasons
        .map((r) => `<span class="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-semibold">${escapeHtml(r)}</span>`)
        .join("");
      attentionEl.classList.remove("hidden");
    } else {
      attentionEl.innerHTML = "";
      attentionEl.classList.add("hidden");
    }
  }

  const statusSelect = document.getElementById("drilldown-status-select");
  const statusSaveBtn = document.getElementById("drilldown-status-save");
  if (statusSelect) statusSelect.value = detail.counselor_status || "Pending";
  if (statusSaveBtn && statusSelect) {
    statusSaveBtn.onclick = async () => {
      statusSaveBtn.disabled = true;
      try {
        await API.updateStudentCounselorStatus(detail.id, {
          counselor_status: statusSelect.value,
        });
        showToast(`Updated ${detail.name} status to ${statusSelect.value}.`);
        if (typeof onUpdated === "function") await onUpdated();
      } catch (err) {
        showToast("Status update failed: " + err.message, "error");
      } finally {
        statusSaveBtn.disabled = false;
      }
    };
  }

  // Direct Priority Actions: Call Student, Call Parent, Message, Schedule Follow-up
  const btnCallStudent = document.getElementById("drilldown-btn-call-student");
  if (btnCallStudent) {
    btnCallStudent.classList.toggle("hidden", !detail.phone);
    btnCallStudent.onclick = () => {
      if (detail.phone && typeof modalActionHooks.onCallStudentOrParent === "function") {
        modalActionHooks.onCallStudentOrParent(detail.id, "student", detail.phone);
      }
    };
  }

  const btnCallParent = document.getElementById("drilldown-btn-call-parent");
  if (btnCallParent) {
    btnCallParent.classList.toggle("hidden", !detail.parent_contact);
    btnCallParent.onclick = () => {
      if (detail.parent_contact && typeof modalActionHooks.onCallStudentOrParent === "function") {
        modalActionHooks.onCallStudentOrParent(detail.id, "parent", detail.parent_contact);
      }
    };
  }

  const btnMsg = document.getElementById("drilldown-btn-message");
  if (btnMsg) {
    btnMsg.onclick = () => {
      closeAllModals();
      if (typeof modalActionHooks.onMessageStudent === "function") {
        modalActionHooks.onMessageStudent(detail.id);
      }
    };
  }

  const btnFollowup = document.getElementById("drilldown-btn-followup");
  if (btnFollowup) {
    btnFollowup.onclick = () => {
      closeAllModals();
      if (typeof modalActionHooks.onScheduleFollowup === "function") {
        modalActionHooks.onScheduleFollowup(detail.id);
      }
    };
  }

  // Score & Tier header
  const scoreElem = document.getElementById("drilldown-risk-score");
  const levelElem = document.getElementById("drilldown-risk-level");
  const driversEl = document.getElementById("drilldown-drivers");
  const protectiveEl = document.getElementById("drilldown-protective");
  const recsEl = document.getElementById("drilldown-recs");

  if (detail.latest_assessment) {
    scoreElem.textContent = `${Number(detail.latest_assessment.risk_score).toFixed(0)}%`;
    levelElem.textContent = detail.latest_assessment.risk_level;
    levelElem.className = `font-bold text-xs uppercase ${
      detail.latest_assessment.risk_level === "High"
        ? "text-error"
        : detail.latest_assessment.risk_level === "Moderate"
        ? "text-tertiary"
        : "text-primary"
    }`;
    if (driversEl) {
      driversEl.innerHTML = (detail.latest_assessment.primary_drivers || [])
        .map((d) => `<li class="text-xs text-on-surface-variant">• ${escapeHtml(d)}</li>`)
        .join("");
    }
    if (protectiveEl) {
      protectiveEl.innerHTML = (detail.latest_assessment.protective_factors || [])
        .map((p) => `<li class="text-xs text-on-surface-variant">✓ ${escapeHtml(p)}</li>`)
        .join("");
    }
    if (recsEl) {
      recsEl.innerHTML = (detail.latest_assessment.recommendations || [])
        .map((r) => {
          const steps = (r.action_steps || [])
            .map((st) => `<li class="text-[11px] text-on-surface-variant">• ${escapeHtml(st)}</li>`)
            .join("");
          return `
            <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/30 space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-xs text-on-surface">${escapeHtml(r.title)}</span>
                <span class="mp-badge ${r.priority === "High" ? "mp-badge-high" : "mp-badge-low"}">${escapeHtml(r.priority)}</span>
              </div>
              <ul class="space-y-0.5">${steps}</ul>
            </div>`;
        })
        .join("");
    }
  } else {
    scoreElem.textContent = "—";
    levelElem.textContent = "Unassessed";
    levelElem.className = "font-bold text-xs uppercase text-on-surface-variant";
    if (driversEl) driversEl.innerHTML = `<li class="text-xs text-on-surface-variant italic">No assessments submitted yet.</li>`;
    if (protectiveEl) protectiveEl.innerHTML = `<li class="text-xs text-on-surface-variant italic">Pending initial check-in.</li>`;
    if (recsEl) recsEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No AI recommendations generated yet.</p>`;
  }

  // Latest Sleep/Lifestyle & Emotional Wellness Snapshots
  const latestRec = (detail.assessments || [])[0] || null;
  const lifestyleEl = document.getElementById("drilldown-lifestyle-grid");
  const wellnessEl = document.getElementById("drilldown-wellness-grid");
  if (lifestyleEl) {
    if (!latestRec) {
      lifestyleEl.innerHTML = `<p class="text-xs text-on-surface-variant italic col-span-full">No sleep or lifestyle metrics recorded yet.</p>`;
    } else {
      lifestyleEl.innerHTML = `
        <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Sleep Duration</span><strong class="text-xs">${Number(latestRec.sleep_hours_per_night).toFixed(1)} hrs/night</strong></div>
        <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Sleep Quality</span><strong class="text-xs">${latestRec.sleep_quality}/10</strong></div>
        <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Screen Time</span><strong class="text-xs">${Number(latestRec.screen_time_hours).toFixed(1)} hrs/day</strong></div>
        <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Exercise</span><strong class="text-xs">${latestRec.exercise_days} days/wk</strong></div>
        <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Social Support</span><strong class="text-xs">${latestRec.social_support}/10</strong></div>
        <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Study / CGPA</span><strong class="text-xs">${Number(latestRec.study_hours_per_day).toFixed(1)}h • ${Number(latestRec.gpa).toFixed(2)}</strong></div>
      `;
    }
  }

  if (wellnessEl) {
    if (!latestRec) {
      wellnessEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No emotional wellness updates recorded yet.</p>`;
    } else {
      wellnessEl.innerHTML = `
        <div class="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 text-xs">
          <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Mood &amp; Energy</span><strong>${latestRec.mood_energy}/10</strong></div>
          <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Stress Level</span><strong>${latestRec.self_reported_stress}/10</strong></div>
          <div class="p-2.5 rounded-lg bg-white border border-outline-variant/30"><span class="text-[10px] text-on-surface-variant block">Overwhelmed</span><strong>${latestRec.feeling_overwhelmed}/10</strong></div>
        </div>
        ${
          latestRec.notes
            ? `<div class="mt-2 p-2.5 rounded-lg bg-white border border-outline-variant/30 text-xs text-on-surface-variant"><strong>Student Note:</strong> ${escapeHtml(latestRec.notes)}</div>`
            : ""
        }
      `;
    }
  }

  // Tab 2: ALL Previous Burnout Assessments
  const allAssessmentsEl = document.getElementById("drilldown-all-assessments");
  if (allAssessmentsEl) {
    const allList = detail.assessments || [];
    if (allList.length === 0) {
      allAssessmentsEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No previous burnout assessments found.</p>`;
    } else {
      allAssessmentsEl.innerHTML = allList
        .map((a, idx) => {
          const badgeClass =
            a.risk_level === "High"
              ? "mp-badge-high"
              : a.risk_level === "Moderate"
              ? "mp-badge-moderate"
              : "mp-badge-low";
          return `
            <div class="p-4 rounded-xl bg-surface-container border border-outline-variant/40 space-y-2 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-bold text-on-surface">
                  #${allList.length - idx} • ${escapeHtml(formatDateTime(a.created_at))}
                </div>
                <div class="flex items-center gap-2">
                  <span class="font-bold text-on-surface">${Number(a.risk_score).toFixed(1)}%</span>
                  <span class="mp-badge ${badgeClass}">${escapeHtml(a.risk_level)}</span>
                </div>
              </div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-on-surface-variant">
                <span>CGPA: <strong class="text-on-surface">${Number(a.gpa).toFixed(2)}</strong></span>
                <span>Sleep: <strong class="text-on-surface">${Number(a.sleep_hours_per_night).toFixed(1)}h (Q:${a.sleep_quality}/10)</strong></span>
                <span>Stress / Mood: <strong class="text-on-surface">${a.self_reported_stress}/10 • ${a.mood_energy}/10</strong></span>
                <span>Screen / Exercise: <strong class="text-on-surface">${Number(a.screen_time_hours).toFixed(1)}h • ${a.exercise_days}d</strong></span>
              </div>
              <div class="text-[11px] text-on-surface-variant">
                <strong>Drivers:</strong> ${escapeHtml((a.primary_drivers || []).join("; ") || "None")}
              </div>
              ${a.notes ? `<div class="text-[11px] text-on-surface-variant italic">Note: ${escapeHtml(a.notes)}</div>` : ""}
            </div>`;
        })
        .join("");
    }
  }

  // Tab 3: Communications & Intervention History
  renderDrilldownCommunications(detail);
  const alertsEl = document.getElementById("drilldown-alerts-list");
  if (alertsEl) {
    const alerts = detail.alerts || [];
    if (alerts.length === 0) {
      alertsEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No high-risk alert escalations recorded for this student.</p>`;
    } else {
      alertsEl.innerHTML = alerts
        .map(
          (al) => `
          <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div class="font-semibold text-on-surface">${escapeHtml(al.alert_reason || "High Risk Alert")}</div>
              <div class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(al.created_at))} • ${al.notes_count} triage note(s)</div>
            </div>
            <span class="mp-badge ${al.status === "NEW" ? "mp-badge-high" : al.status === "RESOLVED" ? "mp-badge-low" : "mp-badge-info"}">${escapeHtml(al.status)}</span>
          </div>`
        )
        .join("");
    }
  }

  // Communication Logger Form inside Student Profile
  const commForm = document.getElementById("drilldown-comm-form");
  if (commForm) {
    commForm.onsubmit = async (e) => {
      e.preventDefault();
      const channel = document.getElementById("drilldown-comm-channel")?.value || "Email";
      const summary = document.getElementById("drilldown-comm-summary")?.value.trim() || "";
      const actionTaken = document.getElementById("drilldown-comm-action")?.value.trim() || "Follow-up Logged";
      const followUpDate = document.getElementById("drilldown-comm-followup")?.value || null;
      const statusUpdate = document.getElementById("drilldown-comm-status")?.value || null;

      if (!summary) {
        showToast("Please enter communication summary notes.", "warning");
        return;
      }

      const submitBtn = document.getElementById("drilldown-comm-submit");
      if (submitBtn) submitBtn.disabled = true;
      try {
        await API.createStudentCommunication(detail.id, {
          channel,
          summary,
          action_taken: actionTaken,
          follow_up_date: followUpDate || null,
          counselor_status: statusUpdate || null,
        });
        document.getElementById("drilldown-comm-summary").value = "";
        document.getElementById("drilldown-comm-action").value = "";
        document.getElementById("drilldown-comm-followup").value = "";
        showToast("Counselor communication & follow-up saved.");

        const refreshed = await API.getStudentDetail(detail.id);
        renderDrilldownProfile(refreshed, onUpdated);
        setDrilldownTab("interventions");
        if (typeof onUpdated === "function") await onUpdated();
      } catch (err) {
        showToast("Failed to save communication: " + err.message, "error");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    };
  }

  // Bind modal tab buttons
  document.querySelectorAll(".drilldown-tab-btn").forEach((btn) => {
    btn.onclick = () => setDrilldownTab(btn.dataset.tab || "overview");
  });
  setDrilldownTab("overview");
}

function renderDrilldownCommunications(detail) {
  const commsEl = document.getElementById("drilldown-comms-list");
  if (!commsEl) return;

  const comms = detail.communications || [];
  if (comms.length === 0) {
    commsEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No previous counselor communications logged yet.</p>`;
    return;
  }

  commsEl.innerHTML = comms
    .map(
      (c) => `
      <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/30 text-xs space-y-1">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="mp-badge mp-badge-info">${escapeHtml(c.channel)}</span>
            <span class="font-bold text-on-surface">${escapeHtml(c.counselor_name)}</span>
          </div>
          <span class="text-[11px] text-on-surface-variant">${escapeHtml(formatDateTime(c.created_at))}</span>
        </div>
        <p class="text-on-surface-variant leading-relaxed">${escapeHtml(c.summary)}</p>
        <div class="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
          <span class="px-2 py-0.5 rounded bg-white border border-outline-variant/40 text-on-surface font-medium">${escapeHtml(c.action_taken)}</span>
          ${c.follow_up_date ? `<span class="text-primary font-semibold">Follow-up: ${escapeHtml(c.follow_up_date)}</span>` : ""}
        </div>
      </div>`
    )
    .join("");
}

export async function openBenchmarkModal() {
  const modal = document.getElementById("benchmark-modal");
  const tbody = document.getElementById("benchmark-table-body");
  if (!modal || !tbody) return;

  tbody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-on-surface-variant">Loading benchmark metrics...</td></tr>`;
  modal.classList.remove("hidden");

  try {
    if (!state.cachedBenchmark) {
      state.cachedBenchmark = await API.getModelInfo();
    }
    const data = state.cachedBenchmark;
    renderBenchmarkChart("benchmark-bar-chart", data);

    tbody.innerHTML = Object.entries(data.models_benchmark || {})
      .map(([name, metrics]) => {
        const isChamp = name === data.best_model;
        return `
          <tr>
            <td class="font-semibold text-on-surface">
              ${escapeHtml(name)}
              ${isChamp ? '<span class="mp-badge mp-badge-low ml-1.5">Champion</span>' : ""}
            </td>
            <td class="font-mono">${(metrics.accuracy * 100).toFixed(2)}%</td>
            <td class="font-mono">${(metrics.f1_weighted * 100).toFixed(2)}%</td>
            <td class="font-mono">${(metrics.precision_macro * 100).toFixed(2)}%</td>
            <td class="font-mono">${(metrics.recall_macro * 100).toFixed(2)}%</td>
          </tr>`;
      })
      .join("");

    const champ = data.models_benchmark?.[data.best_model];
    const featBox = document.getElementById("benchmark-features-container");
    if (champ?.feature_importances && featBox) {
      featBox.innerHTML = Object.entries(champ.feature_importances)
        .slice(0, 7)
        .map(
          ([f, imp]) => `
          <div class="flex justify-between items-center text-xs py-1.5 border-b border-outline-variant/20 last:border-none">
            <span class="text-on-surface-variant capitalize">${escapeHtml(f.replace(/_/g, " "))}</span>
            <span class="font-mono font-semibold text-primary">${Number(imp).toFixed(4)} weight</span>
          </div>`
        )
        .join("");
    }
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-error">Benchmark error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

export function openBufferModal(currentMinutes, onSave) {
  const modal = document.getElementById("buffer-modal");
  const select = document.getElementById("buffer-modal-select");
  const saveBtn = document.getElementById("buffer-modal-save-btn");
  if (!modal || !select || !saveBtn) return;

  select.value = String(currentMinutes || 30);
  saveBtn.onclick = () => {
    const mins = parseInt(select.value, 10);
    modal.classList.add("hidden");
    if (typeof onSave === "function") onSave(mins);
  };
  modal.classList.remove("hidden");
}
