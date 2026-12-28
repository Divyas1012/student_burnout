/**
 * api.js
 * Centralized REST API client with automatic Bearer token injection
 * and clean 401 session expiration handling.
 */

import { handleLocalApiRequest, syncCloudDatabase } from "./localBackend.js";
import { state } from "./state.js";

const API_BASE = window.MINDPULSE_API_BASE || "";
let backendProbePromise = null;

async function isFastApiAvailable() {
  if (API_BASE) return true;
  if (!backendProbePromise) {
    backendProbePromise = fetch("/health", { headers: { Accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) return false;
        const ct = res.headers.get("content-type") || "";
        if (!ct.includes("application/json")) return false;
        const data = await res.json().catch(() => null);
        return Boolean(data && data.status === "ok");
      })
      .catch(() => false);
  }
  return backendProbePromise;
}

async function request(endpoint, options = {}) {
  const hasBackend = await isFastApiAvailable();
  if (!hasBackend) {
    try {
      return await handleLocalApiRequest(endpoint, options, state.accessToken);
    } catch (err) {
      if (err?.status === 401 && !options.skipAuthRedirect) {
        if (typeof state.onUnauthorizedCallback === "function") {
          state.onUnauthorizedCallback(err.message || "Your session expired. Please sign in again.");
        }
      }
      throw err;
    }
  }

  const url = `${API_BASE}${endpoint}`;
  const defaultHeaders = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  if (state.accessToken) {
    defaultHeaders.Authorization = `Bearer ${state.accessToken}`;
  }

  const config = {
    ...options,
    headers: {
      ...defaultHeaders,
      ...(options.headers || {}),
    },
  };

  const response = await fetch(url, config);

  if (response.status === 401 && !options.skipAuthRedirect) {
    const errData = await response.json().catch(() => ({}));
    if (typeof state.onUnauthorizedCallback === "function") {
      state.onUnauthorizedCallback(errData.detail || "Your session expired. Please sign in again.");
    }
    throw new Error(errData.detail || "Authentication required.");
  }

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.detail || `HTTP Error ${response.status}: ${response.statusText}`);
  }

  if (response.status === 204) return null;
  return await response.json();
}

export async function syncCloudIfStandalone() {
  if (!(await isFastApiAvailable())) {
    await syncCloudDatabase();
  }
}

