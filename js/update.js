/* =========================================================================
 * DeltaPDF — Auto-Update (Renderer-Teil)
 * Prueft beim Start den release-Branch (via Hauptprozess) und zeigt bei einer
 * neueren Version einen dezenten Hinweis unten rechts mit Ein-Klick-Update.
 * Ohne Electron-Bridge (Browser) passiert nichts.
 * ========================================================================= */
"use strict";

(function () {
  if (!window.updateAPI) return;

  const DISMISS_KEY = "deltapdf.update.dismissed";

  function dismissed(version) {
    try { return localStorage.getItem(DISMISS_KEY) === version; } catch (e) { return false; }
  }
  function setDismissed(version) {
    try { localStorage.setItem(DISMISS_KEY, version); } catch (e) { }
  }

  function buildToast(info) {
    const el = document.createElement("div");
    el.id = "updateToast";
    el.innerHTML =
      '<div class="ut-head"><span class="ut-title">Update verfügbar</span>' +
      '<button class="ut-x" title="Ausblenden">✕</button></div>' +
      '<div class="ut-body"><div class="ut-ver"></div><div class="ut-notes"></div></div>' +
      '<div class="ut-actions">' +
      '<button class="ut-now big-btn">Jetzt aktualisieren</button>' +
      '<button class="ut-later">Später</button></div>' +
      '<div class="ut-progress" hidden><div class="ut-track"><div class="ut-bar"></div></div><span class="ut-pct"></span></div>';
    el.querySelector(".ut-ver").textContent = `Version ${info.version} (installiert: ${info.current})`;
    if (info.notes) el.querySelector(".ut-notes").textContent = info.notes;

    const close = () => el.remove();
    el.querySelector(".ut-x").addEventListener("click", close);
    el.querySelector(".ut-later").addEventListener("click", () => { setDismissed(info.version); close(); });
    el.querySelector(".ut-now").addEventListener("click", () => startUpdate(el, info));
    document.body.appendChild(el);
    return el;
  }

  async function startUpdate(el, info) {
    const url = info.downloadUrl || "";
    // Kein direktes Setup -> Release-Seite im Browser oeffnen.
    if (!/\.exe(\?|$)/i.test(url)) {
      if (window.electronAPI) window.electronAPI.openExternal(url);
      return;
    }
    const now = el.querySelector(".ut-now");
    const later = el.querySelector(".ut-later");
    const prog = el.querySelector(".ut-progress");
    const bar = el.querySelector(".ut-bar");
    const pct = el.querySelector(".ut-pct");
    now.disabled = true; later.disabled = true; now.textContent = "Wird geladen …";
    prog.hidden = false;

    const off = window.updateAPI.onProgress((d) => {
      bar.style.width = d.pct + "%"; pct.textContent = d.pct + "%";
    });

    const dl = await window.updateAPI.download(url);
    off();
    if (!dl || !dl.ok) {
      now.disabled = false; later.disabled = false; now.textContent = "Erneut versuchen";
      pct.textContent = "Fehler: " + ((dl && dl.error) || "Download fehlgeschlagen");
      return;
    }
    now.textContent = "Installer wird gestartet …";
    const run = await window.updateAPI.run(dl.path);
    if (!run || !run.ok) {
      now.disabled = false; later.disabled = false; now.textContent = "Erneut versuchen";
      pct.textContent = "Fehler: " + ((run && run.error) || "Start fehlgeschlagen");
    }
    // Bei Erfolg beendet sich die App gleich selbst (Installer laeuft).
  }

  // Kurz nach dem Laden pruefen (blockiert den Start nicht).
  setTimeout(async () => {
    try {
      const info = await window.updateAPI.check();
      if (info && info.ok && info.updateAvailable && !dismissed(info.version)) {
        buildToast(info);
      }
    } catch (e) { /* still: kein Update-Hinweis */ }
  }, 1500);
})();
