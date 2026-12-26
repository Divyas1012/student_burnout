/**
 * ui.js
 * Shared UI helpers: HTML escaping, toast notifications, inline alerts,
 * formatting, and accessible modal helpers.
 */

export function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  return String(text).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  }[m]));
}

export function debounce(func, wait = 250) {
  let timeout;
  return function (...args) {
    clearTimeout(timeout);
    timeout = setTimeout(() => func.apply(this, args), wait);
  };
}

export function formatShortDate(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDateTime(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getGreetingPrefix() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function showToast(message, variant = "success") {
  let toast = document.getElementById("mindpulse-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "mindpulse-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }

  const variantClasses =
    variant === "error"
      ? "bg-rose-700 text-white"
      : variant === "warning"
      ? "bg-amber-700 text-white"
      : "bg-primary text-white";

  const icon =
    variant === "error"
      ? "error"
      : variant === "warning"
      ? "warning"
      : "check_circle";

  toast.className = `fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 px-4 py-3 rounded-full ${variantClasses} text-xs font-semibold shadow-lg flex items-center gap-2 transition-all duration-300 max-w-sm no-print`;
  toast.innerHTML = `<span class="material-symbols-outlined text-base shrink-0">${icon}</span><span>${escapeHtml(message)}</span>`;

  clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(() => {
    toast.classList.add("opacity-0", "translate-y-4", "pointer-events-none");
  }, 4000);
}

export function openInfoModal(title, body, badgeText = "Information") {
  const modal = document.getElementById("info-modal");
  if (!modal) return;
  const titleEl = document.getElementById("info-modal-title");
  const bodyEl = document.getElementById("info-modal-body");
  const badgeEl = document.getElementById("info-modal-badge");
  if (titleEl) titleEl.textContent = title;
  if (bodyEl) bodyEl.textContent = body;
  if (badgeEl) badgeEl.textContent = badgeText;
  modal.classList.remove("hidden");
}

export function showUnassignedCounselorPopup() {
  openInfoModal(
    "Counselor Not Assigned",
    "You are not able to send this message because you are not assigned to any counselor. Please wait until a counselor claims or is assigned to your account.",
    "Assignment Required"
  );
}

export function closeAllModals() {
  document.querySelectorAll(".modal-container").forEach((m) => {
    m.classList.add("hidden");
  });
}

export function setChartEmptyState(canvasId, isEmpty, emptyTitle = "No Assessment Data Yet") {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const container = canvas.parentElement;
  if (!container) return;

  let emptyOverlay = container.querySelector(".mp-chart-empty");
  if (isEmpty) {
    canvas.classList.add("hidden");
    if (!emptyOverlay) {
      emptyOverlay = document.createElement("div");
      emptyOverlay.className = "mp-chart-empty mp-empty-state h-full w-full";
      emptyOverlay.innerHTML = `
        <span class="material-symbols-outlined text-3xl text-primary/60">monitoring</span>
        <p class="text-xs font-semibold text-on-surface">${escapeHtml(emptyTitle)}</p>
        <p class="text-[11px] text-on-surface-variant max-w-xs">Submit a 60s Daily Pulse or 10-Factor AI Survey to generate genuine telemetry.</p>
      `;
      container.appendChild(emptyOverlay);
    }
    emptyOverlay.classList.remove("hidden");
  } else {
    canvas.classList.remove("hidden");
    if (emptyOverlay) emptyOverlay.classList.add("hidden");
  }
}

export function renderSubmissionFeedbackHtml(feedback) {
  if (!feedback) return "";
  const improveList = feedback.areas_to_improve || [];
  const perfectList = feedback.perfect_areas || [];

  const improveItemsHtml =
    improveList.length === 0
      ? `<p class="text-xs text-on-surface-variant italic">Nothing to improve right now — all submitted indicators are in the healthy target zone!</p>`
      : improveList
          .map((item) => {
            const isHigh = item.priority === "High";
            const badgeClass = isHigh ? "mp-badge-high" : "mp-badge-moderate";
            return `
              <div class="p-3 rounded-xl bg-white border border-outline-variant/40 space-y-1.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="font-bold text-xs text-on-surface">${escapeHtml(item.factor)}</span>
                  <span class="mp-badge ${badgeClass}">${escapeHtml(isHigh ? "High Priority" : "Improve")}</span>
                </div>
                <div class="text-[11px] text-on-surface-variant flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>Submitted: <strong class="text-on-surface">${escapeHtml(item.current_value)}</strong></span>
                  <span>Target: <strong class="text-primary">${escapeHtml(item.target_value)}</strong></span>
                </div>
                <p class="text-xs text-on-surface-variant leading-relaxed">${escapeHtml(item.recommendation)}</p>
              </div>`;
          })
          .join("");

  const perfectItemsHtml =
    perfectList.length === 0
      ? `<p class="text-xs text-on-surface-variant italic">No indicators reached the optimal zone yet — start with one small adjustment from the improvement list.</p>`
      : perfectList
          .map(
            (item) => `
              <div class="p-3 rounded-xl bg-white border border-primary/20 space-y-1">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="font-bold text-xs text-on-surface">${escapeHtml(item.factor)}</span>
                  <span class="mp-badge mp-badge-low">Excellent Work</span>
                </div>
                <div class="text-[11px] text-on-surface-variant">
                  Submitted: <strong class="text-primary">${escapeHtml(item.current_value)}</strong>
                  <span class="ml-2 text-on-surface-variant/80">(Target: ${escapeHtml(item.target_value)})</span>
                </div>
                <p class="text-xs text-on-surface-variant leading-relaxed">${escapeHtml(item.message)}</p>
              </div>`
          )
          .join("");

  const ragSources = feedback.rag_sources || [];
  const ragSourcesHtml =
    ragSources.length === 0
      ? ""
      : `
        <div class="p-4 rounded-xl bg-surface-container border border-outline-variant/40 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <h4 class="text-xs font-bold uppercase tracking-wider text-on-surface flex items-center gap-1.5">
              <span class="material-symbols-outlined text-primary text-base">menu_book</span>
              <span>Retrieved Knowledge Sources (RAG Grounding)</span>
            </h4>
            <span class="mp-badge mp-badge-neutral">${ragSources.length} Evidence Citations</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            ${ragSources
              .map(
                (src) => `
                <div class="p-3 rounded-xl bg-white border border-outline-variant/40 space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-xs text-on-surface">
                      <span class="text-primary font-mono">[${escapeHtml(src.id)}]</span> ${escapeHtml(src.title)}
                    </span>
                    <span class="mp-badge mp-badge-info shrink-0">${Math.round(Number(src.relevance_score || 0) * 100)}% match</span>
                  </div>
                  <div class="text-[10px] font-semibold text-secondary">${escapeHtml(src.source)} • ${escapeHtml(src.category)}</div>
                  <p class="text-[11px] text-on-surface-variant leading-relaxed">${escapeHtml(src.excerpt)}</p>
                </div>`
              )
              .join("")}
          </div>
        </div>`;

  const engineLabel = feedback.llm_engine || "MindPulse RAG + Grounded Synthesizer";
  const mainNarrative = feedback.llm_narrative || feedback.summary || "";

  return `
    <div class="space-y-4">
      <div class="p-4 rounded-xl bg-secondary-fixed/50 border border-secondary/20 flex items-start gap-3">
        <span class="material-symbols-outlined text-secondary text-xl shrink-0 mt-0.5">auto_awesome</span>
        <div class="space-y-1.5 min-w-0 flex-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs font-bold uppercase tracking-wider text-secondary">LLM + RAG Recommendation Based on Your Submission</div>
            <span class="mp-badge mp-badge-info">${escapeHtml(engineLabel)}</span>
          </div>
          <p class="text-xs sm:text-sm font-medium text-on-surface leading-relaxed">${escapeHtml(mainNarrative)}</p>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="p-4 rounded-xl bg-tertiary-fixed/50 border border-tertiary/25 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-xs font-bold uppercase tracking-wider text-tertiary flex items-center gap-1.5">
              <span class="material-symbols-outlined text-base">trending_up</span>
              <span>Things You Need to Improve</span>
            </h4>
            <span class="mp-badge mp-badge-moderate">${improveList.length}</span>
          </div>
          ${feedback.improve_highlight ? `<p class="text-[11px] font-medium text-on-surface leading-relaxed">${escapeHtml(feedback.improve_highlight)}</p>` : ""}
          <div class="space-y-2.5">${improveItemsHtml}</div>
        </div>

        <div class="p-4 rounded-xl bg-primary-fixed/40 border border-primary/25 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
              <span class="material-symbols-outlined text-base">verified</span>
              <span>Excellent Work (Keep Going)</span>
            </h4>
            <span class="mp-badge mp-badge-low">${perfectList.length}</span>
          </div>
          ${feedback.excellent_highlight ? `<p class="text-[11px] font-medium text-primary leading-relaxed">${escapeHtml(feedback.excellent_highlight)}</p>` : ""}
          <div class="space-y-2.5">${perfectItemsHtml}</div>
        </div>
      </div>

      ${ragSourcesHtml}
    </div>`;
}

export function renderActionRecommendationsHtml(recommendations) {
  return (recommendations || [])
    .map((r) => {
      const badgeClass = r.priority === "High" ? "mp-badge-high" : "mp-badge-neutral";
      const badgeText = r.priority === "High" ? "High Priority" : r.category;
      const stepsHtml = (r.action_steps || [])
        .map((s) => `<li class="text-xs text-on-surface-variant">• ${escapeHtml(s)}</li>`)
        .join("");
      return `
        <div class="mp-card-subtle p-4 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <h4 class="font-semibold text-on-surface text-xs">${escapeHtml(r.title)}</h4>
            <span class="mp-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
          </div>
          <ul class="space-y-1 mt-1">${stepsHtml}</ul>
        </div>`;
    })
    .join("");
}