export const API = {
  // Auth & Profiles
  login: (email, password) =>
    request("/api/auth/login", {
      method: "POST",
      skipAuthRedirect: true,
      body: JSON.stringify({ email, password }),
    }),
  register: (userData) =>
    request("/api/auth/register", {
      method: "POST",
      skipAuthRedirect: true,
      body: JSON.stringify(userData),
    }),
  getMe: () => request("/api/auth/me"),
  updateMe: (data) =>
    request("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  changePassword: (data) =>
    request("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getUsers: () => request("/api/auth/users"),
  getUserProfile: (userId) => request(`/api/auth/current-user/${userId}`),

  // Surveys & Predictions
  submitSurvey: (studentId, data) =>
    request(`/api/surveys/submit/${studentId}`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getSurveyHistory: (studentId) => request(`/api/surveys/history/${studentId}`),
  getLatestAssessment: (studentId) => request(`/api/surveys/latest/${studentId}`),
  evaluateRiskPreview: (data) =>
    request("/api/predict/evaluate", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getModelInfo: () => request("/api/predict/model-info"),

  // Quick Wellbeing Check-In & Wellness Activity
  submitWellbeingCheckin: (data) =>
    request("/api/wellbeing/checkin", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getMyWellbeingCheckins: () => request("/api/wellbeing/my"),
  getCounselorWellnessActivity: (staleDays = 7) =>
    request(`/api/counselor/wellness-activity?stale_days=${staleDays}`),

  // Structured 5-Section Student Wellbeing & Progress Report System
  submitWellbeingReport: (data) =>
    request("/api/wellbeing/reports", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getMyWellbeingReports: () => request("/api/wellbeing/reports/my"),
  getMyWellbeingStatus: () => request("/api/wellbeing/reports/status"),
  requestCounselorSupport: (data) =>
    request("/api/wellbeing/support-requests", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getCounselorWellbeingDashboard: (staleDays = 7) =>
    request(`/api/counselor/wellbeing/dashboard?stale_days=${staleDays}`),
  getCounselorStudentWellbeingProfile: (studentId) =>
    request(`/api/counselor/wellbeing/student/${studentId}`),
  requestAdditionalWellbeingReport: (studentId, note = null) =>
    request(`/api/counselor/wellbeing/request-report/${studentId}`, {
      method: "POST",
      body: JSON.stringify({ note }),
    }),
  interveneSupportRequest: (supportRequestId, data) =>
    request(`/api/counselor/wellbeing/support-requests/${supportRequestId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  updateWellbeingFrequency: (data) =>
    request("/api/wellbeing/settings/frequency", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  // Notifications
  getNotifications: (unreadOnly = false) =>
    request(`/api/notifications?unread_only=${Boolean(unreadOnly)}`),
  getNotificationsLive: () => request("/api/notifications/live"),
  markNotificationRead: (notificationId) =>
    request(`/api/notifications/${notificationId}/read`, { method: "POST" }),
  markAllNotificationsRead: () =>
    request("/api/notifications/read-all", { method: "POST" }),

  // Private Messaging (Student & Counselor)
  studentGetThread: () => request("/api/messages/my-thread"),
  studentSendMessage: (body) =>
    request("/api/messages/my-thread", {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  studentMarkThreadRead: () =>
    request("/api/messages/my-thread/read", { method: "POST" }),

  counselorListMessages: (search = "") =>
    request(`/api/counselor/messages?search=${encodeURIComponent(search)}`),
  counselorGetThread: (studentId) => request(`/api/counselor/messages/${studentId}`),
  counselorReplyMessage: (studentId, body) =>
    request(`/api/counselor/messages/${studentId}`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  counselorMarkThreadRead: (studentId) =>
    request(`/api/counselor/messages/${studentId}/read`, { method: "POST" }),
  counselorFlagThread: (studentId, flagged = null) =>
    request(
      `/api/counselor/messages/${studentId}/flag${flagged === null ? "" : `?flagged=${flagged}`}`,
      { method: "PATCH" }
    ),

  // Announcements
  counselorListAnnouncements: () => request("/api/counselor/announcements"),
  counselorCreateAnnouncement: (data) =>
    request("/api/counselor/announcements", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  counselorUpdateAnnouncement: (id, data) =>
    request(`/api/counselor/announcements/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  studentListAnnouncements: () => request("/api/announcements/my"),
  studentReadAnnouncement: (id) =>
    request(`/api/announcements/${id}/read`, { method: "POST" }),

  // Follow-ups
  counselorListFollowups: (status = "ALL", studentId = null) => {
    const params = new URLSearchParams({ status: status || "ALL" });
    if (studentId) params.set("student_id", String(studentId));
    return request(`/api/counselor/followups?${params.toString()}`);
  },
  counselorCreateFollowup: (data) =>
    request("/api/counselor/followups", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  counselorUpdateFollowup: (id, data) =>
    request(`/api/counselor/followups/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  studentListFollowups: () => request("/api/followups/my"),

  // Counselor & Admin Live Monitoring
  getLiveMonitoringStatus: () => request("/api/counselor/live-status"),
  getFilterOptions: () => request("/api/counselor/filter-options"),
  getAuditLogs: (limit = 50) => request(`/api/counselor/audit-logs?limit=${limit}`),
  getAdminCounselorMonitoring: (staleDays = 7) =>
    request(`/api/counselor/admin/counselor-monitoring?stale_days=${staleDays}`),
  getCohortSummary: (staleDays = 7) =>
    request(`/api/analytics/cohort-summary?stale_days=${staleDays}`),
  getAlerts: (status = "ALL") =>
    request(`/api/counselor/alerts?status=${encodeURIComponent(status)}`),
  updateAlertStatus: (alertId, data) =>
    request(`/api/counselor/alerts/${alertId}/status`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  getStudentsRoster: (filterOrOptions = "ALL", searchArg = "") => {
    const opts =
      typeof filterOrOptions === "object" && filterOrOptions !== null
        ? filterOrOptions
        : { riskFilter: filterOrOptions, search: searchArg };
    const params = new URLSearchParams({
      risk_filter: opts.riskFilter || "ALL",
      status_filter: opts.statusFilter || "ALL",
      department: opts.department || "ALL",
      attention_only: String(Boolean(opts.attentionOnly)),
      stale_only: String(Boolean(opts.staleOnly)),
      stale_days: String(opts.staleDays || 7),
      search: opts.search || "",
    });
    if (opts.semester) params.set("semester", String(opts.semester));
    if (opts.usn) params.set("usn", opts.usn);
    if (opts.name) params.set("name", opts.name);
    if (opts.dateFrom) params.set("date_from", opts.dateFrom);
    if (opts.dateTo) params.set("date_to", opts.dateTo);
    return request(`/api/counselor/students?${params.toString()}`);
  },
  getStudentDetail: (studentId, staleDays = 7) =>
    request(`/api/counselor/students/${studentId}?stale_days=${staleDays}`),
  updateStudentCounselorStatus: (studentId, data) =>
    request(`/api/counselor/students/${studentId}/status`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  createStudentCommunication: (studentId, data) =>
    request(`/api/counselor/students/${studentId}/communications`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  recordClickToCall: (studentId, data) =>
    request(`/api/counselor/students/${studentId}/call-log`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Counselor-Student Assignment System
  getAssignmentOverview: () => request("/api/assignments/overview"),
  getAllocationStudents: (opts = {}) => {
    const params = new URLSearchParams({
      assignment_status: opts.assignmentStatus || "Unassigned",
    });
    if (opts.search) params.set("search", opts.search);
    if (opts.usn) params.set("usn", opts.usn);
    if (opts.name) params.set("name", opts.name);
    if (opts.department && opts.department !== "ALL") params.set("department", opts.department);
    if (opts.semester) params.set("semester", String(opts.semester));
    return request(`/api/assignments/allocation?${params.toString()}`);
  },
  assignStudentsToMe: (studentIds) =>
    request("/api/assignments/assign-to-me", {
      method: "POST",
      body: JSON.stringify({ student_ids: studentIds }),
    }),
  getMyAssignedStudents: (opts = {}) => {
    const params = new URLSearchParams();
    if (opts.riskFilter) params.set("risk_filter", opts.riskFilter);
    if (opts.statusFilter) params.set("status_filter", opts.statusFilter);
    if (opts.department && opts.department !== "ALL") params.set("department", opts.department);
    if (opts.semester) params.set("semester", String(opts.semester));
    if (opts.search) params.set("search", opts.search);
    return request(`/api/assignments/my-students?${params.toString()}`);
  },
  adminAssignStudents: (data) =>
    request("/api/assignments/admin/assign", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  adminReassignStudent: (data) =>
    request("/api/assignments/admin/reassign", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  unassignStudent: (studentId, notes = null) =>
    request(`/api/assignments/students/${studentId}/unassign`, {
      method: "POST",
      body: JSON.stringify({ notes }),
    }),
  createAssignmentRequest: (data) =>
    request("/api/assignments/requests", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  listAssignmentRequests: (status = "ALL") =>
    request(`/api/assignments/requests?status=${encodeURIComponent(status || "ALL")}`),
  reviewAssignmentRequest: (requestId, data) =>
    request(`/api/assignments/requests/${requestId}/review`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getAssignmentHistory: (studentId = null, limit = 100) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (studentId) params.set("student_id", String(studentId));
    return request(`/api/assignments/history?${params.toString()}`);
  },
};
