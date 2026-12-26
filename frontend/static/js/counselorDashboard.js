/**
 * counselorDashboard.js
 * Live Student Monitoring Dashboard & Counselor Surveillance:
 * - Automatic live sync polling for newly registered students & wellness check-ins
 * - Centralized table with USN, Name, Dept, Year/Sem, Phone, Parent Contact,
 *   Risk Level & Change, Latest Score, Last Update/Activity, and Counselor Status
 * - Attention-required & missing-recent-update highlights
 * - Alert triage queue, cohort/department charts, student drilldown, and CSV export
 */

import { API } from "./api.js";
import { openManageAlertModal, openStudentDrillDown } from "./modals.js";
import { state } from "./state.js";
import { debounce, escapeHtml, formatDateTime, showToast } from "./ui.js";

let latestRosterCache = [];
let kpiFullRosterCache = [];
let kpiAllAlertsCache = [];
let kpiSummaryCache = null;
let activeKpiDetailKey = null;
let livePollTimer = null;
let lastKnownEventVersion = null;
let quickFilterMode = "ALL"; // ALL | ATTENTION | STALE | WORSENING
let onLiveEventHook = null;

export function registerLiveMonitoringHook(fn) {
  onLiveEventHook = fn;
}

export async function loadCounselorSurveillance() {
  try {
    const staleDays = parseInt(document.getElementById("stale-days-select")?.value || "7", 10);
    const [summary, liveStatus, filterOpts, fullRoster] = await Promise.all([
      API.getCohortSummary(),
      API.getLiveMonitoringStatus().catch(() => null),
      API.getFilterOptions().catch(() => null),
      API.getStudentsRoster({ staleDays }).catch(() => []),
    ]);

    kpiSummaryCache = summary;
    kpiFullRosterCache = Array.isArray(fullRoster) ? fullRoster : [];
    updateCounselorKPIs(summary);
    if (filterOpts) populateAdvancedFilterDropdowns(filterOpts);

    if (liveStatus) {
      lastKnownEventVersion = liveStatus.version;
      renderLiveActivityFeed(liveStatus.recent_events || []);
    }

    updateSyncTimestamp();
    const pendingTasks = [refreshAlerts("ALL"), refreshStudentsRoster()];
    if (state.authenticatedUser?.role === "admin") {
      pendingTasks.push(loadAdminCounselorMonitoring());
    }
    await Promise.all(pendingTasks);
    if (activeKpiDetailKey) {
      renderKpiDetailPanel(activeKpiDetailKey);
    }
    startLiveMonitoringPoll();
  } catch (err) {
    console.error("Error loading counselor surveillance:", err);
    showToast("Failed to load counselor dashboard: " + err.message, "error");
  }
}

function populateAdvancedFilterDropdowns(opts) {
  const deptSel = document.getElementById("filter-department");
  const semSel = document.getElementById("filter-semester");
  if (deptSel) {
    const current = deptSel.value || "ALL";
    deptSel.innerHTML = `<option value="ALL">All Departments</option>`;
    (opts.departments || []).forEach((d) => {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      deptSel.appendChild(opt);
    });
    deptSel.value = [...deptSel.options].some((o) => o.value === current) ? current : "ALL";
  }
  if (semSel) {
    const current = semSel.value || "";
    semSel.innerHTML = `<option value="">All Semesters</option>`;
    (opts.semesters || []).forEach((sem) => {
      const opt = document.createElement("option");
      opt.value = String(sem);
      opt.textContent = `Semester ${sem}`;
      semSel.appendChild(opt);
    });
    semSel.value = [...semSel.options].some((o) => o.value === current) ? current : "";
  }
}

export function stopLiveMonitoringPoll() {
  if (livePollTimer) {
    clearInterval(livePollTimer);
    livePollTimer = null;
  }
}

function startLiveMonitoringPoll() {
  stopLiveMonitoringPoll();
  livePollTimer = setInterval(async () => {
    if (
      document.hidden ||
      state.activePage !== "counselor" ||
      !["counselor", "admin"].includes(state.authenticatedUser?.role)
    ) {
      return;
    }
    try {
      const liveStatus = await API.getLiveMonitoringStatus();
      updateSyncTimestamp();
      if (lastKnownEventVersion !== null && liveStatus.version !== lastKnownEventVersion) {
        lastKnownEventVersion = liveStatus.version;
        renderLiveActivityFeed(liveStatus.recent_events || []);
        if (liveStatus.latest_event?.summary) {
          showToast(`Live update: ${liveStatus.latest_event.summary}`);
        }
        const staleDays = parseInt(document.getElementById("stale-days-select")?.value || "7", 10);
        const [summary, fullRoster] = await Promise.all([
          API.getCohortSummary(),
          API.getStudentsRoster({ staleDays }).catch(() => kpiFullRosterCache),
        ]);
        kpiSummaryCache = summary;
        kpiFullRosterCache = Array.isArray(fullRoster) ? fullRoster : [];
        updateCounselorKPIs(summary);
        await Promise.all([refreshAlerts(getActiveAlertTab()), refreshStudentsRoster()]);
        if (activeKpiDetailKey) {
          renderKpiDetailPanel(activeKpiDetailKey);
        }
        if (typeof onLiveEventHook === "function") {
          onLiveEventHook(liveStatus.latest_event);
        }
      }
    } catch {
      // Transient polling errors ignored quietly
    }
  }, 8000);
}

