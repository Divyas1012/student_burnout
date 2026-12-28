/**
 * studentDashboard.js
 * Student Dashboard, Assessment History, AI Recommendations, Daily Pulse,
 * 10-Factor AI Survey & Simulator, Academic Pressure Spikes, and Profile Settings.
 */

import { API } from "./api.js";
import { renderRadarChart, renderTrendChart } from "./charts.js";
import { displayAssessmentModal, openBufferModal } from "./modals.js";
import { navigateToPage } from "./navigation.js";
import { state, updateStoredUser } from "./state.js";
import {
  escapeHtml,
  formatDateTime,
  getGreetingPrefix,
  renderActionRecommendationsHtml,
  renderSubmissionFeedbackHtml,
  showToast,
} from "./ui.js";
import { loadDashboardWellbeingSummary, loadStudentWellbeingPage } from "./wellbeingReports.js";

export async function loadStudentDashboard() {
  const profile = state.currentStudentProfile;
  const firstName = profile?.name ? profile.name.split(" ")[0] : "Student";
  const greetingEl = document.getElementById("hero-greeting-text");
  if (greetingEl) greetingEl.textContent = `${getGreetingPrefix()}, ${firstName}.`;

  const metaEl = document.getElementById("hero-student-meta");
  if (metaEl && profile) {
    const idNum = profile.student_id_number || "N/A";
    const dept = profile.department || "General";
    const yr = profile.year_of_study ? `Year ${profile.year_of_study}` : "";
    metaEl.textContent = `${idNum} • ${dept}${yr ? " • " + yr : ""}`;
  }

  const counselorEl = document.getElementById("hero-assigned-counselor");
  if (counselorEl && profile) {
    counselorEl.textContent = profile.assigned_counselor_name
      ? `Assigned Counselor: ${profile.assigned_counselor_name}`
      : "Counselor Allocation: Pending Assignment";
  }

  if (!state.currentStudentId) return;

  try {
    const [history, latestAssessment] = await Promise.all([
      API.getSurveyHistory(state.currentStudentId),
      API.getLatestAssessment(state.currentStudentId),
    ]);

    state.surveyHistory = history || [];
    state.lastAssessmentResult = latestAssessment || null;

    const emptyStateEl = document.getElementById("dashboard-empty-state");
    if (!history || history.length === 0) {
      emptyStateEl?.classList.remove("hidden");
      resetDashboardToEmptyState();
      renderTrendChart("student-trend-chart", []);
      renderRadarChart("student-radar-chart", null);
      renderRecommendationsPanel(null);
      renderAssessmentHistoryTable([]);
      loadDashboardWellbeingSummary();
      return;
    }

    emptyStateEl?.classList.add("hidden");
    const latest = history[history.length - 1];
    state.latestSurveyData = latest;

    updateTelemetryCards(latest);
    renderTrendChart("student-trend-chart", history);
    renderRadarChart("student-radar-chart", latest);
    renderRecommendationsPanel(latestAssessment);
    renderAssessmentHistoryTable(history);
    loadDashboardWellbeingSummary();
  } catch (err) {
    console.error("Error loading student telemetry:", err);
    showToast("Failed to load student telemetry: " + err.message, "error");
  }
}

function resetDashboardToEmptyState() {
  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  const setWidth = (id, pct) => {
    const el = document.getElementById(id);
    if (el) el.style.width = pct;
  };

  setTxt("metric-risk-val", "—");
  setTxt("metric-study-hours", "—");
  setTxt("metric-sleep-hours", "—");
  setTxt("metric-mood-text", "Pending Survey");
  setTxt("metric-gpa-val", "—");
  setTxt("metric-attendance-val", "—%");
  setTxt("hero-battery-score", "—% (Pending Survey)");
  setTxt("nav-status-text", "Awaiting Survey");

  const riskBadge = document.getElementById("metric-risk-badge");
  if (riskBadge) {
    riskBadge.textContent = "Pending";
    riskBadge.className = "mp-badge mp-badge-neutral";
  }
  const studyBadge = document.getElementById("metric-study-badge");
  if (studyBadge) {
    studyBadge.textContent = "No Data";
    studyBadge.className = "mp-badge mp-badge-neutral";
  }
  const sleepBadge = document.getElementById("metric-sleep-badge");
  if (sleepBadge) {
    sleepBadge.textContent = "No Data";
    sleepBadge.className = "mp-badge mp-badge-neutral";
  }
  const moodBadge = document.getElementById("metric-mood-badge");
  if (moodBadge) {
    moodBadge.textContent = "No Data";
    moodBadge.className = "mp-badge mp-badge-neutral";
  }

  setWidth("metric-risk-gauge", "0%");
  setWidth("metric-study-gauge", "0%");
  setWidth("metric-sleep-gauge", "0%");
  setWidth("metric-mood-gauge", "0%");
}

