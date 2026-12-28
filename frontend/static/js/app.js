/**
 * app.js
 * Clean application orchestrator initializing modular frontend subsystems.
 */

import { API, syncCloudIfStandalone } from "./api.js";
import {
  initAssignmentListeners,
  loadAllocationSection,
  loadMyStudentsSection,
} from "./assignments.js";
import {
  handleLogout,
  hydrateAuthenticatedSession,
  initLandingPageListeners,
  registerAuthHooks,
  showLandingPage,
} from "./auth.js";
import {
  initCounselorListeners,
  loadCounselorSurveillance,
  registerLiveMonitoringHook,
  stopLiveMonitoringPoll,
} from "./counselorDashboard.js";
import {
  handleClickToCall,
  handleCounselorDeepLink,
  initCounselorConnectListeners,
  initStudentConnectListeners,
  loadCounselorSettingsSection,
  loadStudentAnnouncementsPage,
  loadStudentFollowupsPage,
  loadStudentMessagesPage,
  openCounselorMessageForStudent,
  openFollowupSchedulerForStudent,
} from "./counselorConnect.js";
import {
  initModalListeners,
  openBenchmarkModal,
  openCrisisModal,
  registerModalActionHooks,
} from "./modals.js";
import { initNavigation, registerNavigationHooks } from "./navigation.js";
import {
  initNotifications,
  registerNotificationDeepLinkHandler,
} from "./notifications.js";
import { initPWA } from "./pwa.js";
import { loadAuthSession, state, updateStoredUser } from "./state.js";
import {
  initProfileListeners,
  initSpikesPlanner,
  initSurveyAndPulseListeners,
  loadProfilePage,
  loadStudentDashboard,
  renderSpikesList,
  syncSurveyResultsFromState,
} from "./studentDashboard.js";
import {
  initWellbeingReportsListeners,
  loadCounselorWellbeingDashboard,
  loadDrilldownWellbeingTab,
  loadStudentWellbeingPage,
  registerWellbeingActionHooks,
} from "./wellbeingReports.js";

document.addEventListener("DOMContentLoaded", async () => {
  state.onUnauthorizedCallback = (msg) => handleLogout(msg);

  registerNavigationHooks({
    onDashboard: loadStudentDashboard,
    onWellbeing: loadStudentWellbeingPage,
    onSurvey: async () => {
      await Promise.all([syncSurveyResultsFromState(), loadStudentWellbeingPage()]);
    },
    onSpikes: renderSpikesList,
    onProfile: () => {
      loadProfilePage();
      if (["counselor", "admin"].includes(state.authenticatedUser?.role)) {
        loadCounselorSettingsSection();
      }
    },
    onMessages: loadStudentMessagesPage,
    onAnnouncements: loadStudentAnnouncementsPage,
    onFollowups: loadStudentFollowupsPage,
    onCounselor: loadCounselorSurveillance,
    onLeaveCounselor: stopLiveMonitoringPoll,
  });

  registerAuthHooks({
    onLoadStudentDashboard: loadStudentDashboard,
  });

  registerModalActionHooks({
    onCallStudentOrParent: handleClickToCall,
    onMessageStudent: openCounselorMessageForStudent,
    onScheduleFollowup: openFollowupSchedulerForStudent,
    onLoadDrilldownWellbeing: loadDrilldownWellbeingTab,
  });
  registerWellbeingActionHooks({
    onRespondToStudent: openCounselorMessageForStudent,
  });

  registerNotificationDeepLinkHandler(handleCounselorDeepLink);

  initPWA();
  initLandingPageListeners();
  initNavigation();
  initModalListeners();
  initNotifications();
  initSurveyAndPulseListeners();
  initSpikesPlanner();
  initProfileListeners();
  initStudentConnectListeners();
  initWellbeingReportsListeners();
  initCounselorListeners();
  initCounselorConnectListeners();
  initAssignmentListeners();

  registerLiveMonitoringHook((evt) => {
    const type = evt?.event_type || "";
    if (["student_registered", "student_assigned", "student_reassigned", "student_unassigned", "assignment_requested"].includes(type)) {
      loadAllocationSection();
      loadMyStudentsSection();
    }
    if (["wellbeing_report_submitted", "support_requested", "wellbeing_intervention_updated", "wellbeing_report_requested"].includes(type)) {
      loadCounselorWellbeingDashboard();
    }
  });

  // Shared topbar & mobile menu controls
  document.getElementById("btn-view-benchmark")?.addEventListener("click", openBenchmarkModal);
  document.getElementById("mob-btn-benchmark")?.addEventListener("click", () => {
    document.getElementById("mobile-more-drawer")?.classList.add("hidden");
    openBenchmarkModal();
  });
  document.getElementById("btn-crisis-helpline")?.addEventListener("click", openCrisisModal);
  document.querySelectorAll(".btn-open-crisis-helpline").forEach((btn) => {
    btn.addEventListener("click", openCrisisModal);
  });
  document.getElementById("btn-logout")?.addEventListener("click", () => handleLogout());
  document.getElementById("mob-btn-logout")?.addEventListener("click", () => {
    document.getElementById("mobile-more-drawer")?.classList.add("hidden");
    handleLogout();
  });

  // Pre-sync standalone cloud database on boot (migrates any pre-cloud laptop accounts)
  syncCloudIfStandalone().catch(() => {});

  // Restore persisted authenticated session if valid
  const session = loadAuthSession();
  if (session) {
    try {
      const freshUser = await API.getMe();
      updateStoredUser(freshUser);
      const initialHash = window.location.hash.replace("#", "");
      await hydrateAuthenticatedSession(initialHash);
    } catch {
      handleLogout();
    }
  } else {
    showLandingPage();
  }
});
