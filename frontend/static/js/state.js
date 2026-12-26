/**
 * state.js
 * Centralized frontend application state and authenticated session persistence.
 */

const SESSION_KEY = "mindpulse_auth_session";
const LEGACY_SESSION_KEY = "mindpulse_user_session";

export const state = {
  accessToken: null,
  authenticatedUser: null,
  currentRole: "student",
  currentStudentId: null,
  currentStudentProfile: null,
  students: [],
  allUsers: [],
  surveyHistory: [],
  cachedBenchmark: null,
  selectedMood: "steady",
  lastAssessmentResult: null,
  latestSurveyData: null,
  activePage: "dashboard",
  onUnauthorizedCallback: null,
};

export function saveAuthSession(accessToken, user) {
  state.accessToken = accessToken;
  state.authenticatedUser = user;
  try {
    // Use per-tab sessionStorage so Student & Counselor tabs do not overwrite each other
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ access_token: accessToken, user })
    );
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch (err) {
    console.warn("Unable to persist session in sessionStorage:", err);
  }
}

export function loadAuthSession() {
  localStorage.removeItem(LEGACY_SESSION_KEY);
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.access_token || !parsed.user) {
      clearAuthSession();
      return null;
    }
    state.accessToken = parsed.access_token;
    state.authenticatedUser = parsed.user;
    return parsed;
  } catch {
    clearAuthSession();
    return null;
  }
}

export function updateStoredUser(user) {
  state.authenticatedUser = user;
  if (state.accessToken) {
    saveAuthSession(state.accessToken, user);
  }
}

export function clearAuthSession() {
  state.accessToken = null;
  state.authenticatedUser = null;
  state.currentRole = "student";
  state.currentStudentId = null;
  state.currentStudentProfile = null;
  state.students = [];
  state.allUsers = [];
  state.surveyHistory = [];
  state.lastAssessmentResult = null;
  state.latestSurveyData = null;
  sessionStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(LEGACY_SESSION_KEY);
}
