/* DeltaPDF — Electron-Hauptprozess */
"use strict";
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const https = require("https");

const SMOKETEST = process.env.DELTAPDF_SMOKETEST === "1";

function pickPdfArg(argv) {
  // Windows übergibt den Dateipfad als letztes Argument
  return argv.slice(1).find((a) => /\.pdf$/i.test(a) && !a.startsWith("-") && fs.existsSync(a)) || null;
}

function createWindow(pdfPath) {
  const win = new BrowserWindow({
    width: 1440, height: 920,
    show: !SMOKETEST,
    backgroundColor: "#1e2228",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.pdfPath = pdfPath || null;
  win.loadFile(path.join(__dirname, "..", "index.html"));

  // Schließen mit ungespeicherten Änderungen: nativer Dialog statt
  // (in Electron stumm blockierendem) beforeunload
  win.on("close", (e) => {
    if (win.__forceClose || SMOKETEST) return;
    e.preventDefault();
    (async () => {
      let dirty = false;
      try { dirty = await win.webContents.executeJavaScript("!!window.__isDirty", true); } catch (err) { }
      if (!dirty) { win.__forceClose = true; win.close(); return; }
      const r = await dialog.showMessageBox(win, {
        type: "warning",
        title: "Ungespeicherte Änderungen",
        message: "Das Dokument hat ungespeicherte Änderungen.",
        detail: "Vor dem Schließen speichern?",
        buttons: ["Speichern", "Nicht speichern", "Abbrechen"],
        defaultId: 0, cancelId: 2, noLink: true,
      });
      if (r.response === 0) {
        let ok = false;
        try { ok = await win.webContents.executeJavaScript("saveAll()", true); } catch (err) { }
        if (ok) { win.__forceClose = true; win.close(); }
      } else if (r.response === 1) {
        win.__forceClose = true;
        win.close();
      }
    })();
  });

  if (SMOKETEST) {
    win.webContents.on("did-finish-load", async () => {
      try {
        // Auf Autoload warten und Ergebnis prüfen
        const result = await win.webContents.executeJavaScript(`(async () => {
          for (let i = 0; i < 100; i++) {
            if (document.body.classList.contains("has-doc")) break;
            await new Promise((r) => setTimeout(r, 100));
          }
          return [
            "hasDoc=" + document.body.classList.contains("has-doc"),
            "pages=" + document.getElementById("pageCount").textContent,
            "doc=" + document.getElementById("stDoc").textContent,
            "tools=" + document.querySelectorAll(".tool-btn").length,
            "dirty=" + window.__isDirty,
            "saveFn=" + (typeof saveAll),
            "aiBtn=" + !!document.getElementById("btnAI"),
            "aiPanel=" + !!document.getElementById("aiPanel"),
            "claudeApi=" + !!window.claudeAPI,
          ].join(" | ");
        })()`);
        console.log("SMOKETEST| " + result);
      } catch (err) {
        console.log("SMOKETEST| FAIL: " + err.message);
      }
      app.quit();
      setTimeout(() => app.exit(0), 3000); // harter Fallback gegen Zombie-Prozesse
    });
    setTimeout(() => { console.log("SMOKETEST| TIMEOUT"); app.exit(1); }, 30000);
  }
  return win;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (e, argv) => {
    createWindow(pickPdfArg(argv));
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createWindow(pickPdfArg(process.argv));
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(null);
    });
  });

  app.on("window-all-closed", () => app.quit());
}

/* ---------------- IPC ---------------- */