function updateSyncTimestamp() {
  const el = document.getElementById("counselor-last-synced");
  if (el) {
    el.textContent = `Synced ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
  }
}

function getActiveAlertTab() {
  const active = document.querySelector(".alert-tab-btn.active");
  return active?.dataset.status || "ALL";
}

function updateCounselorKPIs(summary) {
  const assessed = summary.assessed_students || 0;
  document.getElementById("kpi-total-students").textContent = summary.total_students ?? 0;
  document.getElementById("kpi-high-risk").textContent = summary.high_risk_count ?? 0;
  document.getElementById("kpi-active-alerts").textContent = summary.active_alerts ?? 0;
  const attEl = document.getElementById("kpi-attention-required");
  if (attEl) attEl.textContent = summary.attention_required_count ?? 0;
  const staleEl = document.getElementById("kpi-overdue-updates");
  if (staleEl) staleEl.textContent = summary.overdue_updates_count ?? 0;

  document.getElementById("kpi-avg-stress").textContent =
    assessed > 0 ? `${Number(summary.average_stress).toFixed(1)}/10` : "—";
  document.getElementById("kpi-avg-sleep").textContent =
    assessed > 0 ? `${Number(summary.average_sleep).toFixed(1)}h` : "—";
}

function renderLiveActivityFeed(events) {
  const container = document.getElementById("live-activity-feed");
  if (!container) return;

  if (!events || events.length === 0) {
    container.innerHTML = `<p class="text-xs text-on-surface-variant italic">Monitoring live events. New student registrations and check-ins will appear here automatically.</p>`;
    return;
  }

  container.innerHTML = events
    .slice(0, 5)
    .map(
      (ev) => `
      <div class="p-2.5 rounded-lg bg-surface-container flex items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-2 h-2 rounded-full bg-primary shrink-0"></span>
          <span class="text-on-surface truncate">${escapeHtml(ev.summary)}</span>
        </div>
        <span class="text-[11px] text-on-surface-variant shrink-0">${escapeHtml(formatDateTime(ev.timestamp))}</span>
      </div>`
    )
    .join("");
}

export async function refreshAlerts(status = "ALL") {
  const container = document.getElementById("alerts-table-body");
  if (!container) return;

  container.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-on-surface-variant text-xs">Loading alert queue...</td></tr>`;

  try {
    const alerts = await API.getAlerts(status);
    if (status === "ALL") {
      kpiAllAlertsCache = Array.isArray(alerts) ? alerts : [];
    }
    if (!alerts || alerts.length === 0) {
      container.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-on-surface-variant text-xs italic">No alerts found under "${escapeHtml(status)}".</td></tr>`;
      return;
    }

    container.innerHTML = alerts
      .map((a) => {
        let badgeClass = "mp-badge-low";
        if (a.status === "NEW") badgeClass = "mp-badge-high";
        else if (a.status === "IN_REVIEW") badgeClass = "mp-badge-moderate";
        else if (a.status === "CONTACTED") badgeClass = "mp-badge-info";

        return `
          <tr>
            <td>
              <div class="font-semibold text-on-surface text-xs">${escapeHtml(a.student_name)}</div>
              <div class="text-[11px] text-on-surface-variant">${escapeHtml(a.student_id_number)}</div>
            </td>
            <td><span class="font-bold text-error text-xs">${Number(a.risk_score).toFixed(0)}%</span></td>
            <td><span class="mp-badge ${badgeClass}">${escapeHtml(a.status.replace("_", " "))}</span></td>
            <td class="text-xs text-on-surface-variant max-w-[220px] truncate" title="${escapeHtml(a.alert_reason || "")}">${escapeHtml(a.alert_reason || "High burnout indicators")}</td>
            <td class="text-xs text-on-surface-variant whitespace-nowrap">${escapeHtml(formatDateTime(a.created_at))}</td>
            <td class="text-right">
              <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-manage-alert" data-alert-id="${a.id}">
                Triage (${a.notes_count})
              </button>
            </td>
          </tr>`;
      })
      .join("");

    container.querySelectorAll(".btn-manage-alert").forEach((btn) => {
      btn.addEventListener("click", () => {
        const alertId = parseInt(btn.dataset.alertId, 10);
        const alertObj = alerts.find((x) => x.id === alertId);
        openManageAlertModal(alertObj, loadCounselorSurveillance);
      });
    });
  } catch (err) {
    container.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-error text-xs">Failed to load alerts: ${escapeHtml(err.message)}</td></tr>`;
  }
}

export async function refreshStudentsRoster() {
  const container = document.getElementById("roster-table-body");
  if (!container) return;

  const riskFilter = document.getElementById("risk-filter-select")?.value || "ALL";
  const statusFilter = document.getElementById("status-filter-select")?.value || "ALL";
  const department = document.getElementById("filter-department")?.value || "ALL";
  const semester = document.getElementById("filter-semester")?.value || "";
  const usn = document.getElementById("filter-usn")?.value.trim() || "";
  const name = document.getElementById("filter-name")?.value.trim() || "";
  const dateFrom = document.getElementById("filter-date-from")?.value || "";
  const dateTo = document.getElementById("filter-date-to")?.value || "";
  const staleDays = parseInt(document.getElementById("stale-days-select")?.value || "7", 10);
  const search = document.getElementById("student-search")?.value.trim() || "";

  try {
    let roster = await API.getStudentsRoster({
      riskFilter,
      statusFilter,
      department,
      semester: semester ? parseInt(semester, 10) : null,
      usn,
      name,
      dateFrom,
      dateTo,
      attentionOnly: quickFilterMode === "ATTENTION",
      staleOnly: quickFilterMode === "STALE",
      staleDays,
      search,
    });

    if (quickFilterMode === "WORSENING") {
      roster = (roster || []).filter((s) => s.risk_trend === "Worsening");
    }

    latestRosterCache = roster || [];
    const countEl = document.getElementById("roster-result-count");
    if (countEl) {
      countEl.textContent = `${latestRosterCache.length} student${latestRosterCache.length === 1 ? "" : "s"} shown`;
    }
    updateAttentionHighlightCards(roster || []);

    if (!roster || roster.length === 0) {
      container.innerHTML = `<tr><td colspan="9" class="text-center py-6 text-on-surface-variant text-xs italic">No matching student records found.</td></tr>`;
      return;
    }

    container.innerHTML = roster
      .map((s) => {
        let riskBadge = `<span class="mp-badge mp-badge-neutral">Unassessed</span>`;
        if (s.latest_risk_level === "High") {
          riskBadge = `<span class="mp-badge mp-badge-high">High</span>`;
        } else if (s.latest_risk_level === "Moderate") {
          riskBadge = `<span class="mp-badge mp-badge-moderate">Moderate</span>`;
        } else if (s.latest_risk_level === "Low") {
          riskBadge = `<span class="mp-badge mp-badge-low">Low</span>`;
        }

        let trendTag = `<span class="text-[11px] text-on-surface-variant">${escapeHtml(s.risk_trend || "—")}</span>`;
        if (typeof s.risk_delta === "number") {
          if (s.risk_delta >= 5) {
            trendTag = `<span class="text-[11px] font-bold text-error">↑ +${s.risk_delta.toFixed(1)}%</span>`;
          } else if (s.risk_delta <= -5) {
            trendTag = `<span class="text-[11px] font-bold text-primary">↓ ${s.risk_delta.toFixed(1)}%</span>`;
          } else {
            trendTag = `<span class="text-[11px] text-on-surface-variant">→ ${s.risk_delta >= 0 ? "+" : ""}${s.risk_delta.toFixed(1)}%</span>`;
          }
        }

        const scoreDisplay =
          s.latest_risk_score_value !== null && s.latest_risk_score_value !== undefined
            ? `<span class="font-bold text-xs text-on-surface">${Number(s.latest_risk_score_value).toFixed(1)}%</span>`
            : `<span class="text-xs text-on-surface-variant">—</span>`;

        const staleBadge = s.needs_recent_update
          ? `<span class="mp-badge mp-badge-moderate mt-1">${s.days_since_update === null ? "Never assessed" : `Overdue ${s.days_since_update}d`}</span>`
          : `<span class="text-[10px] text-primary font-semibold">Recent</span>`;

        const statuses = ["Pending", "Contacted", "Monitoring", "Resolved"];
        const statusOpts = statuses
          .map(
            (st) =>
              `<option value="${st}" ${s.counselor_status === st ? "selected" : ""}>${st}</option>`
          )
          .join("");

        return `
          <tr class="${s.requires_attention ? "bg-rose-50/40" : ""}" data-student-id="${s.id}">
            <td class="font-mono text-xs font-bold text-primary whitespace-nowrap">${escapeHtml(s.usn || s.student_id_number)}</td>
            <td>
              <div class="flex items-center gap-1.5">
                <span class="font-semibold text-on-surface text-xs">${escapeHtml(s.name)}</span>
                ${s.requires_attention ? '<span class="w-2 h-2 rounded-full bg-error shrink-0" title="Requires Counselor Attention"></span>' : ""}
              </div>
              <div class="text-[11px] text-on-surface-variant">${escapeHtml(s.email)}</div>
            </td>
            <td>
              <div class="text-xs text-on-surface font-medium">${escapeHtml(s.department)}</div>
              <div class="text-[11px] text-on-surface-variant">Yr ${s.year_of_study} • Sem ${s.semester || "—"}</div>
            </td>
            <td class="text-xs whitespace-nowrap">
              <div class="text-on-surface">${escapeHtml(s.phone || "—")}</div>
              <div class="text-[11px] text-on-surface-variant">P: ${escapeHtml(s.parent_contact || "—")}</div>
            </td>
            <td>
              <div class="flex flex-col items-start gap-1">
                ${riskBadge}
                ${trendTag}
              </div>
            </td>
            <td>${scoreDisplay}</td>
            <td class="text-xs whitespace-nowrap">
              <div class="text-on-surface font-medium">${escapeHtml(s.last_assessment_at ? formatDateTime(s.last_assessment_at) : "No check-in")}</div>
              <div class="text-[11px] text-on-surface-variant">Active: ${escapeHtml(s.last_activity_at ? formatDateTime(s.last_activity_at) : "—")}</div>
              ${staleBadge}
            </td>
            <td>
              <select class="mp-select text-xs py-1 px-2 min-w-[118px] roster-status-select" data-student-id="${s.id}" aria-label="Counselor status for ${escapeHtml(s.name)}">
                ${statusOpts}
              </select>
            </td>
            <td class="text-right whitespace-nowrap">
              <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-open-student-profile" data-student-id="${s.id}">
                Profile
              </button>
            </td>
          </tr>`;
      })
      .join("");

    container.querySelectorAll(".btn-open-student-profile").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.studentId, 10);
        openStudentDrillDown(sid, loadCounselorSurveillance);
      });
    });

    container.querySelectorAll(".roster-status-select").forEach((sel) => {
      sel.addEventListener("click", (e) => e.stopPropagation());
      sel.addEventListener("change", async () => {
        const sid = parseInt(sel.dataset.studentId, 10);
        sel.disabled = true;
        try {
          await API.updateStudentCounselorStatus(sid, {
            counselor_status: sel.value,
          });
          showToast(`Counselor status updated to ${sel.value}.`);
          await loadCounselorSurveillance();
        } catch (err) {
          showToast("Failed to update status: " + err.message, "error");
        } finally {
          sel.disabled = false;
        }
      });
    });
  } catch (err) {
    console.error("Failed to load student roster:", err);
  }
}

