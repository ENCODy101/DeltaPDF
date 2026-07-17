/* BESTER PDF Editor — Electron-Hauptprozess */
"use strict";
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const path = require("path");
const fs = require("fs");

const SMOKETEST = process.env.BESTER_SMOKETEST === "1";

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
      data,
    };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle("save-pdf", async (e, payload) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const def = payload.defaultDir
    ? path.join(payload.defaultDir, payload.suggestedName)
    : payload.suggestedName;
  const r = await dialog.showSaveDialog(win, {
    title: "PDF speichern",
    defaultPath: def,
    filters: [{ name: "PDF-Dokument", extensions: ["pdf"] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(r.filePath, Buffer.from(payload.bytes));
    return { ok: true, path: r.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("open-external", (e, url) => {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
});