ipcMain.handle("get-open-file", (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || !win.pdfPath) return null;
  try {
    const data = fs.readFileSync(win.pdfPath);
    return {
      name: path.basename(win.pdfPath),
      dir: path.dirname(win.pdfPath),
      path: win.pdfPath,
      data,
    };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle("save-pdf", async (e, payload) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const writeTo = (fp) => {
    try {
      fs.writeFileSync(fp, Buffer.from(payload.bytes));
      return { ok: true, path: fp, name: path.basename(fp), dir: path.dirname(fp) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  // Ist die Originaldatei bekannt: Überschreiben anbieten, statt immer eine Kopie
  // zu erzwingen.
  if (payload.originalPath && fs.existsSync(payload.originalPath)) {
    const choice = await dialog.showMessageBox(win, {
      type: "question",
      title: "PDF speichern",
      message: "Änderungen speichern",
      detail: `Möchtest du das Original überschreiben?\n\n${payload.originalPath}`,
      buttons: ["Original überschreiben", "Als Kopie speichern …", "Abbrechen"],
      defaultId: 0, cancelId: 2, noLink: true,
    });
    if (choice.response === 2) return { ok: false, canceled: true };
    if (choice.response === 0) return writeTo(payload.originalPath);
    // response 1 → weiter zum "Speichern unter"-Dialog
  }

  const def = payload.defaultDir
    ? path.join(payload.defaultDir, payload.suggestedName)
    : payload.suggestedName;
  const r = await dialog.showSaveDialog(win, {
    title: "PDF speichern unter",
    defaultPath: def,
    filters: [{ name: "PDF-Dokument", extensions: ["pdf"] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  return writeTo(r.filePath);
});

ipcMain.handle("open-external", (e, url) => {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
});

/* ---------------- Claude-Assistent ---------------- */
// Alle Anthropic-Aufrufe laufen hier im Hauptprozess. Der API-Key bleibt damit
// aus dem Renderer heraus, und es gibt keine CORS-Probleme. Netzzugriff nur,
// wenn der Nutzer bewusst einen Key hinterlegt hat (Opt-in).

const KEY_FILE = () => path.join(app.getPath("userData"), "claude-key.enc");

function readKey() {
  try {
    if (!fs.existsSync(KEY_FILE())) return null;
    const buf = fs.readFileSync(KEY_FILE());
    if (safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(buf);
    // Fallback (z. B. Linux ohne Keyring): unverschlüsselt mit Marker
    const s = buf.toString("utf8");
    return s.startsWith("plain:") ? s.slice(6) : null;
  } catch (err) {
    return null;
  }
}

ipcMain.handle("claude:keyStatus", () => ({ hasKey: !!readKey() }));

ipcMain.handle("claude:setKey", (e, key) => {
  key = String(key || "").trim();
  if (!key) return { ok: false, error: "Leerer Schlüssel" };
  try {
    const data = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(key)
      : Buffer.from("plain:" + key, "utf8");
    fs.writeFileSync(KEY_FILE(), data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("claude:clearKey", () => {
  try { fs.rmSync(KEY_FILE(), { force: true }); } catch (err) { }
  return { ok: true };
});

// Laufende Streams je reqId, damit der Renderer abbrechen kann.
const activeReqs = new Map();

ipcMain.on("claude:abort", (e, reqId) => {
  const req = activeReqs.get(reqId);
  if (req) { try { req.destroy(); } catch (err) { } activeReqs.delete(reqId); }
});

ipcMain.handle("claude:chat", (e, payload) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const reqId = payload && payload.reqId;
  const key = readKey();
  if (!key) return { ok: false, error: "Kein API-Schlüssel hinterlegt." };

  const body = JSON.stringify({
    model: payload.model || "claude-sonnet-5",
    max_tokens: payload.maxTokens || 2048,
    system: payload.system,
    messages: payload.messages,
    stream: true,
  });

  return new Promise((resolve) => {
    let settled = false;
    const settle = (r) => { if (settled) return; settled = true; activeReqs.delete(reqId); resolve(r); };
    const usage = { input_tokens: 0, output_tokens: 0 };

    const req = https.request({
      hostname: "api.anthropic.com",
      path: "/v1/messages",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-length": Buffer.byteLength(body),
      },
    }, (res) => {
      let raw = "";        // Fehlertext bei Nicht-200
      let buf = "";        // SSE-Zeilenpuffer
      const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

      if (res.statusCode !== 200) {
        res.on("data", (c) => { raw += c; });
        res.on("end", () => {
          let msg = `HTTP ${res.statusCode}`;
          try { const j = JSON.parse(raw); if (j.error && j.error.message) msg = j.error.message; } catch (err) { }
          settle({ ok: false, error: msg });
        });
        return;
      }

      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === "[DONE]") continue;
          let evt;
          try { evt = JSON.parse(jsonStr); } catch (err) { continue; }
          if (evt.type === "content_block_delta" && evt.delta && evt.delta.type === "text_delta") {
            send("claude:delta", { reqId, text: evt.delta.text });
          } else if (evt.type === "message_start" && evt.message && evt.message.usage) {
            usage.input_tokens = evt.message.usage.input_tokens || 0;
          } else if (evt.type === "message_delta" && evt.usage) {
            usage.output_tokens = evt.usage.output_tokens || usage.output_tokens;
          } else if (evt.type === "error") {
            send("claude:error", { reqId, error: (evt.error && evt.error.message) || "Streamfehler" });
          }
        }
      });
      res.on("end", () => settle({ ok: true, usage }));
    });

    req.on("error", (err) => {
      // Vom Renderer ausgelöster Abbruch (req.destroy) ist kein echter Fehler.
      settle({ ok: false, error: err.message, aborted: req.destroyed });
    });
    // Fallback: destroy() feuert nicht immer "error" — sonst hinge das Promise.
    req.on("close", () => settle({ ok: false, aborted: true, error: "Abgebrochen" }));

    activeReqs.set(reqId, req);
    req.write(body);
    req.end();
  });
});

/* ---------------- Auto-Update ---------------- */
// Prueft beim Start, ob auf dem release-Branch eine neuere Version steht
// (raw update.json, ohne Login), und laedt auf Wunsch das Setup herunter und
// startet es. Nutzt nur Node-Bordmittel (https), keine Dependency.

function readBuildInfo() {
  try {
    const p = path.join(__dirname, "build-info.json");
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (err) { }
  // Fallback (z. B. aus dem Quellbaum gestartet): Version aus package.json
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
    return { version: pkg.version || "0.0.0", sha: "", builtAt: "" };
  } catch (err) { return { version: "0.0.0", sha: "", builtAt: "" }; }
}

function repoSlug() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
    const url = typeof pkg.repository === "string" ? pkg.repository : (pkg.repository && pkg.repository.url) || "";
    const m = url.match(/github\.com[/:]+([^/]+)\/([^/.]+)/i);
    if (m) return m[1] + "/" + m[2];
  } catch (err) { }
  return null;
}

// "1.2.0" vs "1.10.0" numerisch vergleichen -> >0, 0, <0
function cmpVersion(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// GET mit Redirect-Folge; ruft onData je Chunk (fuer Fortschritt), resolved mit
// { ok, body?, total?, statusCode }.
function httpsGet(url, onData, depth) {
  depth = depth || 0;
  return new Promise((resolve) => {
    if (depth > 6) { resolve({ ok: false, error: "Zu viele Weiterleitungen" }); return; }
    const req = https.get(url, { headers: { "User-Agent": "DeltaPDF-Updater" } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        resolve(httpsGet(res.headers.location, onData, depth + 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); resolve({ ok: false, error: "HTTP " + res.statusCode }); return; }
      const total = parseInt(res.headers["content-length"] || "0", 10);
      const chunks = [];
      res.on("data", (c) => { chunks.push(c); if (onData) onData(c.length, total); });
      res.on("end", () => resolve({ ok: true, buffer: Buffer.concat(chunks), total }));
    });
    req.on("error", (err) => resolve({ ok: false, error: err.message }));
    req.setTimeout(20000, () => { req.destroy(); resolve({ ok: false, error: "Zeitueberschreitung" }); });
  });
}

ipcMain.handle("update:getInfo", () => readBuildInfo());

ipcMain.handle("update:check", async () => {
  const slug = repoSlug();
  if (!slug) return { ok: false, error: "Kein Repository konfiguriert." };
  const url = `https://raw.githubusercontent.com/${slug}/release/update.json`;
  const r = await httpsGet(url);
  if (!r.ok) return { ok: false, error: r.error };
  let latest;
  try { latest = JSON.parse(r.buffer.toString("utf8")); } catch (err) { return { ok: false, error: "update.json unlesbar" }; }
  const current = readBuildInfo().version;
  const version = latest.version || "0.0.0";
  return {
    ok: true,
    updateAvailable: cmpVersion(version, current) > 0,
    current,
    version,
    notes: latest.notes || "",
    downloadUrl: latest.download || latest.downloadUrl || `https://github.com/${slug}/releases/latest`,
  };
});

ipcMain.handle("update:download", async (e, url) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const dest = path.join(app.getPath("temp"), "DeltaPDF-Setup.exe");
  let done = 0, lastPct = -1;
  const r = await httpsGet(url, (chunkLen, total) => {
    done += chunkLen;
    if (!total || !win || win.isDestroyed()) return;
    const pct = Math.round(done / total * 100);
    if (pct !== lastPct) { lastPct = pct; win.webContents.send("update:progress", { pct }); }
  });
  if (!r.ok) return { ok: false, error: r.error };
  try {
    fs.writeFileSync(dest, r.buffer);
    return { ok: true, path: dest };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("update:run", (e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: "Setup nicht gefunden" };
    const child = require("child_process").spawn(filePath, [], { detached: true, stdio: "ignore" });
    child.unref();
    // App beenden, damit der Installer die Dateien ersetzen kann.
    setTimeout(() => {
      BrowserWindow.getAllWindows().forEach((w) => { w.__forceClose = true; });
      app.quit();
    }, 400);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
