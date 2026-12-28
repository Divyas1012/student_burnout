/**
 * navigation.js
 * Multi-page SPA Router, Role-Based Navigation Guard,
 * Desktop & Mobile Bottom Navigation, and Back-to-Top Controls.
 */

import { state } from "./state.js";
import { openCrisisModal } from "./modals.js";

const VALID_PAGES = [
  "dashboard",
  "wellbeing",
  "survey",
  "spikes",
  "care",
  "profile",
  "messages",
  "announcements",
  "followups",
  "counselor",
];

let pageHooks = {
  onDashboard: null,
  onWellbeing: null,
  onSurvey: null,
  onSpikes: null,
  onProfile: null,
  onMessages: null,
  onAnnouncements: null,
  onFollowups: null,
  onCounselor: null,
};

export function registerNavigationHooks(hooks) {
  pageHooks = { ...pageHooks, ...hooks };
}

export function navigateToPage(targetPage) {
  if (!targetPage) return;

  let pageId = String(targetPage).replace(/^#/, "").replace(/^page-/, "").trim().toLowerCase();
  const openProgressSubtab = pageId === "wellbeing";
  if (pageId === "wellbeing" || pageId === "pulse") pageId = "survey";
  if (pageId === "crisis") pageId = "care";
  if (!VALID_PAGES.includes(pageId)) {
    pageId = "dashboard";
  }

  const isCounselor = ["counselor", "admin"].includes(state.authenticatedUser?.role);
  if (pageId === "counselor" && !isCounselor) {
    pageId = "dashboard";
  } else if (isCounselor && !["counselor", "profile", "care"].includes(pageId)) {
    pageId = "counselor";
  }

  state.activePage = pageId;

  document.querySelectorAll(".app-page").forEach((p) => p.classList.add("hidden"));
  const activePage = document.getElementById(`page-${pageId}`);
  if (activePage) activePage.classList.remove("hidden");

  // Update Desktop Header Nav Tab Links
  const activeTabClasses = ["bg-primary", "text-white", "font-semibold", "shadow-sm"];
  const inactiveTabClasses = ["text-on-surface-variant", "hover:bg-surface-container-high", "hover:text-on-surface"];

  document.querySelectorAll(".nav-tab-link").forEach((tab) => {
    const tabTarget = tab.dataset.page;
    if (tabTarget === pageId) {
      tab.classList.add(...activeTabClasses);
      tab.classList.remove(...inactiveTabClasses);
    } else {
      tab.classList.remove(...activeTabClasses);
      tab.classList.add(...inactiveTabClasses);
    }
  });

  if (pageId === "survey") {
    const targetTab = openProgressSubtab ? "progress" : "submit";
    document.querySelectorAll(".wb-subtab-btn").forEach((b) => {
      const active = b.dataset.tab === targetTab;
      b.classList.toggle("bg-primary", active);
      b.classList.toggle("text-white", active);
      b.classList.toggle("bg-surface-container-high", !active);
      b.classList.toggle("text-on-surface-variant", !active);
    });
    document.getElementById("wb-panel-submit")?.classList.toggle("hidden", targetTab !== "submit");
    document.getElementById("wb-panel-progress")?.classList.toggle("hidden", targetTab !== "progress");
  }

  // Update Mobile Bottom Nav Buttons
  const moreMenuPages = ["spikes", "announcements", "followups", "profile"];
  document.querySelectorAll("#mobile-bottom-nav .mob-nav-btn").forEach((btn) => {
    const btnTarget = btn.dataset.page;
    const isCare = btn.id === "mob-nav-care";
    const isMore = btn.id === "mob-nav-more";
    const isActive =
      btnTarget === pageId ||
      (isCounselor && pageId === "counselor" && btn.id === "mob-nav-home") ||
      (isMore && moreMenuPages.includes(pageId));

    btn.classList.remove("bg-primary-fixed/50", "bg-rose-100", "text-primary", "text-rose-800");
    if (isActive) {
      btn.classList.add(isCare ? "bg-rose-100" : "bg-primary-fixed/50");
      btn.classList.add(isCare ? "text-rose-800" : "text-primary");
    }
  });

  // Update Mobile More Drawer Active Page Tile
  document.querySelectorAll(".mob-drawer-page-btn").forEach((tile) => {
    const active = tile.dataset.mobPage === pageId;
    tile.classList.toggle("ring-2", active);
    tile.classList.toggle("ring-primary", active);
    tile.classList.toggle("bg-primary-fixed/60", active);
  });

  window.scrollTo({ top: 0, behavior: "instant" });

  if (window.location.hash !== `#${pageId}`) {
    history.replaceState(null, "", `#${pageId}`);
  }

  const studentSelectorWrap = document.getElementById("student-selector-wrapper");
  if (pageId === "counselor") {
    state.currentRole = "counselor";
    studentSelectorWrap?.classList.add("hidden");
    if (typeof pageHooks.onCounselor === "function") pageHooks.onCounselor();
  } else {
    if (typeof pageHooks.onLeaveCounselor === "function") pageHooks.onLeaveCounselor();
    state.currentRole = isCounselor ? state.currentRole : "student";
    if (isCounselor && ["dashboard", "wellbeing", "survey", "spikes"].includes(pageId)) {
      studentSelectorWrap?.classList.remove("hidden");
    } else {
      studentSelectorWrap?.classList.add("hidden");
    }

    if (pageId === "dashboard" && typeof pageHooks.onDashboard === "function") {
      pageHooks.onDashboard();
    } else if (pageId === "wellbeing" && typeof pageHooks.onWellbeing === "function") {
      pageHooks.onWellbeing();
    } else if (pageId === "survey" && typeof pageHooks.onSurvey === "function") {
      pageHooks.onSurvey();
    } else if (pageId === "spikes" && typeof pageHooks.onSpikes === "function") {
      pageHooks.onSpikes();
    } else if (pageId === "profile" && typeof pageHooks.onProfile === "function") {
      pageHooks.onProfile();
    } else if (pageId === "messages" && typeof pageHooks.onMessages === "function") {
      pageHooks.onMessages();
    } else if (pageId === "announcements" && typeof pageHooks.onAnnouncements === "function") {
      pageHooks.onAnnouncements();
    } else if (pageId === "followups" && typeof pageHooks.onFollowups === "function") {
      pageHooks.onFollowups();
    }
  }

  setTimeout(() => {
    window.dispatchEvent(new Event("resize"));
  }, 60);
}

export function initNavigation() {
  document.querySelectorAll(".nav-tab-link").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      navigateToPage(link.dataset.page || "dashboard");
    });
  });

  // Back to Top Scroll Button (auto-hides while editing form fields so mobile inputs stay unobstructed)
  const backToTopBtn = document.getElementById("btn-back-to-top");
  const updateBackToTopVisibility = () => {
    if (!backToTopBtn) return;
    const activeTag = document.activeElement?.tagName;
    const isEditingField = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
    if (window.scrollY > 360 && !isEditingField) {
      backToTopBtn.classList.remove("opacity-0", "translate-y-3", "pointer-events-none");
      backToTopBtn.classList.add("opacity-100", "translate-y-0", "pointer-events-auto");
    } else {
      backToTopBtn.classList.add("opacity-0", "translate-y-3", "pointer-events-none");
      backToTopBtn.classList.remove("opacity-100", "translate-y-0", "pointer-events-auto");
    }
  };
  window.addEventListener("scroll", updateBackToTopVisibility, { passive: true });
  document.addEventListener("focusin", updateBackToTopVisibility, { passive: true });
  document.addEventListener("focusout", () => setTimeout(updateBackToTopVisibility, 80), { passive: true });

  backToTopBtn?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  const moreDrawer = document.getElementById("mobile-more-drawer");
  const appHamburgerBtn = document.getElementById("app-hamburger-btn");
  const setDrawerExpanded = (open) => {
    appHamburgerBtn?.setAttribute("aria-expanded", open ? "true" : "false");
  };
  const openMoreDrawer = () => {
    moreDrawer?.classList.remove("hidden");
    setDrawerExpanded(true);
  };
  const closeMoreDrawer = () => {
    moreDrawer?.classList.add("hidden");
    setDrawerExpanded(false);
  };
  const toggleMoreDrawer = () => {
    if (!moreDrawer) return;
    if (moreDrawer.classList.contains("hidden")) openMoreDrawer();
    else closeMoreDrawer();
  };

  appHamburgerBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    toggleMoreDrawer();
  });

  // Mobile Bottom Navigation
  document.querySelectorAll("#mobile-bottom-nav .mob-nav-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const isStaff = ["counselor", "admin"].includes(state.authenticatedUser?.role);

      if (btn.id === "mob-nav-more") {
        toggleMoreDrawer();
        return;
      }

      closeMoreDrawer();

      if (btn.id === "mob-nav-crisis") {
        openCrisisModal();
        return;
      }

      if (isStaff && btn.id === "mob-nav-home") {
        navigateToPage("counselor");
        return;
      }

      navigateToPage(btn.dataset.page || "dashboard");
    });
  });

  document.getElementById("mob-more-close")?.addEventListener("click", closeMoreDrawer);
  moreDrawer?.addEventListener("click", (e) => {
    if (e.target === moreDrawer) closeMoreDrawer();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && moreDrawer && !moreDrawer.classList.contains("hidden")) {
      closeMoreDrawer();
    }
  });
  document.querySelectorAll(".mob-drawer-page-btn").forEach((tile) => {
    tile.addEventListener("click", () => {
      closeMoreDrawer();
      navigateToPage(tile.dataset.mobPage || "dashboard");
    });
  });

  window.addEventListener("hashchange", () => {
    if (!state.authenticatedUser) return;
    const hash = window.location.hash.replace("#", "");
    if (VALID_PAGES.includes(hash)) {
      navigateToPage(hash);
    }
  });

  window.navigateToPage = navigateToPage;
}