function updateTelemetryCards(latest) {
  const riskScore = typeof latest.risk_score === "number" ? latest.risk_score : 0.0;
  const riskLevel = latest.risk_level || "Low";
  const batteryPct = Math.max(5, Math.min(98, Math.round(100 - riskScore)));

  const batteryText = document.getElementById("hero-battery-score");
  if (batteryText) {
    const label =
      riskLevel === "Low"
        ? "Optimal Balance"
        : riskLevel === "Moderate"
        ? "Guarded Reserve"
        : "Depleted State";
    batteryText.textContent = `${batteryPct}% (${label})`;
  }

  const statusDot = document.getElementById("nav-status-dot");
  const statusText = document.getElementById("nav-status-text");
  if (statusText && statusDot) {
    statusText.textContent =
      riskLevel === "Low" ? "Balanced" : riskLevel === "Moderate" ? "Watchlist" : "High Risk";
    if (riskLevel === "High") {
      statusDot.className = "w-2 h-2 rounded-full bg-error animate-ping";
      statusText.className = "text-xs text-error font-semibold";
    } else if (riskLevel === "Moderate") {
      statusDot.className = "w-2 h-2 rounded-full bg-tertiary animate-pulse";
      statusText.className = "text-xs text-tertiary font-semibold";
    } else {
      statusDot.className = "w-2 h-2 rounded-full bg-primary animate-pulse";
      statusText.className = "text-xs text-primary font-semibold";
    }
  }

  // Card 1: Burnout Risk
  document.getElementById("metric-risk-val").textContent = riskScore.toFixed(0);
  const riskBadge = document.getElementById("metric-risk-badge");
  if (riskBadge) {
    riskBadge.textContent = `${riskLevel} Risk`;
    riskBadge.className = `mp-badge ${
      riskLevel === "High"
        ? "mp-badge-high alert-pulse-high"
        : riskLevel === "Moderate"
        ? "mp-badge-moderate"
        : "mp-badge-low"
    }`;
  }
  document.getElementById("metric-risk-gauge").style.width = `${Math.min(100, Math.max(5, riskScore))}%`;

  // Card 2: Study Load
  const studyDaily = Number(latest.study_hours_per_day || 0);
  const weeklyStudyEst = Math.round(studyDaily * 5);
  document.getElementById("metric-study-hours").textContent = weeklyStudyEst;
  const studyCapPct = Math.min(100, Math.round((weeklyStudyEst / 40) * 100));
  document.getElementById("metric-study-gauge").style.width = `${studyCapPct}%`;
  const studyBadge = document.getElementById("metric-study-badge");
  if (studyBadge) {
    if (studyDaily >= 8) {
      studyBadge.textContent = "Heavy";
      studyBadge.className = "mp-badge mp-badge-high";
    } else if (studyDaily >= 6) {
      studyBadge.textContent = "Focused";
      studyBadge.className = "mp-badge mp-badge-moderate";
    } else {
      studyBadge.textContent = "Balanced";
      studyBadge.className = "mp-badge mp-badge-low";
    }
  }

  // Card 3: Sleep & Recovery
  const sleepHours = Number(latest.sleep_hours_per_night || 0);
  document.getElementById("metric-sleep-hours").textContent = sleepHours.toFixed(1);
  const sleepBadge = document.getElementById("metric-sleep-badge");
  if (sleepBadge) {
    if (sleepHours >= 7.5) {
      sleepBadge.textContent = "Optimal";
      sleepBadge.className = "mp-badge mp-badge-low";
    } else if (sleepHours >= 6.0) {
      sleepBadge.textContent = "Moderate";
      sleepBadge.className = "mp-badge mp-badge-moderate";
    } else {
      sleepBadge.textContent = "Deficit";
      sleepBadge.className = "mp-badge mp-badge-high";
    }
  }
  document.getElementById("metric-sleep-gauge").style.width = `${Math.min(100, Math.round((sleepHours / 9) * 100))}%`;

  // Card 4: Clarity & Mood
  const stress = Number(latest.self_reported_stress || 5);
  const moodVal = Number(latest.mood_energy || 5);
  const moodText = document.getElementById("metric-mood-text");
  const moodBadge = document.getElementById("metric-mood-badge");
  if (moodText) {
    moodText.textContent =
      stress >= 8 ? "High Strain" : stress >= 6 ? "Moderate Load" : "Calm & Grounded";
  }
  if (moodBadge) {
    moodBadge.textContent = `Stress ${stress}/10`;
    moodBadge.className = `mp-badge ${
      stress >= 8 ? "mp-badge-high" : stress >= 6 ? "mp-badge-moderate" : "mp-badge-low"
    }`;
  }
  document.getElementById("metric-mood-gauge").style.width = `${Math.min(100, Math.round((moodVal / 10) * 100))}%`;

  // Academic Summary Indicators
  const gpaEl = document.getElementById("metric-gpa-val");
  const attEl = document.getElementById("metric-attendance-val");
  if (gpaEl) gpaEl.textContent = Number(latest.gpa || 0).toFixed(2);
  if (attEl) attEl.textContent = `${Number(latest.attendance_percentage || 0).toFixed(0)}%`;
}

function renderRecommendationsPanel(assessment) {
  const containers = [
    document.getElementById("dashboard-recs-container"),
    document.getElementById("sidebar-recs-container"),
  ].filter(Boolean);

  containers.forEach((container) => {
    if (!assessment || !assessment.recommendations || assessment.recommendations.length === 0) {
      container.innerHTML = `
        <div class="mp-empty-state">
          <span class="material-symbols-outlined text-3xl text-primary/60">auto_awesome</span>
          <p class="text-xs font-semibold text-on-surface">No AI Prescriptions Generated Yet</p>
          <p class="text-[11px] text-on-surface-variant">Submit a Daily Pulse or 10-Factor AI Survey to receive personalized recommendations.</p>
        </div>`;
      return;
    }

    container.innerHTML =
      (assessment.submission_feedback?.summary
        ? `
        <div class="p-3.5 rounded-xl bg-secondary-fixed/50 border border-secondary/20 text-xs text-on-surface leading-relaxed">
          <span class="font-bold text-secondary block mb-0.5">Latest Submission Summary</span>
          ${escapeHtml(assessment.submission_feedback.summary)}
        </div>`
        : "") +
      assessment.recommendations
        .map((r) => {
          const badgeClass =
            r.priority === "High"
              ? "mp-badge-high"
              : r.priority === "Moderate"
              ? "mp-badge-moderate"
              : "mp-badge-low";
          const firstStep = (r.action_steps || [])[0] || "";
          return `
            <div class="mp-card-subtle p-4 flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-on-surface flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-base text-primary">spa</span>
                  ${escapeHtml(r.title)}
                </span>
                <span class="mp-badge ${badgeClass}">${escapeHtml(r.priority)}</span>
              </div>
              <p class="text-xs text-on-surface-variant leading-relaxed">${escapeHtml(firstStep)}</p>
            </div>`;
        })
        .join("");
  });
}

