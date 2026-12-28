/**
 * charts.js
 * Chart.js visualizations with genuine data rendering and clean empty states.
 * Never fabricates baseline curves when a student has zero recorded assessments.
 */

import { setChartEmptyState } from "./ui.js";

const chartInstances = {};

function destroyChart(canvasId) {
  if (chartInstances[canvasId]) {
    chartInstances[canvasId].destroy();
    delete chartInstances[canvasId];
  }
}

export function renderTrendChart(canvasId, historyData) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  destroyChart(canvasId);

  if (!historyData || historyData.length === 0) {
    setChartEmptyState(canvasId, true, "No Historical Assessments Yet");
    return;
  }

  setChartEmptyState(canvasId, false);
  const ctx = canvas.getContext("2d");

  const labels = historyData.map((h) => {
    const d = new Date(h.created_at);
    return Number.isNaN(d.getTime())
      ? "Check-in"
      : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  });

  const cognitiveReserve = historyData.map((h) => {
    const r = typeof h.risk_score === "number" ? h.risk_score : 0;
    return Math.max(0, Math.min(100, Math.round(100 - r)));
  });

  const courseworkLoad = historyData.map((h) => {
    const w = typeof h.academic_workload === "number" ? h.academic_workload * 10 : 0;
    return Math.max(0, Math.min(100, Math.round(w)));
  });

  const burnoutRisk = historyData.map((h) => {
    const r = typeof h.risk_score === "number" ? h.risk_score : 0;
    return Math.max(0, Math.min(100, Math.round(r)));
  });

  const reserveGradient = ctx.createLinearGradient(0, 0, 0, 280);
  reserveGradient.addColorStop(0, "rgba(47, 93, 74, 0.22)");
  reserveGradient.addColorStop(1, "rgba(47, 93, 74, 0.01)");

  const riskGradient = ctx.createLinearGradient(0, 0, 0, 280);
  riskGradient.addColorStop(0, "rgba(197, 34, 34, 0.16)");
  riskGradient.addColorStop(1, "rgba(197, 34, 34, 0.01)");

  chartInstances[canvasId] = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Cognitive Reserve (%)",
          data: cognitiveReserve,
          borderColor: "#2f5d4a",
          backgroundColor: reserveGradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.35,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: "#2f5d4a",
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
        },
        {
          label: "Coursework Load (%)",
          data: courseworkLoad,
          borderColor: "#545582",
          backgroundColor: "transparent",
          borderWidth: 2,
          borderDash: [5, 5],
          tension: 0.35,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: "#545582",
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
        },
        {
          label: "Burnout Risk (%)",
          data: burnoutRisk,
          borderColor: "#c52222",
          backgroundColor: riskGradient,
          borderWidth: 2,
          fill: true,
          tension: 0.35,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: "#c52222",
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          align: "end",
          labels: {
            boxWidth: 10,
            boxHeight: 10,
            usePointStyle: true,
            font: { family: "Plus Jakarta Sans", size: 11, weight: "600" },
            color: "#43544c",
            padding: 14,
          },
        },
        tooltip: {
          backgroundColor: "#14211b",
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctxItem) => `${ctxItem.dataset.label}: ${Math.round(ctxItem.raw)}%`,
          },
        },
      },
      scales: {
        y: {
          min: 0,
          max: 100,
          grid: { color: "rgba(213, 226, 218, 0.7)", drawBorder: false },
          ticks: {
            callback: (val) => `${val}%`,
            font: { family: "Plus Jakarta Sans", size: 10 },
            color: "#66786f",
            stepSize: 20,
          },
        },
        x: {
          grid: { display: false, drawBorder: false },
          ticks: {
            font: { family: "Plus Jakarta Sans", size: 11, weight: "600" },
            color: "#43544c",
          },
        },
      },
    },
  });
}

