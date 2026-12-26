/**
 * pwa.js
 * Progressive Web App (PWA) Service Worker registration and Install Modal controller.
 */

import { showToast } from "./ui.js";

let deferredInstallPrompt = null;

export function initPWA() {
  if ("serviceWorker" in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // Only reload automatically when upgrading an already-active Service Worker
      if (hadController && !swReloading) {
        swReloading = true;
        window.location.reload();
      }
    });

    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => {
          reg.update().catch(() => {});
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
              reg.update().catch(() => {});
            }
          });
        })
        .catch((err) => console.warn("[PWA] Service Worker registration failed:", err));
    });
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.querySelectorAll(".btn-install-pwa").forEach((btn) => {
      btn.classList.add("ring-2", "ring-primary-fixed");
    });
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    showToast("MindPulse AI App installed! Ready for offline use.");
    document.querySelectorAll(".btn-install-pwa").forEach((btn) => {
      btn.innerHTML = `<span class="material-symbols-outlined text-base text-primary">check_circle</span><span class="hidden md:inline">App Installed</span>`;
      btn.classList.remove("ring-2", "ring-primary-fixed");
    });
  });

  document.querySelectorAll(".btn-install-pwa").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (deferredInstallPrompt) {
        triggerNativeInstall();
      } else {
        document.getElementById("pwa-install-modal")?.classList.remove("hidden");
      }
    });
  });

  document.getElementById("pwa-modal-install-btn")?.addEventListener("click", () => {
    document.getElementById("pwa-install-modal")?.classList.add("hidden");
    triggerNativeInstall();
  });
}

function triggerNativeInstall() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.finally(() => {
      deferredInstallPrompt = null;
    });
  } else {
    document.getElementById("pwa-install-modal")?.classList.remove("hidden");
  }
}