export function renderSurveyResultsSection(assessment, isPreview = false, scrollToSection = false) {
  const section = document.getElementById("survey-results-section");
  if (!section) return;

  if (!assessment) {
    section.classList.add("hidden");
    return;
  }

  const previewBanner = document.getElementById("survey-preview-banner");
  const modeBadge = document.getElementById("survey-result-mode-badge");
  const titleEl = document.getElementById("survey-risk-title");
  const scoreEl = document.getElementById("survey-risk-score");
  const badgeEl = document.getElementById("survey-risk-badge");
  const batteryEl = document.getElementById("survey-battery-score");
  const meterArc = document.getElementById("survey-meter-arc");
  const feedbackEl = document.getElementById("survey-submission-feedback");
  const recsEl = document.getElementById("survey-recs-container");

  const riskScore = Number(assessment.risk_score || 0);
  const riskLevel = assessment.risk_level || "Low";
  const batteryPct = Math.max(5, Math.min(98, Math.round(100 - riskScore)));

  if (previewBanner) previewBanner.classList.toggle("hidden", !isPreview);
  if (modeBadge) {
    modeBadge.textContent = isPreview ? "Simulator Preview" : "Submitted Assessment";
    modeBadge.className = `mp-badge ${isPreview ? "mp-badge-neutral" : "mp-badge-info"}`;
  }
  if (titleEl) titleEl.textContent = `${riskLevel} Risk Level Detected`;
  if (scoreEl) scoreEl.textContent = `${riskScore.toFixed(0)}%`;
  if (batteryEl) batteryEl.textContent = `${batteryPct}%`;

  if (badgeEl) {
    badgeEl.textContent = `${riskLevel} Risk`;
    badgeEl.className = `mp-badge uppercase tracking-wider ${
      riskLevel === "High"
        ? "mp-badge-high alert-pulse-high"
        : riskLevel === "Moderate"
        ? "mp-badge-moderate"
        : "mp-badge-low"
    }`;
  }

  let strokeColor = "#2f5d4a";
  if (riskLevel === "High") strokeColor = "#c52222";
  else if (riskLevel === "Moderate") strokeColor = "#8a5624";

  if (meterArc) {
    meterArc.style.stroke = strokeColor;
    const offset = 283 - (riskScore / 100) * 283;
    meterArc.style.strokeDashoffset = Math.max(0, offset);
  }

  if (feedbackEl) {
    feedbackEl.innerHTML = renderSubmissionFeedbackHtml(assessment.submission_feedback);
  }

  if (recsEl) {
    recsEl.innerHTML = renderActionRecommendationsHtml(assessment.recommendations);
  }

  section.classList.remove("hidden");
  if (scrollToSection) {
    section.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

export async function syncSurveyResultsFromState() {
  if (!state.lastAssessmentResult && state.currentStudentId) {
    try {
      const latest = await API.getLatestAssessment(state.currentStudentId);
      if (latest) state.lastAssessmentResult = latest;
    } catch {
      // Ignore if unassessed or unavailable
    }
  }
  if (state.lastAssessmentResult) {
    renderSurveyResultsSection(state.lastAssessmentResult, false, false);
  } else {
    renderSurveyResultsSection(null);
  }
}

function renderAssessmentHistoryTable(history) {
  const tbody = document.getElementById("student-history-tbody");
  if (!tbody) return;

  if (!history || history.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-xs text-on-surface-variant italic">No check-ins recorded yet. Submit your first assessment to start tracking trends.</td></tr>`;
    return;
  }

  const ordered = [...history].reverse();
  tbody.innerHTML = ordered
    .map((h) => {
      const level = h.risk_level || "Low";
      const badgeClass =
        level === "High"
          ? "mp-badge-high"
          : level === "Moderate"
          ? "mp-badge-moderate"
          : "mp-badge-low";
      const score = typeof h.risk_score === "number" ? `${h.risk_score.toFixed(0)}%` : "—";
      return `
        <tr>
          <td class="text-xs font-medium text-on-surface whitespace-nowrap">${escapeHtml(formatDateTime(h.created_at))}</td>
          <td class="text-xs font-mono">${Number(h.gpa).toFixed(2)}</td>
          <td class="text-xs">${Number(h.sleep_hours_per_night).toFixed(1)}h</td>
          <td class="text-xs">${Number(h.self_reported_stress)}/10</td>
          <td class="text-xs font-bold">${score}</td>
          <td><span class="mp-badge ${badgeClass}">${escapeHtml(level)}</span></td>
          <td class="text-xs text-on-surface-variant max-w-[220px] truncate" title="${escapeHtml(h.notes || "")}">${escapeHtml(h.notes || "—")}</td>
        </tr>`;
    })
    .join("");
}

export function initSurveyAndPulseListeners() {
  // Bind range sliders live labels
  document.querySelectorAll("input[type=range]").forEach((slider) => {
    const valDisplay = document.getElementById(`${slider.id}-val`);
    if (!valDisplay) return;
    slider.addEventListener("input", () => {
      let suffix = "";
      if (slider.id.includes("hours") || slider.id.includes("screen")) suffix = " hrs";
      else if (slider.id.includes("attendance")) suffix = "%";
      else if (slider.id.includes("days") || slider.id.includes("exercise")) suffix = " days";
      valDisplay.textContent = `${slider.value}${suffix}`;
    });
  });

  // 10-Factor Survey Form & Simulator
  const surveyForm = document.getElementById("survey-form");
  surveyForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentStudentId) {
      showToast("Please select a student profile.", "warning");
      return;
    }

    const submitBtn = document.getElementById("btn-submit-survey");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span class="material-symbols-outlined text-lg animate-spin">refresh</span><span>Analyzing Telemetry...</span>`;
    }

    try {
      const data = getSurveyFormData();
      const wantsCounselor = Boolean(document.getElementById("input-wants-counselor")?.checked);
      const result = await API.submitSurvey(state.currentStudentId, data);

      if (state.authenticatedUser?.role === "student") {
        const wbPayload = buildWellbeingPayloadFromSurvey(data, wantsCounselor);
        await API.submitWellbeingReport(wbPayload).catch((wbErr) => {
          console.warn("Wellbeing report sync warning:", wbErr);
        });
      }

      renderSurveyResultsSection(result, false, true);
      displayAssessmentModal(result, false);
      await Promise.all([loadStudentDashboard(), loadStudentWellbeingPage()]);
      showToast("Check-in submitted! AI score, recommendations & wellbeing progress updated.");
    } catch (err) {
      showToast("Submission error: " + err.message, "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<span class="material-symbols-outlined text-lg">model_training</span><span>Submit Check-In &amp; Get AI Score</span>`;
      }
    }
  });

  document.getElementById("btn-preview-risk")?.addEventListener("click", async () => {
    try {
      const result = await API.evaluateRiskPreview(getSurveyFormData());
      renderSurveyResultsSection(result, true, true);
      displayAssessmentModal(result, true);
    } catch (err) {
      showToast("Simulation failed: " + err.message, "error");
    }
  });

  // Navigation / Refresh / Download Report Buttons
  document.getElementById("triggerCheckIn")?.addEventListener("click", () => navigateToPage("survey"));
  const btnRefresh = document.getElementById("btn-refresh-telemetry");
  btnRefresh?.addEventListener("click", async () => {
    btnRefresh.classList.add("animate-spin");
    await loadStudentDashboard();
    setTimeout(() => btnRefresh.classList.remove("animate-spin"), 500);
  });

  document.getElementById("btn-download-student-report")?.addEventListener("click", handleDownloadStudentReport);
  document.getElementById("btn-modal-download-report")?.addEventListener("click", handleDownloadStudentReport);
  document.getElementById("btn-survey-download-report")?.addEventListener("click", handleDownloadStudentReport);
}

function getSurveyFormData() {
  return {
    gpa: parseFloat(document.getElementById("input-gpa").value),
    study_hours_per_day: parseFloat(document.getElementById("input-study-hours").value),
    academic_workload: parseInt(document.getElementById("input-workload").value, 10),
    exam_pressure: parseInt(document.getElementById("input-exam-pressure").value, 10),
    attendance_percentage: parseFloat(document.getElementById("input-attendance").value),
    sleep_hours_per_night: parseFloat(document.getElementById("input-sleep-hours").value),
    sleep_quality: parseInt(document.getElementById("input-sleep-quality").value, 10),
    screen_time_hours: parseFloat(document.getElementById("input-screen-time").value),
    exercise_days: parseInt(document.getElementById("input-exercise").value, 10),
    social_support: parseInt(document.getElementById("input-social").value, 10),
    mood_energy: parseInt(document.getElementById("input-mood").value, 10),
    self_reported_stress: parseInt(document.getElementById("input-stress").value, 10),
    feeling_overwhelmed: parseInt(document.getElementById("input-overwhelmed").value, 10),
    notes: document.getElementById("input-notes")?.value.trim() || null,
  };
}