function updateAttentionHighlightCards(roster) {
  const container = document.getElementById("attention-students-list");
  if (!container) return;

  const flagged = roster.filter((s) => s.requires_attention);
  if (flagged.length === 0) {
    container.innerHTML = `<p class="text-xs text-on-surface-variant italic">No students currently flagged for urgent counselor attention.</p>`;
    return;
  }

  container.innerHTML = flagged
    .slice(0, 6)
    .map(
      (s) => `
      <div class="p-3.5 rounded-xl bg-surface-container border border-outline-variant/40 flex flex-col justify-between gap-2">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="font-bold text-xs text-on-surface">${escapeHtml(s.name)} <span class="font-mono text-[11px] text-primary">(${escapeHtml(s.usn)})</span></div>
            <div class="text-[11px] text-on-surface-variant">${escapeHtml(s.department)} • ${escapeHtml(s.phone || "No phone")}</div>
          </div>
          <span class="mp-badge ${
            s.latest_risk_level === "High"
              ? "mp-badge-high"
              : s.latest_risk_level === "Moderate"
              ? "mp-badge-moderate"
              : "mp-badge-neutral"
          }">${escapeHtml(s.latest_risk_level)}</span>
        </div>
        <div class="flex flex-wrap gap-1">
          ${(s.attention_reasons || [])
            .map((r) => `<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-semibold">${escapeHtml(r)}</span>`)
            .join("")}
        </div>
        <div class="flex items-center justify-between pt-1">
          <span class="text-[11px] font-semibold text-on-surface-variant">Status: ${escapeHtml(s.counselor_status)}</span>
          <button type="button" class="text-xs font-semibold text-primary hover:underline btn-attention-profile" data-student-id="${s.id}">Open Profile &rarr;</button>
        </div>
      </div>`
    )
    .join("");

  container.querySelectorAll(".btn-attention-profile").forEach((btn) => {
    btn.addEventListener("click", () => {
      openStudentDrillDown(parseInt(btn.dataset.studentId, 10), loadCounselorSurveillance);
    });
  });
}

export function initCounselorListeners() {
  const debouncedRefresh = debounce(refreshStudentsRoster, 250);
  document.getElementById("student-search")?.addEventListener("input", debouncedRefresh);
  document.getElementById("filter-usn")?.addEventListener("input", debouncedRefresh);
  document.getElementById("filter-name")?.addEventListener("input", debouncedRefresh);
  document.getElementById("filter-department")?.addEventListener("change", refreshStudentsRoster);
  document.getElementById("filter-semester")?.addEventListener("change", refreshStudentsRoster);
  document.getElementById("filter-date-from")?.addEventListener("change", refreshStudentsRoster);
  document.getElementById("filter-date-to")?.addEventListener("change", refreshStudentsRoster);
  document.getElementById("risk-filter-select")?.addEventListener("change", refreshStudentsRoster);
  document.getElementById("status-filter-select")?.addEventListener("change", refreshStudentsRoster);
  document.getElementById("stale-days-select")?.addEventListener("change", (e) => {
    const settingsSel = document.getElementById("settings-stale-days");
    if (settingsSel) settingsSel.value = e.target.value;
    loadCounselorSurveillance();
  });

  document.getElementById("btn-reset-filters")?.addEventListener("click", () => {
    ["student-search", "filter-usn", "filter-name", "filter-date-from", "filter-date-to"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal("filter-department", "ALL");
    setVal("filter-semester", "");
    setVal("risk-filter-select", "ALL");
    setVal("status-filter-select", "ALL");
    quickFilterMode = "ALL";
    document.querySelectorAll(".monitoring-quick-filter").forEach((b) => {
      const active = b.dataset.mode === "ALL";
      b.classList.toggle("bg-primary", active);
      b.classList.toggle("text-white", active);
      b.classList.toggle("bg-surface-container-high", !active);
      b.classList.toggle("text-on-surface-variant", !active);
    });
    refreshStudentsRoster();
  });

  document.getElementById("btn-counselor-sync-now")?.addEventListener("click", async () => {
    await loadCounselorSurveillance();
    showToast("Live student dashboard refreshed.");
  });

  document.querySelectorAll(".monitoring-quick-filter").forEach((btn) => {
    btn.addEventListener("click", () => {
      quickFilterMode = btn.dataset.mode || "ALL";
      document.querySelectorAll(".monitoring-quick-filter").forEach((b) => {
        b.classList.remove("bg-primary", "text-white");
        b.classList.add("bg-surface-container-high", "text-on-surface-variant");
      });
      btn.classList.add("bg-primary", "text-white");
      btn.classList.remove("bg-surface-container-high", "text-on-surface-variant");
      refreshStudentsRoster();
    });
  });

  const alertTabs = document.querySelectorAll(".alert-tab-btn");
  alertTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      alertTabs.forEach((b) => {
        b.classList.remove("bg-primary", "text-white", "active");
        b.classList.add("bg-surface-container-high", "text-on-surface-variant");
      });
      btn.classList.add("bg-primary", "text-white", "active");
      btn.classList.remove("bg-surface-container-high", "text-on-surface-variant");
      refreshAlerts(btn.dataset.status || "ALL");
    });
  });

  document.getElementById("btn-print-report")?.addEventListener("click", () => window.print());
  document.getElementById("btn-export-cohort-csv")?.addEventListener("click", exportCohortCSV);

  document.querySelectorAll(".kpi-interactive-card").forEach((card) => {
    card.addEventListener("click", () => {
      const key = card.dataset.kpi;
      if (!key) return;
      if (activeKpiDetailKey === key) {
        closeKpiDetailPanel();
      } else {
        openKpiDetailPanel(key);
      }
    });
  });

  document.getElementById("btn-close-kpi-detail")?.addEventListener("click", closeKpiDetailPanel);

  document.getElementById("btn-refresh-admin-counselors")?.addEventListener("click", () => loadAdminCounselorMonitoring());
  document.getElementById("btn-close-admin-counselor-drawer")?.addEventListener("click", closeAdminCounselorDrawer);
  document.getElementById("btn-admin-go-allocation")?.addEventListener("click", () => {
    document.querySelector('.counselor-subnav-btn[data-section="allocation"]')?.click();
  });
  document.querySelectorAll(".admin-mon-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      adminCounselorFilter = btn.dataset.filter || "ALL";
      document.querySelectorAll(".admin-mon-filter-btn").forEach((b) => {
        const active = b.dataset.filter === adminCounselorFilter;
        b.classList.toggle("bg-primary", active);
        b.classList.toggle("text-white", active);
        b.classList.toggle("bg-surface-container-high", !active);
        b.classList.toggle("text-on-surface-variant", !active);
      });
      renderAdminCounselorCards();
    });
  });
}

function getRiskBadgeClass(level) {
  if (level === "High") return "mp-badge-high";
  if (level === "Moderate") return "mp-badge-moderate";
  if (level === "Low") return "mp-badge-low";
  return "mp-badge-neutral";
}

function setActiveKpiCardButton(key) {
  document.querySelectorAll(".kpi-interactive-card").forEach((card) => {
    const isActive = Boolean(key && card.dataset.kpi === key);
    card.classList.toggle("is-active", isActive);
    card.setAttribute("aria-expanded", isActive ? "true" : "false");
  });
}

function closeKpiDetailPanel() {
  activeKpiDetailKey = null;
  setActiveKpiCardButton(null);
  document.getElementById("counselor-kpi-detail-panel")?.classList.add("hidden");
}

function openKpiDetailPanel(key) {
  activeKpiDetailKey = key;
  setActiveKpiCardButton(key);
  renderKpiDetailPanel(key);
  const panel = document.getElementById("counselor-kpi-detail-panel");
  if (panel) {
    panel.classList.remove("hidden");
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function renderKpiStudentCards(students, emptyMessage, extraBuilder = null) {
  if (!students || students.length === 0) {
    return `<p class="text-xs text-on-surface-variant italic py-2">${escapeHtml(emptyMessage)}</p>`;
  }

  return `
    <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
      ${students
        .map((s) => {
          const scoreTxt =
            s.latest_risk_score_value !== null && s.latest_risk_score_value !== undefined
              ? `${Number(s.latest_risk_score_value).toFixed(0)}%`
              : "—";
          const extraHtml = extraBuilder ? extraBuilder(s) : "";
          return `
            <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/40 flex flex-col justify-between gap-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="font-bold text-xs text-on-surface truncate">${escapeHtml(s.name)}</div>
                  <div class="text-[11px] text-on-surface-variant truncate">${escapeHtml(s.usn || s.student_id_number)} • ${escapeHtml(s.department || "General")} (Sem ${escapeHtml(String(s.semester || "—"))})</div>
                </div>
                <span class="mp-badge ${getRiskBadgeClass(s.latest_risk_level)} shrink-0">${escapeHtml(s.latest_risk_level || "Unassessed")} ${scoreTxt !== "—" ? `(${scoreTxt})` : ""}</span>
              </div>
              ${extraHtml}
              <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-outline-variant/30 text-[11px]">
                <span class="text-on-surface-variant">Status: <strong class="text-on-surface">${escapeHtml(s.counselor_status || "Pending")}</strong></span>
                <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-kpi-open-profile" data-student-id="${s.id}">View Profile</button>
              </div>
            </div>`;
        })
        .join("")}
    </div>`;
}

function renderKpiDetailPanel(key) {
  const panel = document.getElementById("counselor-kpi-detail-panel");
  const iconEl = document.getElementById("counselor-kpi-detail-icon");
  const titleEl = document.getElementById("counselor-kpi-detail-title");
  const badgeEl = document.getElementById("counselor-kpi-detail-badge");
  const subEl = document.getElementById("counselor-kpi-detail-subtitle");
  const bodyEl = document.getElementById("counselor-kpi-detail-body");
  if (!panel || !titleEl || !badgeEl || !subEl || !bodyEl) return;

  const summary = kpiSummaryCache || {};
  const roster = kpiFullRosterCache.length > 0 ? kpiFullRosterCache : latestRosterCache;
  const alerts = kpiAllAlertsCache || [];
  const openAlerts = alerts.filter((a) => !["RESOLVED", "Resolved"].includes(a.status));

  const setHeader = (icon, title, badgeText, badgeClass, subtitle) => {
    if (iconEl) iconEl.textContent = icon;
    titleEl.textContent = title;
    badgeEl.className = `mp-badge ${badgeClass}`;
    badgeEl.textContent = badgeText;
    subEl.textContent = subtitle;
  };

  if (key === "registered") {
    const assessedCount = summary.assessed_students ?? roster.filter((s) => s.latest_risk_level !== "Unassessed").length;
    setHeader(
      "groups",
      "Registered Students Overview",
      `${roster.length} Students`,
      "mp-badge-info",
      `${assessedCount} assessed • ${summary.low_risk_count ?? 0} Low Risk • ${summary.moderate_risk_count ?? 0} Moderate • ${summary.high_risk_count ?? 0} High Risk`
    );
    const deptCounts = roster.reduce((acc, s) => {
      const dept = s.department || "General";
      acc[dept] = (acc[dept] || 0) + 1;
      return acc;
    }, {});
    const deptChips = Object.entries(deptCounts)
      .map(([d, n]) => `<span class="mp-badge mp-badge-neutral">${escapeHtml(d)}: ${n}</span>`)
      .join("");
    bodyEl.innerHTML = `
      ${deptChips ? `<div class="flex flex-wrap gap-1.5">${deptChips}</div>` : ""}
      ${renderKpiStudentCards(roster, "No students are currently registered.", (s) => `
        <div class="text-[11px] text-on-surface-variant flex flex-wrap gap-x-3 gap-y-1">
          <span>Email: <strong class="text-on-surface">${escapeHtml(s.email || "—")}</strong></span>
          <span>Phone: <strong class="text-on-surface">${escapeHtml(s.phone || "—")}</strong></span>
        </div>
      `)}`;
  } else if (key === "attention") {
    const flagged = roster.filter((s) => s.requires_attention);
    setHeader(
      "notification_important",
      "Students Needing Attention",
      `${flagged.length} Flagged`,
      flagged.length > 0 ? "mp-badge-high" : "mp-badge-low",
      "Students flagged for high risk, escalating burnout scores, overdue check-ins, or open alerts."
    );
    bodyEl.innerHTML = renderKpiStudentCards(flagged, "No students are currently flagged as needing attention.", (s) => `
      <div class="flex flex-wrap gap-1">
        ${(s.attention_reasons || []).map((r) => `<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-semibold">${escapeHtml(r)}</span>`).join("")}
      </div>
    `);
  } else if (key === "high_risk") {
    const highRisk = roster
      .filter((s) => s.latest_risk_level === "High")
      .sort((a, b) => Number(b.latest_risk_score_value ?? 0) - Number(a.latest_risk_score_value ?? 0));
    setHeader(
      "warning",
      "High Risk Students (Latest Tier)",
      `${highRisk.length} High Risk`,
      highRisk.length > 0 ? "mp-badge-high" : "mp-badge-low",
      "Students whose most recent 10-Factor AI burnout screening fell in the High Risk tier."
    );
    bodyEl.innerHTML = renderKpiStudentCards(highRisk, "No students are currently in the High Risk tier.", (s) => `
      <div class="text-[11px] text-on-surface-variant flex flex-wrap gap-3">
        <span>Stress: <strong class="text-on-surface">${s.stress_level !== null && s.stress_level !== undefined ? `${s.stress_level}/10` : "—"}</strong></span>
        <span>Sleep: <strong class="text-on-surface">${s.sleep_hours !== null && s.sleep_hours !== undefined ? `${s.sleep_hours}h` : "—"}</strong></span>
        <span>Trend: <strong class="text-on-surface">${escapeHtml(s.risk_trend || "—")}</strong></span>
      </div>
    `);
  } else if (key === "stale") {
    const stale = roster.filter((s) => s.needs_recent_update || s.is_stale);
    setHeader(
      "schedule",
      "No Recent Update (Overdue / Unassessed)",
      `${stale.length} Students`,
      stale.length > 0 ? "mp-badge-moderate" : "mp-badge-low",
      "Students who have not completed a check-in within the configured overdue window or have never been assessed."
    );
    bodyEl.innerHTML = renderKpiStudentCards(stale, "All registered students have submitted a recent check-in.", (s) => `
      <div class="text-[11px] text-on-surface-variant flex flex-wrap justify-between gap-2">
        <span>Last check-in: <strong class="text-on-surface">${escapeHtml(s.last_assessment_at ? formatDateTime(s.last_assessment_at) : "Never")}</strong></span>
        <span class="mp-badge mp-badge-moderate">${s.days_since_update === null || s.days_since_update === undefined ? "Unassessed" : `Overdue ${s.days_since_update}d`}</span>
      </div>
    `);
  } else if (key === "alerts") {
    setHeader(
      "crisis_alert",
      "Open Risk Alerts Queue",
      `${openAlerts.length} Open`,
      openAlerts.length > 0 ? "mp-badge-high" : "mp-badge-low",
      "Active and under-review alerts requiring counselor triage or follow-up documentation."
    );
    if (openAlerts.length === 0) {
      bodyEl.innerHTML = `<p class="text-xs text-on-surface-variant italic py-2">No open alerts right now.</p>`;
    } else {
      bodyEl.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          ${openAlerts
            .map(
              (a) => `
              <div class="p-3 rounded-xl bg-surface-container border border-outline-variant/40 flex flex-col justify-between gap-2">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="font-bold text-xs text-on-surface truncate">${escapeHtml(a.student_name)} <span class="font-mono text-primary">(${escapeHtml(a.student_id_number)})</span></div>
                    <div class="text-[11px] text-on-surface-variant">${escapeHtml(a.department || "General")} • ${escapeHtml(formatDateTime(a.created_at))}</div>
                  </div>
                  <span class="mp-badge ${a.status === "NEW" ? "mp-badge-high" : "mp-badge-moderate"} shrink-0">${escapeHtml(String(a.status || "").replace("_", " "))} (${Number(a.risk_score).toFixed(0)}%)</span>
                </div>
                <p class="text-xs text-on-surface-variant">${escapeHtml(a.alert_reason || "High burnout indicators")}</p>
                <div class="flex items-center justify-between pt-1 border-t border-outline-variant/30 text-[11px]">
                  <span class="text-on-surface-variant">${a.notes_count || 0} triage note(s)</span>
                  <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-kpi-triage-alert" data-alert-id="${a.id}">Triage Alert</button>
                </div>
              </div>`
            )
            .join("")}
        </div>`;
    }
  } else if (key === "stress") {
    const withStress = roster
      .filter((s) => s.stress_level !== null && s.stress_level !== undefined)
      .sort((a, b) => Number(b.stress_level) - Number(a.stress_level));
    const avgVal = summary.assessed_students > 0 ? `${Number(summary.average_stress).toFixed(1)}/10` : "—";
    const highStress = withStress.filter((s) => Number(s.stress_level) >= 7).length;
    const modStress = withStress.filter((s) => Number(s.stress_level) >= 4 && Number(s.stress_level) < 7).length;
    const lowStress = withStress.filter((s) => Number(s.stress_level) < 4).length;
    setHeader(
      "psychology_alt",
      "Average Self-Reported Stress Breakdown",
      `Avg ${avgVal}`,
      highStress > 0 ? "mp-badge-moderate" : "mp-badge-info",
      `Across ${withStress.length} assessed student(s): ${highStress} High (7–10) • ${modStress} Moderate (4–6) • ${lowStress} Low (1–3)`
    );
    bodyEl.innerHTML = renderKpiStudentCards(withStress, "No stress check-in submissions recorded yet.", (s) => {
      const val = Number(s.stress_level);
      const pct = Math.min(100, Math.max(0, (val / 10) * 100));
      const barColor = val >= 7 ? "bg-error" : val >= 4 ? "bg-tertiary" : "bg-primary";
      return `
        <div class="space-y-1">
          <div class="flex items-center justify-between text-[11px]">
            <span class="text-on-surface-variant">Latest Stress</span>
            <strong class="text-on-surface">${val}/10</strong>
          </div>
          <div class="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden">
            <div class="h-full ${barColor}" style="width: ${pct}%"></div>
          </div>
        </div>`;
    });
  } else if (key === "sleep") {
    const withSleep = roster
      .filter((s) => s.sleep_hours !== null && s.sleep_hours !== undefined)
      .sort((a, b) => Number(a.sleep_hours) - Number(b.sleep_hours));
    const avgVal = summary.assessed_students > 0 ? `${Number(summary.average_sleep).toFixed(1)}h` : "—";
    const deprived = withSleep.filter((s) => Number(s.sleep_hours) < 6).length;
    const borderline = withSleep.filter((s) => Number(s.sleep_hours) >= 6 && Number(s.sleep_hours) < 7).length;
    const healthy = withSleep.filter((s) => Number(s.sleep_hours) >= 7).length;
    setHeader(
      "bedtime",
      "Average Nightly Sleep Breakdown",
      `Avg ${avgVal}`,
      deprived > 0 ? "mp-badge-moderate" : "mp-badge-low",
      `Across ${withSleep.length} assessed student(s): ${deprived} Insufficient (<6h) • ${borderline} Fair (6–7h) • ${healthy} Healthy (≥7h)`
    );
    bodyEl.innerHTML = renderKpiStudentCards(withSleep, "No sleep duration check-ins recorded yet.", (s) => {
      const hrs = Number(s.sleep_hours);
      const pct = Math.min(100, Math.max(0, (hrs / 10) * 100));
      const barColor = hrs < 6 ? "bg-error" : hrs < 7 ? "bg-tertiary" : "bg-primary";
      return `
        <div class="space-y-1">
          <div class="flex items-center justify-between text-[11px]">
            <span class="text-on-surface-variant">Latest Sleep</span>
            <strong class="text-on-surface">${hrs.toFixed(1)} hrs / night</strong>
          </div>
          <div class="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden">
            <div class="h-full ${barColor}" style="width: ${pct}%"></div>
          </div>
        </div>`;
    });
  }

  bodyEl.querySelectorAll(".btn-kpi-open-profile").forEach((btn) => {
    btn.addEventListener("click", () => {
      openStudentDrillDown(parseInt(btn.dataset.studentId, 10), loadCounselorSurveillance);
    });
  });

  bodyEl.querySelectorAll(".btn-kpi-triage-alert").forEach((btn) => {
    btn.addEventListener("click", () => {
      const alertId = parseInt(btn.dataset.alertId, 10);
      const alertObj = alerts.find((a) => a.id === alertId);
      if (alertObj) openManageAlertModal(alertObj, loadCounselorSurveillance);
    });
  });
}

