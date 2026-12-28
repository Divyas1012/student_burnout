/**
 * auth.js
 * Landing Page Authentication, Registration, Demo Evaluation Login,
 * Role-Specific UI Updating, and Logout.
 */

import { API } from "./api.js";
import { navigateToPage } from "./navigation.js";
import { startNotificationsPolling, stopNotificationsPolling } from "./notifications.js";
import { clearAuthSession, saveAuthSession, state } from "./state.js";
import { openInfoModal, showToast } from "./ui.js";

let authHooks = {
  onLoadStudentDashboard: null,
};

export function registerAuthHooks(hooks) {
  authHooks = { ...authHooks, ...hooks };
}

export function showLandingPage() {
  document.getElementById("landing-page-view")?.classList.remove("hidden");
  document.getElementById("app-dashboard-view")?.classList.add("hidden");
  document.getElementById("mobile-bottom-nav")?.classList.add("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

export function showDashboardShell() {
  document.getElementById("landing-page-view")?.classList.add("hidden");
  document.getElementById("app-dashboard-view")?.classList.remove("hidden");
  document.getElementById("mobile-bottom-nav")?.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

export function updateAuthUI() {
  const initialsEl = document.getElementById("nav-user-initials");
  const nameEl = document.getElementById("nav-user-name");
  const roleBadge = document.getElementById("nav-user-role-badge");
  const navCounselor = document.getElementById("nav-counselor-portal");
  const navStudent = document.getElementById("nav-student-dashboard");
  const navTrends = document.getElementById("nav-burnout-trends");
  const navPulse = document.getElementById("nav-wellbeing-report");
  const navSpikes = document.getElementById("nav-pressure-spikes");
  const navMessages = document.getElementById("nav-messages");
  const navAnnouncements = document.getElementById("nav-announcements");
  const navFollowups = document.getElementById("nav-followups");
  const studentSelectorWrap = document.getElementById("student-selector-wrapper");
  const statusText = document.getElementById("nav-status-text");

  const role = state.authenticatedUser?.role || "student";
  const isStaff = role === "counselor" || role === "admin";
  const isAdmin = role === "admin";

  if (state.authenticatedUser) {
    const name = state.authenticatedUser.name || "User";
    const initials = name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    if (initialsEl) initialsEl.textContent = initials || "MP";
    if (nameEl) nameEl.textContent = name;
    if (roleBadge) {
      roleBadge.textContent = isAdmin ? "Administrator" : isStaff ? "Counselor" : "Student";
      roleBadge.className = isStaff
        ? "inline-block px-2 py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed text-[9px] font-bold uppercase shrink-0"
        : "inline-block px-2 py-0.5 rounded-full bg-primary-fixed text-on-primary-fixed text-[9px] font-bold uppercase shrink-0";
    }
  }

  if (isStaff) {
    if (navCounselor) {
      navCounselor.classList.remove("hidden");
      navCounselor.textContent = isAdmin ? "Admin Oversight" : "Counselor Portal";
    }
    document.querySelectorAll(".admin-only-counselor-control").forEach((el) => {
      el.classList.toggle("hidden", !isAdmin);
    });
    document.querySelectorAll(".staff-only-setting-card").forEach((el) => {
      el.classList.remove("hidden");
    });
    if (navStudent) navStudent.classList.add("hidden");
    if (navPulse) navPulse.classList.add("hidden");
    if (navTrends) navTrends.classList.add("hidden");
    if (navSpikes) navSpikes.classList.add("hidden");
    if (navMessages) navMessages.classList.add("hidden");
    if (navAnnouncements) navAnnouncements.classList.add("hidden");
    if (navFollowups) navFollowups.classList.add("hidden");
    if (studentSelectorWrap) studentSelectorWrap.classList.add("hidden");
    if (statusText) statusText.textContent = isAdmin ? "Admin Oversight" : "Counselor Oversight";
  } else {
    if (navCounselor) navCounselor.classList.add("hidden");
    if (navStudent) {
      navStudent.classList.remove("hidden");
      navStudent.textContent = "Dashboard";
    }
    if (navPulse) navPulse.classList.add("hidden");
    if (navTrends) {
      navTrends.classList.remove("hidden");
      navTrends.textContent = "Wellbeing & AI";
    }
    if (navSpikes) navSpikes.classList.remove("hidden");
    if (navMessages) navMessages.classList.remove("hidden");
    if (navAnnouncements) navAnnouncements.classList.remove("hidden");
    if (navFollowups) navFollowups.classList.remove("hidden");
    if (studentSelectorWrap) studentSelectorWrap.classList.add("hidden");
    if (statusText) statusText.textContent = "Student Portal";
    document.querySelectorAll(".admin-only-counselor-control").forEach((el) => {
      el.classList.add("hidden");
    });
    document.querySelectorAll(".staff-only-setting-card").forEach((el) => {
      el.classList.add("hidden");
    });
  }

  // Mobile Bottom Nav & Menu Drawer Customization
  const mobHomeText = document.querySelector("#mob-nav-home span.mob-nav-label");
  const mobDrawerStaffLabel = document.getElementById("mob-menu-staff-home-label");
  const mobSurveyBtn = document.getElementById("mob-nav-survey");
  const mobMessagesBtn = document.getElementById("mob-nav-messages");
  const mobStudentGrid = document.getElementById("mob-menu-student-grid");
  const mobStaffGrid = document.getElementById("mob-menu-staff-grid");

  if (isStaff) {
    if (mobHomeText) mobHomeText.textContent = "Portal";
    if (mobDrawerStaffLabel) mobDrawerStaffLabel.textContent = isAdmin ? "Admin Oversight" : "Counselor Portal";
    mobSurveyBtn?.classList.add("hidden");
    mobMessagesBtn?.classList.add("hidden");
    mobStudentGrid?.classList.add("hidden");
    mobStaffGrid?.classList.remove("hidden");
  } else {
    if (mobHomeText) mobHomeText.textContent = "Home";
    mobSurveyBtn?.classList.remove("hidden");
    mobMessagesBtn?.classList.remove("hidden");
    mobStudentGrid?.classList.remove("hidden");
    mobStaffGrid?.classList.add("hidden");
  }
}

export function resetWorkspaceUI() {
  const clearHtml = (id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = "";
  };
  const setText = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  const addHidden = (id) => {
    document.getElementById(id)?.classList.add("hidden");
  };

  // Reset forms and range sliders cleanly so a previous account's inputs never carry over
  const surveyForm = document.getElementById("survey-form");
  if (surveyForm) {
    surveyForm.reset();
    surveyForm.querySelectorAll("input[type=range]").forEach((slider) => {
      slider.value = slider.defaultValue;
      const valDisplay = document.getElementById(`${slider.id}-val`);
      if (valDisplay) {
        let suffix = "";
        if (slider.id.includes("hours") || slider.id.includes("screen")) suffix = " hrs";
        else if (slider.id.includes("attendance")) suffix = "%";
        else if (slider.id.includes("days") || slider.id.includes("exercise")) suffix = " days";
        valDisplay.textContent = `${slider.value}${suffix}`;
      }
    });
  }
  document.getElementById("wellbeing-report-form")?.reset();
  document.getElementById("support-request-form")?.reset();
  document.getElementById("student-chat-form")?.reset();
  document.getElementById("profile-update-form")?.reset();

  // Clear student UI panels
  addHidden("survey-results-section");
  addHidden("survey-first-time-banner");
  addHidden("wb-comparison-panel");
  addHidden("nav-notif-badge");
  [
    "survey-submission-feedback",
    "survey-recs-container",
    "recommendations-container",
    "student-history-tbody",
    "wb-history-list",
    "wb-support-requests-list",
    "student-chat-messages",
    "student-announcements-list",
    "student-followups-list",
    "spikes-events-list",
    "notifications-list",
    // Counselor/Admin UI panels
    "roster-table-body",
    "alerts-table-body",
    "attention-students-list",
    "live-activity-feed",
    "counselor-kpi-detail-body",
    "admin-counselor-cards-list",
    "admin-counselor-drawer-students",
    "my-students-grid",
    "counselor-msg-threads",
    "counselor-chat-messages",
  ].forEach(clearHtml);

  addHidden("counselor-kpi-detail-panel");
  addHidden("admin-counselor-detail-drawer");
  setText("hero-student-meta", "");
  setText("hero-battery-score", "—% (Pending Survey)");
  setText("hero-assigned-counselor", "Counselor Allocation: Pending Assignment");
  setText("nav-status-text", "Awaiting Survey");
}

export async function hydrateAuthenticatedSession(initialHash = "") {
  resetWorkspaceUI();
  showDashboardShell();
  updateAuthUI();

  const user = state.authenticatedUser;
  if (!user) {
    showLandingPage();
    return;
  }

  startNotificationsPolling();

  if (user.role === "counselor" || user.role === "admin") {
    try {
      const students = await API.getStudentsRoster("ALL", "");
      state.students = students.map((s) => ({ ...s, student_id: s.id }));
      populateStudentSelector(state.students);
    } catch (err) {
      console.warn("Unable to load student selector:", err);
    }

    if (initialHash && ["counselor", "profile", "care"].includes(initialHash)) {
      navigateToPage(initialHash);
    } else {
      navigateToPage("counselor");
    }
    return;
  }

  // Student session
  if (user.student_id) {
    state.currentStudentId = user.student_id;
    state.currentStudentProfile = user;

    if (
      initialHash &&
      ["dashboard", "wellbeing", "survey", "spikes", "care", "profile", "messages", "announcements", "followups"].includes(initialHash)
    ) {
      navigateToPage(initialHash);
      return;
    }

    try {
      const history = await API.getSurveyHistory(user.student_id);
      if (!history || history.length === 0) {
        navigateToPage("survey");
        document.getElementById("survey-first-time-banner")?.classList.remove("hidden");
        showToast("Welcome! Complete your initial assessment to calibrate your dashboard.");
      } else {
        navigateToPage("dashboard");
      }
    } catch {
      navigateToPage("dashboard");
    }
  }
}

function populateStudentSelector(students) {
  const studentSelect = document.getElementById("student-selector");
  if (!studentSelect) return;
  studentSelect.innerHTML = "";

  students.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s.student_id || s.id;
    opt.textContent = `${s.name} (${s.student_id_number})`;
    studentSelect.appendChild(opt);
  });

  if (students.length > 0 && !state.currentStudentId) {
    state.currentStudentId = students[0].student_id || students[0].id;
    state.currentStudentProfile = students[0];
    studentSelect.value = state.currentStudentId;
  }
}

export function handleLogout(reasonMessage = null) {
  stopNotificationsPolling();
  clearAuthSession();
  resetWorkspaceUI();
  showLandingPage();
  if (reasonMessage) {
    showToast(reasonMessage, "warning");
  }
}

export function initLandingPageListeners() {
  const tabLogin = document.getElementById("landing-tab-login");
  const tabRegister = document.getElementById("landing-tab-register");
  const formLogin = document.getElementById("landing-form-login");
  const formRegister = document.getElementById("landing-form-register");
  const cardTitle = document.getElementById("landing-auth-card-title");
  const toggleAuthLink = document.getElementById("landing-btn-toggle-auth");
  const toggleAuthPrompt = document.getElementById("landing-auth-switch-prompt");
  const roleBtnStudent = document.getElementById("landing-role-student");
  const roleBtnCounselor = document.getElementById("landing-role-counselor");
  const regStudentFields = document.getElementById("landing-reg-student-fields");
  const regBtn = document.getElementById("landing-btn-register");
  const toggleLoginPwd = document.getElementById("landing-toggle-pwd");
  const loginPassword = document.getElementById("landing-login-password");
  const navLoginBtn = document.getElementById("landing-nav-login-btn");
  const heroCta = document.getElementById("landing-hero-cta");

  let authMode = "login";
  let registerRole = "student";

  const setAuthMode = (mode) => {
    authMode = mode;
    clearLandingAlerts();
    if (mode === "login") {
      tabLogin?.classList.add("bg-primary", "text-white", "shadow-sm");
      tabLogin?.classList.remove("text-on-surface-variant");
      tabRegister?.classList.remove("bg-primary", "text-white", "shadow-sm");
      tabRegister?.classList.add("text-on-surface-variant");
      formLogin?.classList.remove("hidden");
      formRegister?.classList.add("hidden");
      if (cardTitle) cardTitle.textContent = "Portal Sign In";
      if (toggleAuthPrompt) toggleAuthPrompt.textContent = "Don't have an account?";
      if (toggleAuthLink) toggleAuthLink.textContent = "Create an account";
    } else {
      tabRegister?.classList.add("bg-primary", "text-white", "shadow-sm");
      tabRegister?.classList.remove("text-on-surface-variant");
      tabLogin?.classList.remove("bg-primary", "text-white", "shadow-sm");
      tabLogin?.classList.add("text-on-surface-variant");
      formRegister?.classList.remove("hidden");
      formLogin?.classList.add("hidden");
      if (cardTitle) {
        cardTitle.textContent =
          registerRole === "counselor"
            ? "Create Counselor Account"
            : "Create Student Account";
      }
      if (toggleAuthPrompt) toggleAuthPrompt.textContent = "Already have an account?";
      if (toggleAuthLink) toggleAuthLink.textContent = "Sign In";
    }
  };

  tabLogin?.addEventListener("click", () => setAuthMode("login"));
  tabRegister?.addEventListener("click", () => setAuthMode("register"));
  toggleAuthLink?.addEventListener("click", () => setAuthMode(authMode === "login" ? "register" : "login"));

  const scrollToAuth = () => {
    const card = document.getElementById("landing-auth-card");
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => document.getElementById("landing-login-email")?.focus(), 350);
    }
  };
  navLoginBtn?.addEventListener("click", scrollToAuth);
  heroCta?.addEventListener("click", scrollToAuth);

  // Landing Responsive Hamburger Menu Toggle (< 1024px)
  const landingHamburgerBtn = document.getElementById("landing-hamburger-btn");
  const landingMobileMenu = document.getElementById("landing-mobile-menu");
  const closeLandingMenu = () => {
    landingMobileMenu?.classList.add("hidden");
    landingHamburgerBtn?.setAttribute("aria-expanded", "false");
  };
  landingHamburgerBtn?.addEventListener("click", () => {
    if (!landingMobileMenu) return;
    const isHidden = landingMobileMenu.classList.contains("hidden");
    landingMobileMenu.classList.toggle("hidden", !isHidden);
    landingHamburgerBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
  });
  landingMobileMenu?.querySelectorAll(".landing-mobile-nav-link").forEach((el) => {
    el.addEventListener("click", closeLandingMenu);
  });
  landingMobileMenu?.querySelectorAll(".landing-mobile-action-signin").forEach((el) => {
    el.addEventListener("click", () => {
      closeLandingMenu();
      scrollToAuth();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && landingMobileMenu && !landingMobileMenu.classList.contains("hidden")) {
      closeLandingMenu();
    }
  });

  const setRegisterRole = (targetRole) => {
    registerRole = targetRole === "counselor" ? "counselor" : "student";
    const activeCls = "landing-role-btn py-2 px-2.5 rounded-lg text-xs font-semibold border-2 border-primary bg-primary-fixed/40 text-primary transition flex items-center justify-center gap-1.5";
    const idleCls = "landing-role-btn py-2 px-2.5 rounded-lg text-xs font-semibold border border-outline-variant/40 bg-surface-container hover:bg-surface-container-high text-on-surface-variant transition flex items-center justify-center gap-1.5";
    if (roleBtnStudent) roleBtnStudent.className = registerRole === "student" ? activeCls : idleCls;
    if (roleBtnCounselor) roleBtnCounselor.className = registerRole === "counselor" ? activeCls : idleCls;
    regStudentFields?.classList.toggle("hidden", registerRole !== "student");
    const labelMap = {
      student: "Create Student Account",
      counselor: "Create Counselor Account",
    };
    if (cardTitle && authMode === "register") cardTitle.textContent = labelMap[registerRole];
    if (regBtn) regBtn.innerHTML = `<span class="material-symbols-outlined text-base">person_add</span><span>${labelMap[registerRole]}</span>`;
  };

  roleBtnStudent?.addEventListener("click", () => setRegisterRole("student"));
  roleBtnCounselor?.addEventListener("click", () => setRegisterRole("counselor"));

  toggleLoginPwd?.addEventListener("click", () => {
    if (!loginPassword) return;
    const isPwd = loginPassword.type === "password";
    loginPassword.type = isPwd ? "text" : "password";
    toggleLoginPwd.textContent = isPwd ? "visibility_off" : "visibility";
  });

  formLogin?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("landing-login-email")?.value.trim() || "";
    const password = document.getElementById("landing-login-password")?.value || "";
    await executeLogin(email, password);
  });

  formRegister?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearLandingAlerts();

    const name = document.getElementById("landing-reg-name")?.value.trim() || "";
    const email = document.getElementById("landing-reg-email")?.value.trim() || "";
    const password = document.getElementById("landing-reg-password")?.value || "";

    const payload = { name, email, password, role: registerRole };
    if (registerRole === "student") {
      const sid = document.getElementById("landing-reg-id")?.value.trim();
      const dept = document.getElementById("landing-reg-dept")?.value.trim();
      const yr = parseInt(document.getElementById("landing-reg-year")?.value || "3", 10);
      const sem = parseInt(document.getElementById("landing-reg-semester")?.value || String(yr * 2 - 1), 10);
      const phone = document.getElementById("landing-reg-phone")?.value.trim();
      const parentContact = document.getElementById("landing-reg-parent-contact")?.value.trim();
      if (sid) payload.student_id_number = sid;
      if (dept) payload.department = dept;
      payload.year_of_study = yr;
      payload.semester = sem;
      if (phone) payload.phone = phone;
      if (parentContact) payload.parent_contact = parentContact;
    }

    if (regBtn) {
      regBtn.disabled = true;
      regBtn.innerHTML = `<span class="material-symbols-outlined text-base animate-spin">refresh</span><span>Creating Account...</span>`;
    }

    try {
      clearAuthSession();
      const res = await API.register(payload);
      saveAuthSession(res.access_token, res.user);
      showLandingSuccess("Account created! Opening your workspace...");
      setTimeout(() => hydrateAuthenticatedSession(), 450);
    } catch (err) {
      showLandingError(err.message || "Registration failed. Please verify your inputs.");
    } finally {
      if (regBtn) {
        regBtn.disabled = false;
        const label =
          registerRole === "counselor"
            ? "Create Counselor Account"
            : "Create Student Account";
        regBtn.innerHTML = `<span class="material-symbols-outlined text-base">person_add</span><span>${label}</span>`;
      }
    }
  });

  // Bind disclosure links in footer (replaces native alert())
  document.querySelectorAll("[data-info-title]").forEach((el) => {
    el.addEventListener("click", () => {
      openInfoModal(el.dataset.infoTitle, el.dataset.infoBody, el.dataset.infoBadge || "Policy & Safeguards");
    });
  });

  // Student selector dropdown for Counselors auditing Student View
  const studentSelector = document.getElementById("student-selector");
  studentSelector?.addEventListener("change", (e) => {
    state.currentStudentId = parseInt(e.target.value, 10);
    state.currentStudentProfile = state.students.find(
      (s) => (s.student_id || s.id) === state.currentStudentId
    );
    if (typeof authHooks.onLoadStudentDashboard === "function") {
      authHooks.onLoadStudentDashboard();
    }
  });
}