function buildWellbeingPayloadFromSurvey(data, wantsCounselor) {
  const stress = Number(data.self_reported_stress || 5);
  const mood = Number(data.mood_energy || 6);
  const overwhelmed = Number(data.feeling_overwhelmed || 4);
  const workload = Number(data.academic_workload || 5);
  const examPressure = Number(data.exam_pressure || 3);
  const attendance = Number(data.attendance_percentage || 85);
  const sleep = Number(data.sleep_hours_per_night || 7);
  const sleepQ = Number(data.sleep_quality || 6);
  const screen = Number(data.screen_time_hours || 6);
  const exercise = Number(data.exercise_days || 2);
  const social = Number(data.social_support || 6);

  const emotionalState =
    overwhelmed >= 8
      ? "Overwhelmed"
      : stress >= 7
      ? "Stressed"
      : stress >= 5
      ? "Slightly Strained"
      : "Balanced & Steady";

  const concentration =
    overwhelmed >= 8 ? "Severe" : overwhelmed >= 6 ? "Moderate" : overwhelmed >= 4 ? "Mild" : "None";
  const loneliness = social <= 3 ? "Often" : social <= 5 ? "Sometimes" : "Rarely";
  const activityInterest = mood >= 7 ? "High" : mood >= 4 ? "Moderate" : "Low";
  const workloadLevel =
    workload >= 9 ? "Overwhelming" : workload >= 7 ? "High" : workload >= 4 ? "Moderate" : "Low";
  const attendanceDiff = attendance < 70 ? "Frequent" : attendance < 85 ? "Occasional" : "None";
  const sleepQualityRating = sleepQ >= 7 ? "Good" : sleepQ >= 5 ? "Fair" : "Poor";
  const activityLevel =
    exercise >= 4 ? "Active (4+ days)" : exercise >= 2 ? "Moderate (2-3 days)" : "Low (0-1 days)";
  const socialLevel = social >= 7 ? "Strong" : social >= 4 ? "Moderate" : "Limited";
  const routine =
    sleep >= 7 && sleepQ >= 6 ? "Consistent" : sleep >= 5.5 ? "Somewhat Irregular" : "Disrupted";

  const supportOptions = wantsCounselor
    ? ["I want to speak with my counselor."]
    : stress >= 7
    ? ["I need help managing stress."]
    : ["I am doing fine currently."];

  const acadDiffs = [];
  if (examPressure >= 6) acadDiffs.push("Examination pressure");
  if (workload >= 7) acadDiffs.push("Time management");
  if (attendance < 75) acadDiffs.push("Attendance");

  return {
    emotional_state: emotionalState,
    stress_level: Math.min(10, Math.max(1, stress)),
    motivation_level: Math.min(10, Math.max(1, mood)),
    concentration_difficulty: concentration,
    loneliness_level: loneliness,
    daily_activity_interest: activityInterest,
    wants_counselor_discussion: Boolean(wantsCounselor),
    emotional_private_note: data.notes || null,
    subject_understanding_difficulty: Math.min(10, Math.max(1, Math.round(workload * 0.8))),
    assignment_completion_status: workload >= 8 && overwhelmed >= 7 ? "Slightly Behind" : "On Track",
    exam_prep_difficulty: Math.min(10, Math.max(1, examPressure || 1)),
    academic_workload_level: workloadLevel,
    attendance_difficulty: attendanceDiff,
    time_management_rating: Math.min(10, Math.max(1, 11 - overwhelmed)),
    project_practical_difficulty: Math.min(10, Math.max(1, Math.round((workload + examPressure) / 2) || 1)),
    academic_motivation: Math.min(10, Math.max(1, mood)),
    academic_progress_satisfaction: Math.min(10, Math.max(1, Math.round(data.gpa || 7))),
    biggest_academic_difficulties: acadDiffs,
    sleep_hours: sleep,
    sleep_quality_rating: sleepQualityRating,
    meal_regularity: stress >= 8 ? "Irregular" : "Regular",
    appetite_changes: "No Change",
    physical_activity_level: activityLevel,
    daily_screen_time_hours: screen,
    social_interaction_level: socialLevel,
    energy_level: Math.min(10, Math.max(1, mood)),
    routine_consistency: routine,
    personal_concerns: [],
    social_support_availability: social >= 7 ? "Strong" : social >= 4 ? "Moderate" : "Limited",
    personal_private_note: null,
    support_options: supportOptions,
    private_message_to_counselor: wantsCounselor ? (data.notes || "Student requested counselor discussion.") : data.notes || null,
  };
}