// =========================================================================
// ADMIN COUNSELOR MONITORING & COMPLIANCE OVERSIGHT
// =========================================================================

let adminCounselorMonitorCache = null;
let selectedAdminCounselorId = null;
let adminCounselorFilter = "ALL"; // ALL | OK | GAP

export async function loadAdminCounselorMonitoring() {
  if (state.authenticatedUser?.role !== "admin") return;
  const cardsEl = document.getElementById("admin-counselor-cards-list");
  if (!cardsEl) return;

  try {
    const staleDays = parseInt(document.getElementById("stale-days-select")?.value || "7", 10);
    const data = await API.getAdminCounselorMonitoring(staleDays);
    adminCounselorMonitorCache = data;

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val ?? 0);
    };
    setTxt("admin-mon-total-counselors", data.total_counselors);
    setTxt("admin-mon-assigned-students", data.total_assigned_students);
    setTxt("admin-mon-compliant-counselors", data.compliant_counselors);
    setTxt("admin-mon-gap-counselors", data.counselors_with_gaps);
    setTxt("admin-mon-unassigned-note", `${data.total_unassigned_students || 0} unassigned`);
    setTxt("admin-mon-gap-students-note", `${data.total_monitoring_gaps || 0} student gap(s)`);

    const banner = document.getElementById("admin-mon-unassigned-banner");
    const bannerTxt = document.getElementById("admin-mon-unassigned-text");
    if (banner && bannerTxt) {
      if ((data.total_unassigned_students || 0) > 0) {
        banner.classList.remove("hidden");
        bannerTxt.textContent = `${data.total_unassigned_students} student(s) are currently unassigned and not monitored by any counselor.`;
      } else {
        banner.classList.add("hidden");
      }
    }

    renderAdminCounselorCards();
    if (selectedAdminCounselorId !== null) {
      renderAdminCounselorDrawer(selectedAdminCounselorId);
    }
  } catch (err) {
    cardsEl.innerHTML = `<p class="text-xs text-error col-span-full">${escapeHtml(err.message)}</p>`;
  }
}