async function executeLogin(email, password) {
  clearLandingAlerts();
  const submitBtn = document.getElementById("landing-btn-login");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="material-symbols-outlined text-base animate-spin">refresh</span><span>Signing In...</span>`;
  }

  try {
    clearAuthSession();
    const res = await API.login(email, password);
    saveAuthSession(res.access_token, res.user);
    showLandingSuccess(`Welcome back, ${res.user.name}! Loading dashboard...`);
    setTimeout(() => hydrateAuthenticatedSession(), 350);
  } catch (err) {
    showLandingError(err.message || "Invalid email or password.");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<span class="material-symbols-outlined text-base">login</span><span>Sign In to Dashboard</span>`;
    }
  }
}

function showLandingError(msg) {
  const banner = document.getElementById("landing-auth-error");
  const text = document.getElementById("landing-auth-error-text");
  if (banner && text) {
    text.textContent = msg;
    banner.classList.remove("hidden");
    document.getElementById("landing-auth-success")?.classList.add("hidden");
  }
}

function showLandingSuccess(msg) {
  const banner = document.getElementById("landing-auth-success");
  const text = document.getElementById("landing-auth-success-text");
  if (banner && text) {
    text.textContent = msg;
    banner.classList.remove("hidden");
    document.getElementById("landing-auth-error")?.classList.add("hidden");
  }
}

function clearLandingAlerts() {
  document.getElementById("landing-auth-error")?.classList.add("hidden");
  document.getElementById("landing-auth-success")?.classList.add("hidden");
}