function buildFormattedReportSheetHtml(reportPayload, latestSurvey) {
  const { studentProfile, riskAssessment, submissionFeedback, actionablePrescriptions, generatedAt } =
    reportPayload;
  const riskLevel = riskAssessment.riskLevel || "Low";
  const badgeBg = riskLevel === "High" ? "#fee2e2" : riskLevel === "Moderate" ? "#fef3c7" : "#dcfce7";
  const badgeText = riskLevel === "High" ? "#b91c1c" : riskLevel === "Moderate" ? "#92400e" : "#166534";

  const metricsRows = latestSurvey
    ? [
        ["Current CGPA", latestSurvey.gpa !== undefined ? `${Number(latestSurvey.gpa).toFixed(2)} / 10` : "—"],
        ["Study Hours / Day", latestSurvey.study_hours_per_day !== undefined ? `${latestSurvey.study_hours_per_day} hrs` : "—"],
        ["Academic Workload", latestSurvey.academic_workload !== undefined ? `${latestSurvey.academic_workload} / 10` : "—"],
        ["Exam Pressure", latestSurvey.exam_pressure !== undefined ? `${latestSurvey.exam_pressure} / 10` : "—"],
        ["Class Attendance", latestSurvey.attendance_percentage !== undefined ? `${latestSurvey.attendance_percentage}%` : "—"],
        ["Sleep Duration", latestSurvey.sleep_hours_per_night !== undefined ? `${latestSurvey.sleep_hours_per_night} hrs/night` : "—"],
        ["Sleep Quality", latestSurvey.sleep_quality !== undefined ? `${latestSurvey.sleep_quality} / 10` : "—"],
        ["Daily Screen Time", latestSurvey.screen_time_hours !== undefined ? `${latestSurvey.screen_time_hours} hrs` : "—"],
        ["Exercise Days / Week", latestSurvey.exercise_days !== undefined ? `${latestSurvey.exercise_days} days` : "—"],
        ["Social Support", latestSurvey.social_support !== undefined ? `${latestSurvey.social_support} / 10` : "—"],
        ["Mood & Energy", latestSurvey.mood_energy !== undefined ? `${latestSurvey.mood_energy} / 10` : "—"],
        ["Perceived Stress", latestSurvey.self_reported_stress !== undefined ? `${latestSurvey.self_reported_stress} / 10` : "—"],
        ["Feeling Overwhelmed", latestSurvey.feeling_overwhelmed !== undefined ? `${latestSurvey.feeling_overwhelmed} / 10` : "—"],
      ]
    : [];

  const metricsHtml = metricsRows.length
    ? `<div class="rpt-section">
        <h3>Submitted Check-In Telemetry</h3>
        <div class="rpt-metrics-grid">
          ${metricsRows
            .map(
              ([k, v]) => `
            <div class="rpt-metric-cell">
              <span class="rpt-lbl">${escapeHtml(k)}</span>
              <strong>${escapeHtml(v)}</strong>
            </div>`
            )
            .join("")}
        </div>
      </div>`
    : "";

  const improveItems = submissionFeedback?.areas_to_improve || [];
  const perfectItems = submissionFeedback?.perfect_areas || [];
  const ragSources = submissionFeedback?.rag_sources || [];

  const improveHtml =
    improveItems.length === 0
      ? `<p class="rpt-muted">All assessed indicators are currently in the healthy target zone.</p>`
      : improveItems
          .map(
            (a) => `
          <div class="rpt-item rpt-item-improve">
            <div class="rpt-item-top">
              <strong>${escapeHtml(a.factor)}</strong>
              <span class="rpt-pill rpt-pill-warn">${escapeHtml(a.priority || "Improve")}</span>
            </div>
            <div class="rpt-meta">Submitted: <strong>${escapeHtml(a.current_value)}</strong> &bull; Target: <strong>${escapeHtml(a.target_value)}</strong></div>
            <p>${escapeHtml(a.recommendation)}</p>
          </div>`
          )
          .join("");

  const perfectHtml =
    perfectItems.length === 0
      ? `<p class="rpt-muted">No indicators reached the optimal zone yet — begin with one adjustment from above.</p>`
      : perfectItems
          .map(
            (p) => `
          <div class="rpt-item rpt-item-good">
            <div class="rpt-item-top">
              <strong>${escapeHtml(p.factor)}</strong>
              <span class="rpt-pill rpt-pill-good">Excellent Work</span>
            </div>
            <div class="rpt-meta">Submitted: <strong>${escapeHtml(p.current_value)}</strong> &bull; Target: <strong>${escapeHtml(p.target_value)}</strong></div>
            <p>${escapeHtml(p.message)}</p>
          </div>`
          )
          .join("");

  const ragHtml = ragSources.length
    ? `<div class="rpt-section">
        <h3>Retrieved Wellness Evidence (RAG Citations)</h3>
        <div class="rpt-stack">
          ${ragSources
            .map(
              (s) => `
            <div class="rpt-item">
              <div class="rpt-item-top">
                <strong>[${escapeHtml(s.id)}] ${escapeHtml(s.title)}</strong>
                <span class="rpt-pill">${Math.round(Number(s.relevance_score || 0) * 100)}% match</span>
              </div>
              <div class="rpt-meta">${escapeHtml(s.source)} &bull; ${escapeHtml(s.category)}</div>
              <p>${escapeHtml(s.excerpt)}</p>
            </div>`
            )
            .join("")}
        </div>
      </div>`
    : "";

  const recsHtml = (actionablePrescriptions || []).length
    ? `<div class="rpt-section">
        <h3>Actionable Wellness Plan</h3>
        <div class="rpt-stack">
          ${actionablePrescriptions
            .map(
              (r) => `
            <div class="rpt-item">
              <div class="rpt-item-top">
                <strong>${escapeHtml(r.title)}</strong>
                <span class="rpt-pill">${escapeHtml(r.priority || r.category)}</span>
              </div>
              <ul>
                ${(r.action_steps || []).map((st) => `<li>${escapeHtml(st)}</li>`).join("")}
              </ul>
            </div>`
            )
            .join("")}
        </div>
      </div>`
    : "";

  const narrative = submissionFeedback?.llm_narrative || submissionFeedback?.summary || "";

  return `
    <div class="rpt-container">
      <div class="rpt-header">
        <div>
          <div class="rpt-brand">MINDPULSE UNIVERSITY CARE AI</div>
          <h1>Student Burnout &amp; Wellbeing Assessment Report</h1>
          <div class="rpt-sub">Generated: ${escapeHtml(formatDateTime(generatedAt))}</div>
        </div>
        <div class="rpt-score-box" style="background:${badgeBg};color:${badgeText};">
          <div class="rpt-score-num">${riskAssessment.riskScorePercent}%</div>
          <div class="rpt-score-tier">${escapeHtml(riskLevel)} Risk</div>
        </div>
      </div>

      <div class="rpt-profile-grid">
        <div><span class="rpt-lbl">Student Name</span><strong>${escapeHtml(studentProfile.name)}</strong></div>
        <div><span class="rpt-lbl">Student ID / USN</span><strong>${escapeHtml(String(studentProfile.studentId || "N/A"))}</strong></div>
        <div><span class="rpt-lbl">Department</span><strong>${escapeHtml(studentProfile.department || "General")}</strong></div>
        <div><span class="rpt-lbl">Assigned Counselor</span><strong>${escapeHtml(studentProfile.assignedCounselor || "Pending Assignment")}</strong></div>
        <div><span class="rpt-lbl">Cognitive Battery</span><strong>${riskAssessment.cognitiveReserveBatteryPercent}% Reserve</strong></div>
        <div><span class="rpt-lbl">AI Model</span><strong>${escapeHtml(riskAssessment.modelUsed)}</strong></div>
      </div>

      ${
        narrative
          ? `<div class="rpt-callout">
              <div class="rpt-callout-title">${escapeHtml(submissionFeedback?.llm_engine || "LLM + RAG Personalized Recommendation")}</div>
              <p>${escapeHtml(narrative)}</p>
            </div>`
          : ""
      }

      ${metricsHtml}

      <div class="rpt-two-col">
        <div class="rpt-section">
          <h3>Things You Need to Improve (${improveItems.length})</h3>
          <div class="rpt-stack">${improveHtml}</div>
        </div>
        <div class="rpt-section">
          <h3>Excellent Work — Keep Going (${perfectItems.length})</h3>
          <div class="rpt-stack">${perfectHtml}</div>
        </div>
      </div>

      ${ragHtml}
      ${recsHtml}

      <div class="rpt-footer">
        <strong>Non-Diagnostic Governance Notice:</strong> ${escapeHtml(reportPayload.ethicalDisclaimer)}
      </div>
    </div>`;
}