export function renderRadarChart(canvasId, surveyData) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  destroyChart(canvasId);

  if (!surveyData) {
    setChartEmptyState(canvasId, true, "Equilibrium Radar Pending");
    return;
  }

  setChartEmptyState(canvasId, false);
  const ctx = canvas.getContext("2d");

  const sleepHours = Number(surveyData.sleep_hours_per_night ?? 0);
  const exerciseDays = Number(surveyData.exercise_days ?? 0);
  const socialSupport = Number(surveyData.social_support ?? 5);
  const moodEnergy = Number(surveyData.mood_energy ?? 5);
  const screenHours = Number(surveyData.screen_time_hours ?? 5);
  const workload = Number(surveyData.academic_workload ?? 5);

  const sleepNorm = Math.min(10, Math.max(1, (sleepHours / 8.5) * 10));
  const exerciseNorm = Math.min(10, Math.max(1, (exerciseDays / 5) * 10));
  const socialNorm = Math.min(10, Math.max(1, socialSupport));
  const moodNorm = Math.min(10, Math.max(1, moodEnergy));
  const screenBalanceNorm = Math.min(10, Math.max(1, 10 - (screenHours / 12) * 9));
  const workloadBalanceNorm = Math.min(10, Math.max(1, 11 - workload));

  chartInstances[canvasId] = new Chart(ctx, {
    type: "radar",
    data: {
      labels: [
        "Sleep Health",
        "Physical Vitality",
        "Social Support",
        "Mood & Energy",
        "Digital Balance",
        "Workload Margin",
      ],
      datasets: [
        {
          label: "Equilibrium Score",
          data: [
            Math.round(sleepNorm),
            Math.round(exerciseNorm),
            Math.round(socialNorm),
            Math.round(moodNorm),
            Math.round(screenBalanceNorm),
            Math.round(workloadBalanceNorm),
          ],
          backgroundColor: "rgba(47, 93, 74, 0.22)",
          borderColor: "#2f5d4a",
          pointBackgroundColor: "#2f5d4a",
          pointBorderColor: "#ffffff",
          pointRadius: 4,
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        r: {
          angleLines: { color: "rgba(185, 201, 191, 0.6)" },
          grid: { color: "rgba(213, 226, 218, 0.8)" },
          min: 0,
          max: 10,
          ticks: { display: false, stepSize: 2 },
          pointLabels: {
            font: { family: "Plus Jakarta Sans", size: 11, weight: "600" },
            color: "#2f5d4a",
          },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#14211b",
          callbacks: {
            label: (ctxItem) => `${ctxItem.label}: ${ctxItem.raw}/10`,
          },
        },
      },
    },
  });
}

export function renderCohortChart(canvasId, summary) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  destroyChart(canvasId);

  const low = summary.low_risk_count || 0;
  const mod = summary.moderate_risk_count || 0;
  const high = summary.high_risk_count || 0;

  if (low + mod + high === 0) {
    setChartEmptyState(canvasId, true, "No Assessed Students Yet");
    return;
  }

  setChartEmptyState(canvasId, false);
  const ctx = canvas.getContext("2d");

  chartInstances[canvasId] = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: ["Balanced (Low)", "Watchlist (Moderate)", "Triage (High)"],
      datasets: [
        {
          data: [low, mod, high],
          backgroundColor: ["#2f5d4a", "#e59a3a", "#c52222"],
          borderWidth: 3,
          borderColor: "#ffffff",
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            boxWidth: 10,
            usePointStyle: true,
            padding: 14,
            font: { family: "Plus Jakarta Sans", size: 11, weight: "600" },
            color: "#43544c",
          },
        },
      },
    },
  });
}

export function renderDepartmentChart(canvasId, departmentBreakdown) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  destroyChart(canvasId);

  const entries = Object.entries(departmentBreakdown || {});
  if (entries.length === 0) {
    setChartEmptyState(canvasId, true, "No Department Analytics Yet");
    return;
  }

  setChartEmptyState(canvasId, false);
  const ctx = canvas.getContext("2d");

  const labels = entries.map(([dept]) =>
    dept.length > 18 ? dept.slice(0, 16) + "…" : dept
  );
  const lowVals = entries.map(([, stats]) => stats.low_risk || 0);
  const modVals = entries.map(([, stats]) => stats.moderate_risk || 0);
  const highVals = entries.map(([, stats]) => stats.high_risk || 0);

  chartInstances[canvasId] = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [
        { label: "Low Risk", data: lowVals, backgroundColor: "#2f5d4a", borderRadius: 4 },
        { label: "Moderate Risk", data: modVals, backgroundColor: "#e59a3a", borderRadius: 4 },
        { label: "High Risk", data: highVals, backgroundColor: "#c52222", borderRadius: 4 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { size: 10 } } },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { stepSize: 1, precision: 0, font: { size: 10 } },
          grid: { color: "rgba(213, 226, 218, 0.7)" },
        },
      },
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            boxWidth: 10,
            usePointStyle: true,
            font: { family: "Plus Jakarta Sans", size: 11, weight: "600" },
          },
        },
      },
    },
  });
}

export function renderBenchmarkChart(canvasId, benchmarkData) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  destroyChart(canvasId);

  if (!benchmarkData || !benchmarkData.models_benchmark) return;
  const ctx = canvas.getContext("2d");

  const models = Object.keys(benchmarkData.models_benchmark);
  const accuracies = models.map((m) =>
    Number((benchmarkData.models_benchmark[m].accuracy * 100).toFixed(1))
  );
  const f1Scores = models.map((m) =>
    Number((benchmarkData.models_benchmark[m].f1_weighted * 100).toFixed(1))
  );

  chartInstances[canvasId] = new Chart(ctx, {
    type: "bar",
    data: {
      labels: models,
      datasets: [
        { label: "Accuracy (%)", data: accuracies, backgroundColor: "#2f5d4a", borderRadius: 6 },
        { label: "Weighted F1 (%)", data: f1Scores, backgroundColor: "#545582", borderRadius: 6 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          min: 65,
          max: 100,
          ticks: { callback: (val) => `${val}%`, font: { size: 10 } },
          grid: { color: "#e3ede7" },
        },
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
      },
      plugins: {
        legend: { position: "top", labels: { font: { size: 11 } } },
      },
    },
  });
}
