/**
 * notifications.js
 * Persistent Notification Center, Bell Badge, Real-time Polling, and Deep-Linking
 * for both Students and Counselors.
 */

import { API } from "./api.js";
import { navigateToPage } from "./navigation.js";
import { state } from "./state.js";
import { escapeHtml, formatDateTime, showToast } from "./ui.js";

let notifPollTimer = null;
let lastNotifLatestId = null;
let deepLinkHandler = null;

export function registerNotificationDeepLinkHandler(fn) {
  deepLinkHandler = fn;
}

export function initNotifications() {
  const bellBtn = document.getElementById("btn-notifications-bell");
  const drawer = document.getElementById("notifications-drawer");
  const markAllBtn = document.getElementById("btn-notif-mark-all");

  bellBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!drawer) return;
    const isHidden = drawer.classList.contains("hidden");
    if (isHidden) {
      drawer.classList.remove("hidden");
      await refreshNotificationsList();
    } else {
      drawer.classList.add("hidden");
    }
  });

  document.addEventListener("click", (e) => {
    if (!drawer || drawer.classList.contains("hidden")) return;
    if (!drawer.contains(e.target) && !bellBtn?.contains(e.target)) {
      drawer.classList.add("hidden");
    }
  });

  markAllBtn?.addEventListener("click", async () => {
    try {
      await API.markAllNotificationsRead();
      await refreshNotificationsList();
      showToast("All notifications marked as read.");
    } catch (err) {
      showToast("Unable to mark notifications: " + err.message, "error");
    }
  });
}

export async function startNotificationsPolling() {
  stopNotificationsPolling();
  if (!state.authenticatedUser) return;

  await refreshNotificationsBadge();
  notifPollTimer = setInterval(async () => {
    if (document.hidden || !state.authenticatedUser) return;
    await refreshNotificationsBadge();
  }, 9000);
}

export function stopNotificationsPolling() {
  if (notifPollTimer) {
    clearInterval(notifPollTimer);
    notifPollTimer = null;
  }
  lastNotifLatestId = null;
}

async function refreshNotificationsBadge() {
  try {
    const live = await API.getNotificationsLive();
    updateBellBadge(live.unread_count || 0);
    if (lastNotifLatestId !== null && live.latest_id > lastNotifLatestId) {
      const drawer = document.getElementById("notifications-drawer");
      if (drawer && !drawer.classList.contains("hidden")) {
        await refreshNotificationsList();
      }
    }
    lastNotifLatestId = live.latest_id;
  } catch {
    // Ignore transient polling failures
  }
}

export function updateBellBadge(unreadCount) {
  const badge = document.getElementById("nav-notif-badge");
  if (!badge) return;
  if (unreadCount > 0) {
    badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

export async function refreshNotificationsList() {
  const listEl = document.getElementById("notifications-list");
  if (!listEl) return;

  listEl.innerHTML = `<p class="text-xs text-on-surface-variant p-4 text-center">Loading notifications...</p>`;
  try {
    const data = await API.getNotifications(false);
    updateBellBadge(data.unread_count || 0);

    const items = data.items || [];
    if (items.length === 0) {
      listEl.innerHTML = `<div class="p-6 text-center text-xs text-on-surface-variant">You're all caught up! No notifications yet.</div>`;
      return;
    }

    const iconMap = {
      announcement: "campaign",
      message: "chat",
      assessment: "assignment",
      followup: "event",
      wellness: "favorite",
      risk_alert: "crisis_alert",
      general: "notifications",
    };

    listEl.innerHTML = items
      .map((n) => {
        const icon = iconMap[n.category] || "notifications";
        return `
          <div class="p-3 border-b border-outline-variant/30 last:border-none cursor-pointer transition hover:bg-surface-container ${n.is_read ? "opacity-75" : "bg-primary-fixed/20"}" data-notif-id="${n.id}" data-target-page="${escapeHtml(n.target_page)}">
            <div class="flex items-start gap-2.5">
              <span class="w-8 h-8 rounded-lg ${n.category === "risk_alert" ? "bg-rose-100 text-rose-800" : "bg-primary-fixed text-primary"} flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-base">${icon}</span>
              </span>
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-bold text-on-surface truncate">${escapeHtml(n.title)}</span>
                  ${!n.is_read ? '<span class="w-2 h-2 rounded-full bg-primary shrink-0"></span>' : ""}
                </div>
                <p class="text-[11px] text-on-surface-variant mt-0.5 line-clamp-2">${escapeHtml(n.message)}</p>
                <div class="flex items-center justify-between mt-1 text-[10px] text-on-surface-variant">
                  <span class="uppercase font-semibold">${escapeHtml(n.category.replace("_", " "))}</span>
                  <span>${escapeHtml(formatDateTime(n.created_at))}</span>
                </div>
              </div>
            </div>
          </div>`;
      })
      .join("");

    listEl.querySelectorAll("[data-notif-id]").forEach((row) => {
      row.addEventListener("click", async () => {
        const id = parseInt(row.dataset.notifId, 10);
        const target = row.dataset.targetPage || "dashboard";
        try {
          await API.markNotificationRead(id);
          await refreshNotificationsBadge();
        } catch {
          // Proceed with navigation
        }
        document.getElementById("notifications-drawer")?.classList.add("hidden");
        if (target.startsWith("counselor:") && typeof deepLinkHandler === "function") {
          deepLinkHandler(target);
        } else {
          navigateToPage(target);
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-error p-4 text-center">${escapeHtml(err.message)}</p>`;
  }
}