function buildStandaloneReportDocument(sheetHtml, studentName) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>MindPulse Wellbeing Report — ${escapeHtml(studentName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f4f7f5; color: #16211c; line-height: 1.45; }
    .rpt-toolbar { max-width: 820px; margin: 0 auto 12px; display: flex; justify-content: flex-end; gap: 8px; }
    .rpt-print-btn { background: #2f5d4a; color: #fff; border: none; border-radius: 999px; padding: 9px 18px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .rpt-container { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #d5e2da; border-radius: 14px; padding: 20px; }
    .rpt-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 2px solid #e3ede7; }
    .rpt-brand { font-size: 11px; font-weight: 800; letter-spacing: 0.08em; color: #2f5d4a; }
    .rpt-header h1 { margin: 4px 0; font-size: 18px; line-height: 1.25; }
    .rpt-sub { font-size: 12px; color: #52635b; }
    .rpt-score-box { padding: 10px 16px; border-radius: 12px; text-align: center; min-width: 110px; }
    .rpt-score-num { font-size: 22px; font-weight: 800; }
    .rpt-score-tier { font-size: 11px; font-weight: 700; text-transform: uppercase; }
    .rpt-profile-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin: 16px 0; padding: 12px; background: #f7faf8; border-radius: 10px; border: 1px solid #e3ede7; font-size: 12px; }
    .rpt-lbl { display: block; font-size: 10px; text-transform: uppercase; color: #5d6f66; font-weight: 700; margin-bottom: 2px; }
    .rpt-callout { margin: 14px 0; padding: 12px 14px; background: #eef6f1; border-left: 4px solid #2f5d4a; border-radius: 8px; font-size: 13px; }
    .rpt-callout-title { font-size: 11px; font-weight: 800; text-transform: uppercase; color: #2f5d4a; margin-bottom: 4px; }
    .rpt-callout p { margin: 0; }
    .rpt-section { margin-top: 16px; }
    .rpt-section h3 { font-size: 14px; margin: 0 0 8px; color: #16211c; border-bottom: 1px solid #e5ece8; padding-bottom: 4px; }
    .rpt-metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 8px; }
    .rpt-metric-cell { padding: 8px 10px; background: #f9fbfa; border: 1px solid #e4ece7; border-radius: 8px; font-size: 12px; }
    .rpt-two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 14px; }
    .rpt-stack { display: flex; flex-direction: column; gap: 8px; }
    .rpt-item { padding: 10px 12px; border-radius: 10px; border: 1px solid #e1e8e3; background: #fff; font-size: 12px; break-inside: avoid; }
    .rpt-item-improve { border-left: 4px solid #b45309; background: #fffcf7; }
    .rpt-item-good { border-left: 4px solid #15803d; background: #f7fdf9; }
    .rpt-item-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .rpt-meta { font-size: 11px; color: #52635b; margin: 3px 0 5px; }
    .rpt-item p { margin: 0; color: #2b3a33; }
    .rpt-item ul { margin: 6px 0 0; padding-left: 18px; }
    .rpt-item li { margin-bottom: 3px; }
    .rpt-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 700; background: #eef2ef; color: #33423b; }
    .rpt-pill-warn { background: #fef3c7; color: #92400e; }
    .rpt-pill-good { background: #dcfce7; color: #166534; }
    .rpt-muted { font-size: 12px; color: #5d6f66; font-style: italic; }
    .rpt-footer { margin-top: 18px; padding-top: 10px; border-top: 1px solid #e3ede7; font-size: 11px; color: #52635b; }
    @media print {
      body { background: #fff; padding: 0; }
      .rpt-toolbar { display: none; }
      .rpt-container { border: none; padding: 0; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="rpt-toolbar">
    <button type="button" class="rpt-print-btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  ${sheetHtml}
</body>
</html>`;
}

function handleDownloadStudentReport() {
  const profile = state.currentStudentProfile;
  const assessment = state.lastAssessmentResult;
  const latestSurvey = state.latestSurveyData;

  if (!assessment && !latestSurvey) {
    showToast("Complete an assessment before exporting your report.", "warning");
    return;
  }

  const studentName = profile?.name || "Student";
  const riskLevel = assessment?.risk_level || latestSurvey?.risk_level || "Unknown";
  const riskScore =
    assessment?.risk_score !== undefined
      ? assessment.risk_score
      : latestSurvey?.risk_score ?? 0;

  const timestamp = new Date().toISOString();
  const reportPayload = {
    institution: "MindPulse AI — Campus Health Surveillance System",
    documentTitle: "Student Burnout & Mental Health Early Warning Report",
    generatedAt: timestamp,
    studentProfile: {
      studentId: profile?.student_id_number || state.currentStudentId,
      name: studentName,
      department: profile?.department || "N/A",
      yearOfStudy: profile?.year_of_study || null,
      assignedCounselor: profile?.assigned_counselor_name || "Pending Assignment",
    },
    riskAssessment: {
      riskLevel,
      riskScorePercent: Number(Number(riskScore).toFixed(1)),
      cognitiveReserveBatteryPercent: Math.max(5, Math.min(98, Math.round(100 - riskScore))),
      modelUsed: assessment?.model_used || "Logistic Regression",
    },
    explainableAIFactors: {
      primaryRiskDrivers: assessment?.primary_drivers || [],
      positiveProtectiveBuffers: assessment?.protective_factors || [],
    },
    submissionFeedback: assessment?.submission_feedback || null,
    actionablePrescriptions: assessment?.recommendations || [],
    ethicalDisclaimer:
      "MindPulse AI operates strictly as an educational risk-screening tool and does not provide psychiatric diagnoses.",
  };

  const sheetHtml = buildFormattedReportSheetHtml(reportPayload, latestSurvey);
  const standaloneHtml = buildStandaloneReportDocument(sheetHtml, studentName);

  const blob = new Blob([standaloneHtml], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mindpulse-report-${studentName.toLowerCase().replace(/[^a-z0-9]/g, "_")}-${timestamp.slice(0, 10)}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  // Also stage cleanly formatted single-column print view so mobile Print/Save as PDF looks crisp
  const printHost = document.getElementById("printable-student-report");
  if (printHost) {
    printHost.innerHTML = `<style>
      #printable-student-report .rpt-container { font-family: system-ui, sans-serif; color: #16211c; line-height: 1.45; }
      #printable-student-report .rpt-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 2px solid #d5e2da; }
      #printable-student-report .rpt-brand { font-size: 10px; font-weight: 800; letter-spacing: 0.08em; color: #2f5d4a; }
      #printable-student-report h1 { margin: 4px 0; font-size: 18px; }
      #printable-student-report .rpt-sub { font-size: 11px; color: #52635b; }
      #printable-student-report .rpt-score-box { padding: 8px 14px; border-radius: 10px; text-align: center; }
      #printable-student-report .rpt-score-num { font-size: 20px; font-weight: 800; }
      #printable-student-report .rpt-score-tier { font-size: 10px; font-weight: 700; text-transform: uppercase; }
      #printable-student-report .rpt-profile-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 12px 0; padding: 10px; background: #f7faf8; border: 1px solid #d5e2da; border-radius: 8px; font-size: 11px; }
      #printable-student-report .rpt-lbl { display: block; font-size: 9px; text-transform: uppercase; color: #5d6f66; font-weight: 700; }
      #printable-student-report .rpt-callout { margin: 10px 0; padding: 10px 12px; background: #eef6f1; border-left: 4px solid #2f5d4a; border-radius: 6px; font-size: 12px; }
      #printable-student-report .rpt-callout-title { font-size: 10px; font-weight: 800; text-transform: uppercase; color: #2f5d4a; margin-bottom: 3px; }
      #printable-student-report .rpt-section { margin-top: 12px; }
      #printable-student-report h3 { font-size: 13px; margin: 0 0 6px; border-bottom: 1px solid #e5ece8; padding-bottom: 3px; }
      #printable-student-report .rpt-metrics-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
      #printable-student-report .rpt-metric-cell { padding: 6px 8px; border: 1px solid #e4ece7; border-radius: 6px; font-size: 11px; }
      #printable-student-report .rpt-two-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      #printable-student-report .rpt-stack { display: flex; flex-direction: column; gap: 6px; }
      #printable-student-report .rpt-item { padding: 8px 10px; border-radius: 8px; border: 1px solid #d5e2da; font-size: 11px; break-inside: avoid; }
      #printable-student-report .rpt-item-improve { border-left: 4px solid #b45309; }
      #printable-student-report .rpt-item-good { border-left: 4px solid #15803d; }
      #printable-student-report .rpt-item-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
      #printable-student-report .rpt-meta { font-size: 10px; color: #52635b; margin: 2px 0 4px; }
      #printable-student-report ul { margin: 4px 0 0; padding-left: 16px; }
      #printable-student-report .rpt-pill { padding: 1px 6px; border-radius: 999px; font-size: 9px; font-weight: 700; background: #eef2ef; }
      #printable-student-report .rpt-pill-warn { background: #fef3c7; color: #92400e; }
      #printable-student-report .rpt-pill-good { background: #dcfce7; color: #166534; }
      #printable-student-report .rpt-footer { margin-top: 14px; padding-top: 8px; border-top: 1px solid #d5e2da; font-size: 10px; color: #52635b; }
    </style>` + sheetHtml;
    document.body.classList.add("printing-student-report");
    const cleanupPrint = () => {
      document.body.classList.remove("printing-student-report");
      window.removeEventListener("afterprint", cleanupPrint);
    };
    window.addEventListener("afterprint", cleanupPrint);
    setTimeout(cleanupPrint, 10000);
  }

  showToast(`Formatted report downloaded for ${studentName}.`);
  setTimeout(() => window.print(), 350);
}

// =========================================================================
// Academic Pressure Spikes & Dynamic Recovery Planner
// =========================================================================

function getSpikesStorageKey() {
  return state.currentStudentId ? `mindpulse_spikes_${state.currentStudentId}` : null;
}

function getStoredSpikes() {
  const key = getSpikesStorageKey();
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveStoredSpikes(events) {
  const key = getSpikesStorageKey();
  if (!key) return;
  localStorage.setItem(key, JSON.stringify(events));
}

export function initSpikesPlanner() {
  const form = document.getElementById("spike-add-form");
  if (form) {
    const dtInput = document.getElementById("spike-input-datetime");
    if (dtInput && !dtInput.value) {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(10, 0, 0, 0);
      dtInput.value = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("spike-input-title")?.value.trim();
      const datetime = document.getElementById("spike-input-datetime")?.value;
      const intensity = document.getElementById("spike-input-intensity")?.value || "Moderate";
      const location = document.getElementById("spike-input-location")?.value.trim() || "Campus";
      const bufferMinutes = parseInt(document.getElementById("spike-input-buffer")?.value || "30", 10);

      if (!title || !datetime) {
        showToast("Please specify both event title and date/time.", "warning");
        return;
      }

      const events = getStoredSpikes();
      events.push({
        id: "evt_" + Date.now(),
        title,
        datetime,
        intensity,
        location,
        bufferMinutes: bufferMinutes > 0 ? bufferMinutes : 0,
      });
      events.sort((a, b) => new Date(a.datetime) - new Date(b.datetime));
      saveStoredSpikes(events);

      document.getElementById("spike-input-title").value = "";
      document.getElementById("spike-input-location").value = "";
      renderSpikesList();
      showToast("Academic event scheduled with recovery buffer.");
    });
  }
  renderSpikesList();
}

export function renderSpikesList() {
  const container = document.getElementById("spikes-events-list");
  if (!container) return;

  const events = getStoredSpikes();
  if (events.length === 0) {
    container.innerHTML = `
      <div class="mp-empty-state">
        <span class="material-symbols-outlined text-4xl text-primary/60">event_available</span>
        <h4 class="font-bold text-sm text-on-surface">No Academic Pressure Spikes Scheduled</h4>
        <p class="text-xs text-on-surface-variant max-w-md">Add your upcoming exams or project deadlines above to plan cognitive recovery buffers.</p>
      </div>`;
    return;
  }

  container.innerHTML = events
    .map((evt) => {
      const dt = new Date(evt.datetime);
      const dateStr = dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
      const timeStr = dt.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      const badgeClass =
        evt.intensity === "High"
          ? "mp-badge-high"
          : evt.intensity === "Moderate"
          ? "mp-badge-moderate"
          : "mp-badge-low";

      return `
        <div class="mp-card p-4 flex flex-col gap-2.5" data-spike-id="${escapeHtml(evt.id)}">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-bold text-sm text-on-surface">${escapeHtml(evt.title)}</span>
                <span class="mp-badge ${badgeClass}">${escapeHtml(evt.intensity)}</span>
              </div>
              <p class="text-xs text-on-surface-variant mt-1 flex items-center gap-3 flex-wrap">
                <span>${escapeHtml(dateStr)} • ${escapeHtml(timeStr)}</span>
                <span>${escapeHtml(evt.location || "Campus")}</span>
              </p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-spike-gcal" data-id="${escapeHtml(evt.id)}">Google Cal</button>
              <button type="button" class="mp-btn mp-btn-secondary mp-btn-sm btn-spike-ics" data-id="${escapeHtml(evt.id)}">.ICS</button>
              <button type="button" class="mp-btn mp-btn-outline mp-btn-sm btn-spike-del" data-id="${escapeHtml(evt.id)}" aria-label="Delete event">
                <span class="material-symbols-outlined text-base text-error">delete</span>
              </button>
            </div>
          </div>
          <div class="p-2.5 rounded-lg bg-surface-container flex items-center justify-between text-xs">
            ${
              evt.bufferMinutes > 0
                ? `<span class="text-primary font-medium">Reserved <strong>${evt.bufferMinutes}-min</strong> Recovery Buffer</span>
                   <button type="button" class="text-on-surface-variant hover:text-error font-semibold btn-spike-remove-buf" data-id="${escapeHtml(evt.id)}">Remove</button>`
                : `<span class="text-on-surface-variant">No recovery buffer reserved</span>
                   <button type="button" class="text-primary font-semibold hover:underline btn-spike-add-buf" data-id="${escapeHtml(evt.id)}">+ Add Buffer</button>`
            }
          </div>
        </div>`;
    })
    .join("");

  container.querySelectorAll(".btn-spike-del").forEach((btn) =>
    btn.addEventListener("click", () => {
      saveStoredSpikes(getStoredSpikes().filter((e) => e.id !== btn.dataset.id));
      renderSpikesList();
      showToast("Event removed.");
    })
  );

  container.querySelectorAll(".btn-spike-remove-buf").forEach((btn) =>
    btn.addEventListener("click", () => {
      const list = getStoredSpikes();
      const target = list.find((e) => e.id === btn.dataset.id);
      if (target) target.bufferMinutes = 0;
      saveStoredSpikes(list);
      renderSpikesList();
    })
  );

  container.querySelectorAll(".btn-spike-add-buf").forEach((btn) =>
    btn.addEventListener("click", () => {
      const list = getStoredSpikes();
      const target = list.find((e) => e.id === btn.dataset.id);
      if (!target) return;
      openBufferModal(target.bufferMinutes || 30, (mins) => {
        target.bufferMinutes = mins;
        saveStoredSpikes(list);
        renderSpikesList();
        showToast(`Reserved ${mins}-min recovery buffer.`);
      });
    })
  );

  container.querySelectorAll(".btn-spike-gcal").forEach((btn) =>
    btn.addEventListener("click", () => addSpikeToGoogleCalendar(btn.dataset.id))
  );

  container.querySelectorAll(".btn-spike-ics").forEach((btn) =>
    btn.addEventListener("click", () => exportSpikeToICS(btn.dataset.id))
  );
}

function addSpikeToGoogleCalendar(id) {
  const evt = getStoredSpikes().find((e) => e.id === id);
  if (!evt) return;
  const startDt = new Date(evt.datetime);
  const endDt = new Date(startDt.getTime() + 3600000);
  const fmt = (d) => d.toISOString().replace(/-|:|\.\d\d\d/g, "");
  const details = `MindPulse AI Pressure Spike (${evt.intensity})${evt.bufferMinutes > 0 ? ` — Includes ${evt.bufferMinutes}-min recovery buffer.` : ""}`;
  const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(evt.title)}&dates=${fmt(startDt)}/${fmt(endDt)}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(evt.location || "Campus")}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

function exportSpikeToICS(id) {
  const evt = getStoredSpikes().find((e) => e.id === id);
  if (!evt) return;
  const startDt = new Date(evt.datetime);
  const endDt = new Date(startDt.getTime() + 3600000);
  const fmtICS = (d) => d.toISOString().replace(/-|:|\.\d\d\d/g, "").slice(0, 15) + "Z";
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MindPulse AI//EN",
    "BEGIN:VEVENT",
    `UID:${evt.id}@mindpulse.ai`,
    `DTSTAMP:${fmtICS(new Date())}`,
    `DTSTART:${fmtICS(startDt)}`,
    `DTEND:${fmtICS(endDt)}`,
    `SUMMARY:${evt.title}`,
    `LOCATION:${evt.location || "Campus"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${evt.title.toLowerCase().replace(/[^a-z0-9]/g, "_")}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("Downloaded .ICS calendar file.");
}

// =========================================================================
// Profile & Settings Page
// =========================================================================

export function loadProfilePage() {
  const user = state.authenticatedUser;
  if (!user) return;

  const nameInput = document.getElementById("profile-name-input");
  const emailInput = document.getElementById("profile-email-input");
  const deptInput = document.getElementById("profile-dept-input");
  const yearSelect = document.getElementById("profile-year-select");
  const semSelect = document.getElementById("profile-semester-select");
  const phoneInput = document.getElementById("profile-phone-input");
  const parentInput = document.getElementById("profile-parent-input");
  const idBadge = document.getElementById("profile-student-id-badge");
  const studentFields = document.getElementById("profile-student-fields");
  const staffFields = document.getElementById("profile-staff-fields");
  const formHeading = document.getElementById("profile-form-heading");

  if (nameInput) nameInput.value = user.name || "";
  if (emailInput) {
    emailInput.value = user.email || "";
    const canEditEmail = user.role === "counselor";
    emailInput.disabled = !canEditEmail;
    emailInput.classList.toggle("bg-surface-container", !canEditEmail);
    emailInput.classList.toggle("opacity-75", !canEditEmail);
    emailInput.classList.toggle("cursor-not-allowed", !canEditEmail);
  }

  if (user.role === "student") {
    studentFields?.classList.remove("hidden");
    staffFields?.classList.add("hidden");
    if (formHeading) formHeading.textContent = "Personal & Academic Details";
    if (deptInput) deptInput.value = user.department || "";
    if (yearSelect) yearSelect.value = String(user.year_of_study || 3);
    if (semSelect) semSelect.value = String(user.semester || 5);
    if (phoneInput) phoneInput.value = user.phone || "";
    if (parentInput) parentInput.value = user.parent_contact || "";
    if (idBadge) idBadge.textContent = `USN: ${user.student_id_number || "N/A"}`;
  } else {
    studentFields?.classList.add("hidden");
    staffFields?.classList.remove("hidden");
    if (formHeading) {
      formHeading.textContent =
        user.role === "admin" ? "Administrator Settings & Profile" : "Counselor Profile & Contact Settings";
    }
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v ?? "";
    };
    setVal("profile-staff-phone-input", user.phone || "");
    setVal("profile-staff-dept-input", user.department || "");
    setVal("profile-staff-designation-input", user.designation || "");
    setVal("profile-staff-spec-input", user.specialization || "");
    setVal("profile-staff-office-input", user.office_location || "");
    setVal("profile-staff-hours-input", user.office_hours || "");
    setVal("profile-staff-caseload-input", user.max_caseload ?? 25);
    setVal("profile-staff-bio-input", user.bio || "");
    if (idBadge) {
      const roleLabel = user.role === "admin" ? "Administrator" : "Counselor";
      idBadge.textContent = user.department ? `${roleLabel} • ${user.department}` : roleLabel;
    }
  }
}

export function initProfileListeners() {
  document.getElementById("profile-update-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const role = state.authenticatedUser?.role;
    const payload = {
      name: document.getElementById("profile-name-input")?.value.trim(),
    };
    if (role === "student") {
      payload.department = document.getElementById("profile-dept-input")?.value.trim();
      payload.year_of_study = parseInt(document.getElementById("profile-year-select")?.value || "3", 10);
      payload.semester = parseInt(document.getElementById("profile-semester-select")?.value || "5", 10);
      payload.phone = document.getElementById("profile-phone-input")?.value.trim() || "";
      payload.parent_contact = document.getElementById("profile-parent-input")?.value.trim() || "";
    } else {
      if (role === "counselor") {
        const emailVal = document.getElementById("profile-email-input")?.value.trim();
        if (emailVal) payload.email = emailVal;
      }
      payload.phone = document.getElementById("profile-staff-phone-input")?.value.trim() || "";
      payload.department = document.getElementById("profile-staff-dept-input")?.value.trim() || "";
      payload.designation = document.getElementById("profile-staff-designation-input")?.value.trim() || "";
      payload.specialization = document.getElementById("profile-staff-spec-input")?.value.trim() || "";
      payload.office_location = document.getElementById("profile-staff-office-input")?.value.trim() || "";
      payload.office_hours = document.getElementById("profile-staff-hours-input")?.value.trim() || "";
      const caseloadVal = parseInt(document.getElementById("profile-staff-caseload-input")?.value || "25", 10);
      if (!Number.isNaN(caseloadVal) && caseloadVal >= 1) {
        payload.max_caseload = caseloadVal;
      }
      payload.bio = document.getElementById("profile-staff-bio-input")?.value.trim() || "";
    }

    try {
      const updated = await API.updateMe(payload);
      updateStoredUser(updated);
      if (role === "student") {
        state.currentStudentProfile = updated;
      }
      const navNameEl = document.getElementById("nav-user-name");
      if (navNameEl) navNameEl.textContent = updated.name || "User";
      const navInitialsEl = document.getElementById("nav-user-initials");
      if (navInitialsEl && updated.name) {
        navInitialsEl.textContent =
          updated.name
            .split(" ")
            .filter(Boolean)
            .map((w) => w[0])
            .join("")
            .slice(0, 2)
            .toUpperCase() || "MP";
      }
      loadProfilePage();
      showToast("Profile settings saved.");
    } catch (err) {
      showToast("Failed to update profile: " + err.message, "error");
    }
  });

  document.getElementById("password-change-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById("pwd-current")?.value || "";
    const newPassword = document.getElementById("pwd-new")?.value || "";
    try {
      await API.changePassword({ current_password: currentPassword, new_password: newPassword });
      document.getElementById("pwd-current").value = "";
      document.getElementById("pwd-new").value = "";
      showToast("Password updated successfully.");
    } catch (err) {
      showToast(err.message || "Failed to update password.", "error");
    }
  });
}