function renderAdminCounselorCards() {
  const cardsEl = document.getElementById("admin-counselor-cards-list");
  if (!cardsEl || !adminCounselorMonitorCache) return;

  let list = adminCounselorMonitorCache.counselors || [];
  if (adminCounselorFilter === "OK") {
    list = list.filter((c) => c.monitoring_verdict !== "Monitoring Gaps");
  } else if (adminCounselorFilter === "GAP") {
    list = list.filter((c) => c.monitoring_verdict === "Monitoring Gaps");
  }

  if (list.length === 0) {
    cardsEl.innerHTML = `<div class="col-span-full p-4 rounded-xl bg-surface-container text-xs text-on-surface-variant italic text-center">No counselors match this filter yet.</div>`;
    return;
  }

  cardsEl.innerHTML = list
    .map((c) => {
      const hasGaps = c.monitoring_verdict === "Monitoring Gaps";
      const isSelected = selectedAdminCounselorId === c.counselor_id;
      const verdictBadge =
        c.assigned_students_count === 0
          ? `<span class="mp-badge mp-badge-neutral">No Students Assigned</span>`
          : hasGaps
          ? `<span class="mp-badge mp-badge-high">${c.gap_students_count} Gap(s)</span>`
          : `<span class="mp-badge mp-badge-low">Monitoring Properly</span>`;

      const barColor = hasGaps ? "bg-error" : "bg-primary";
      return `
        <button type="button" class="text-left p-4 rounded-xl border transition space-y-2.5 cursor-pointer ${
          isSelected
            ? "border-primary bg-primary-fixed/25 shadow-sm ring-2 ring-primary/20"
            : "border-outline-variant/40 bg-surface-container hover:border-primary/50"
        } btn-inspect-counselor-card" data-cid="${c.counselor_id}">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="font-display text-sm font-bold text-on-surface truncate">${escapeHtml(c.name)}</div>
              <div class="text-[11px] text-on-surface-variant truncate">${escapeHtml(c.email)}</div>
            </div>
            ${verdictBadge}
          </div>

          <div class="grid grid-cols-3 gap-1.5 sm:gap-2 text-center bg-surface-container-lowest/70 p-1.5 sm:p-2 rounded-lg border border-outline-variant/30">
            <div>
              <div class="font-display text-sm sm:text-base font-extrabold text-primary">${c.assigned_students_count}</div>
              <div class="text-[10px] text-on-surface-variant leading-tight">Students</div>
            </div>
            <div>
              <div class="font-display text-sm sm:text-base font-extrabold text-on-surface">${c.properly_monitored_count}/${c.assigned_students_count}</div>
              <div class="text-[10px] text-on-surface-variant leading-tight">Monitored</div>
            </div>
            <div>
              <div class="font-display text-sm sm:text-base font-extrabold text-on-surface">${c.total_outreach_actions}</div>
              <div class="text-[10px] text-on-surface-variant leading-tight">Outreach</div>
            </div>
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-on-surface-variant">Monitoring Compliance</span>
              <strong class="${hasGaps ? "text-error" : "text-primary"}">${Number(c.compliance_rate).toFixed(0)}%</strong>
            </div>
            <div class="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden">
              <div class="h-full ${barColor}" style="width: ${Math.min(100, Math.max(0, Number(c.compliance_rate)))}%"></div>
            </div>
          </div>

          <div class="flex items-center justify-between text-[11px] text-on-surface-variant pt-0.5">
            <span>High Risk: <strong class="text-on-surface">${c.high_risk_count}</strong> • Alerts: <strong class="text-on-surface">${c.open_alerts_count}</strong></span>
            <span class="text-primary font-semibold">${isSelected ? "Showing Details ↑" : "Inspect Students ↓"}</span>
          </div>
        </button>`;
    })
    .join("");

  cardsEl.querySelectorAll(".btn-inspect-counselor-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = parseInt(btn.dataset.cid, 10);
      if (selectedAdminCounselorId === cid) {
        closeAdminCounselorDrawer();
      } else {
        selectedAdminCounselorId = cid;
        renderAdminCounselorCards();
        renderAdminCounselorDrawer(cid);
      }
    });
  });
}

function closeAdminCounselorDrawer() {
  selectedAdminCounselorId = null;
  document.getElementById("admin-counselor-detail-drawer")?.classList.add("hidden");
  renderAdminCounselorCards();
}

function renderAdminCounselorDrawer(counselorId) {
  const drawer = document.getElementById("admin-counselor-detail-drawer");
  const titleEl = document.getElementById("admin-counselor-drawer-title");
  const subEl = document.getElementById("admin-counselor-drawer-sub");
  const bodyEl = document.getElementById("admin-counselor-drawer-students");
  if (!drawer || !titleEl || !subEl || !bodyEl || !adminCounselorMonitorCache) return;

  const counselor = (adminCounselorMonitorCache.counselors || []).find(
    (c) => c.counselor_id === counselorId
  );
  if (!counselor) {
    closeAdminCounselorDrawer();
    return;
  }

  drawer.classList.remove("hidden");
  titleEl.textContent = `${counselor.name} — Assigned Student Monitoring (${counselor.assigned_students_count})`;
  subEl.textContent = `${counselor.properly_monitored_count} properly monitored • ${counselor.gap_students_count} needing follow-up • Last sign-in: ${
    counselor.last_login_at ? formatDateTime(counselor.last_login_at) : "Never signed in"
  }`;

  const students = counselor.students || [];
  if (students.length === 0) {
    bodyEl.innerHTML = `<p class="text-xs text-on-surface-variant italic">No students are currently assigned to this counselor.</p>`;
    return;
  }

  bodyEl.innerHTML = students
    .map((s) => {
      const scoreTxt =
        s.latest_risk_score !== null && s.latest_risk_score !== undefined
          ? ` (${Number(s.latest_risk_score).toFixed(0)}%)`
          : "";
      const monBadge = s.is_properly_monitored
        ? `<span class="mp-badge mp-badge-low">Properly Monitored</span>`
        : `<span class="mp-badge mp-badge-high">Monitoring Gap</span>`;
      return `
        <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-bold text-xs text-on-surface">${escapeHtml(s.name)}</span>
              <span class="font-mono text-[11px] text-primary">(${escapeHtml(s.usn)})</span>
              <span class="mp-badge ${getRiskBadgeClass(s.latest_risk_level)}">${escapeHtml(s.latest_risk_level)}${scoreTxt}</span>
              ${monBadge}
            </div>
            <div class="text-[11px] text-on-surface-variant">
              ${escapeHtml(s.department)} • Sem ${escapeHtml(String(s.semester || "—"))} • Status: <strong class="text-on-surface">${escapeHtml(s.counselor_status)}</strong> • Outreach logs: <strong class="text-on-surface">${s.outreach_count}</strong>
              ${s.last_outreach_at ? ` • Last outreach: ${escapeHtml(formatDateTime(s.last_outreach_at))}` : ""}
            </div>
            <div class="text-[11px] ${s.is_properly_monitored ? "text-primary" : "text-error font-semibold"}">
              ${escapeHtml(s.monitoring_note)}
            </div>
          </div>
          <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm shrink-0 btn-admin-view-student" data-sid="${s.student_id}">
            View Student
          </button>
        </div>`;
    })
    .join("");

  bodyEl.querySelectorAll(".btn-admin-view-student").forEach((btn) => {
    btn.addEventListener("click", () => {
      openStudentDrillDown(parseInt(btn.dataset.sid, 10), loadCounselorSurveillance);
    });
  });

  drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function exportCohortCSV() {
  if (!latestRosterCache || latestRosterCache.length === 0) {
    showToast("No student records to export.", "warning");
    return;
  }

  const headers = [
    "USN",
    "Name",
    "Email",
    "Department",
    "Year",
    "Semester",
    "Phone",
    "Parent Contact",
    "Risk Level",
    "Latest Score (%)",
    "Risk Trend",
    "Last Assessment",
    "Last Activity",
    "Counselor Status",
  ];
  const csvEscape = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;

  const rows = latestRosterCache.map((s) =>
    [
      s.usn || s.student_id_number,
      s.name,
      s.email,
      s.department,
      s.year_of_study,
      s.semester,
      s.phone || "",
      s.parent_contact || "",
      s.latest_risk_level,
      s.latest_risk_score_value ?? "",
      s.risk_trend,
      s.last_assessment_at || "Never",
      s.last_activity_at || "",
      s.counselor_status,
    ]
      .map(csvEscape)
      .join(",")
  );

  const csvContent = [headers.join(","), ...rows].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mindpulse-live-monitoring-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast("Live monitoring CSV exported.");
}
