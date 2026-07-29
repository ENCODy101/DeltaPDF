/* =========================================================================
 * BESTER PDF Editor — Claude-Assistent (Renderer-Teil)
 * Alle API-Aufrufe laufen im Hauptprozess (electron/main.js); hier nur UI,
 * Kontext-Zusammenbau und das Streaming ins Panel. Greift auf die globalen
 * Bausteine aus app.js zu (state, pageById, uid, deep, pushUndo, renderAnnots,
 * setStatus, vp1). Ohne hinterlegten API-Schlüssel wird nichts gesendet.
 * ========================================================================= */
"use strict";

(function () {
  // Nur in Electron verfügbar — im Browser fehlt die Bridge.
  if (!window.claudeAPI) {
    const b = document.getElementById("btnAI");
    if (b) b.hidden = true;
    return;
  }

  const KEY_URL = "https://console.anthropic.com/settings/keys";
  const MAX_DOC_CHARS = 200000;

  const el = (id) => document.getElementById(id);
  const panel = el("aiPanel");
  const messagesEl = el("aiMessages");
  const inputEl = el("aiInput");

  // Chat-Verlauf für die API (nur die Konversationsturns; Kontext steckt im System).
  const conv = [];
  let streaming = false;
  let cur = null; // {reqId, bubble, raw}
  let lastAssistant = ""; // Rohtext der letzten Antwort für „Einfügen"

  /* ----------------------------- Kontext -------------------------------- */

  async function pageText(entry) {
    if (entry._aiText == null) {
      try {
        const tc = await entry.pdfPage.getTextContent();
        entry._aiText = tc.items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join("");
      } catch (e) {
        entry._aiText = "";
      }
    }
    return entry._aiText;
  }

  async function docText() {
    const parts = [];
    let total = 0;
    for (let i = 0; i < state.pages.length; i++) {
      const t = (await pageText(state.pages[i])).trim();
      const block = `[Seite ${i + 1}]\n${t}`;
      parts.push(block);
      total += block.length;
      if (total > MAX_DOC_CHARS) {
        parts.push(`\n[… gekürzt: Dokument ab hier zu lang für den Kontext …]`);
        break;
      }
    }
    return parts.join("\n\n");
  }

  function currentEntry() {
    return state.pages[state.currentPage - 1] || state.pages[0] || null;
  }

  function selectionText() {
    const s = window.getSelection();
    return s ? s.toString().trim() : "";
  }

  const SYS_BASE =
    "Du bist der eingebaute KI-Assistent des \"BESTER PDF Editor\". " +
    "Du hilfst beim Verstehen, Zusammenfassen, Übersetzen und Formulieren von PDF-Inhalten. " +
    "Antworte knapp und sachlich in der Sprache des Nutzers bzw. des Dokuments. " +
    "Beziehe dich nur auf den bereitgestellten Kontext; wenn eine Information dort fehlt, sage das offen.";

  // Baut die system-Blöcke je nach gewähltem Kontext. Der (große) Dokument-/
  // Seitenblock bekommt cache_control, damit Folgefragen zum selben PDF günstig
  // sind (Prompt Caching).
  async function buildSystem() {
    const mode = el("aiContext").value;
    const blocks = [{ type: "text", text: SYS_BASE }];
    if (mode === "doc" && state.pages.length) {
      const t = await docText();
      if (t.trim()) blocks.push({ type: "text", text: "Dokumentinhalt:\n\n" + t, cache_control: { type: "ephemeral" } });
    } else if (mode === "page" && state.pages.length) {
      const e = currentEntry();
      const t = e ? (await pageText(e)).trim() : "";
      if (t) blocks.push({ type: "text", text: `Inhalt der aktuellen Seite (${state.currentPage}):\n\n` + t, cache_control: { type: "ephemeral" } });
    } else if (mode === "selection") {
      const t = selectionText();
      if (t) blocks.push({ type: "text", text: "Aktuell ausgewählter Text:\n\n" + t });
    }
    return blocks;
  }

  /* --------------------------- Nachrichten-UI --------------------------- */

  function addMessage(role, text) {
    const wrap = document.createElement("div");
    wrap.className = "ai-msg " + role;
    const label = { user: "Du", assistant: "Claude", error: "Fehler" }[role] || role;
    wrap.innerHTML = `<div class="ai-role">${label}</div>`;
    const bubble = document.createElement("div");
    bubble.className = "ai-bubble";
    bubble.textContent = text || "";
    wrap.appendChild(bubble);
    messagesEl.appendChild(wrap);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return { wrap, bubble };
  }

  function addAssistantActions(wrap, text) {
    const bar = document.createElement("div");
    bar.className = "ai-actions";
    const insert = document.createElement("button");
    insert.className = "ai-act";
    insert.textContent = "Als Textbox einfügen";
    insert.addEventListener("click", () => insertAsTextbox(text));
    const copy = document.createElement("button");
    copy.className = "ai-act";
    copy.textContent = "Kopieren";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); setStatus("Antwort kopiert."); } catch (e) { }
    });
    bar.appendChild(insert);
    bar.appendChild(copy);
    wrap.appendChild(bar);
  }

  /* ------------------------ Einfügen ins PDF ---------------------------- */
  // Erzeugt eine Textbox-Anmerkung auf der aktuellen Seite (gleiche Datenstruktur
  // wie das Textbox-Werkzeug → korrekt gerendert, gespeichert und rückgängig-fähig).
  function insertAsTextbox(text) {
    text = (text || "").trim();
    if (!text) return;
    const entry = currentEntry();
    if (!entry) { setStatus("Kein Dokument geöffnet."); return; }
    const before = deep(entry.annots);
    const pageW = vp1(entry).width;
    const w = Math.min(Math.max(pageW - 80, 120), 420);
    const a = {
      id: uid(), type: "textbox",
      x: 40, y: 40, w, h: state.fontSize * 1.4,
      color: state.color, size: state.fontSize, width: state.strokeW,
      text,
    };
    entry.annots.push(a);
    pushUndo(entry, before);
    renderAnnots(entry);
    if (entry._el) entry._el.scrollIntoView({ block: "start", behavior: "smooth" });
    setStatus("Text als Textbox eingefügt — mit dem Auswahl-Werkzeug verschieben.");
  }

  /* ----------------------------- Senden -------------------------------- */

  async function send(userText) {
    userText = (userText || "").trim();
    if (!userText || streaming) return;

    addMessage("user", userText);
    conv.push({ role: "user", content: userText });

    const model = el("aiModel").value;
    let system;
    try { system = await buildSystem(); } catch (e) { system = [{ type: "text", text: SYS_BASE }]; }

    const view = addMessage("assistant", "");
    view.bubble.innerHTML = '<span class="ai-cursor">▋</span>';
    const reqId = "r" + Date.now() + Math.random().toString(36).slice(2, 7);
    cur = { reqId, bubble: view.bubble, raw: "" };

    setStreaming(true);
    el("aiUsage").textContent = "";

    let res;
    try {
      res = await window.claudeAPI.chat({ reqId, model, system, messages: conv.slice(), maxTokens: 2048 });
    } catch (e) {
      res = { ok: false, error: e.message };
    }
    setStreaming(false);

    const raw = cur ? cur.raw : "";
    cur = null;

    if (res && res.ok) {
      view.bubble.textContent = raw || "(leere Antwort)";
      if (raw.trim()) {
        conv.push({ role: "assistant", content: raw });
        lastAssistant = raw;
        addAssistantActions(view.wrap, raw);
      }
      if (res.usage) {
        el("aiUsage").textContent = `${res.usage.input_tokens} Eingabe- · ${res.usage.output_tokens} Ausgabe-Tokens`;
      }
    } else if (res && res.aborted) {
      view.bubble.textContent = raw + " …abgebrochen";
      conv.pop(); // Nutzer-Turn ohne Antwort verwerfen, sonst hängt der Verlauf schief
    } else {
      view.wrap.className = "ai-msg error";
      view.bubble.textContent = (res && res.error) || "Unbekannter Fehler.";
      conv.pop();
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setStreaming(on) {
    streaming = on;
    el("aiStop").hidden = !on;
    el("aiSend").hidden = on;
    inputEl.disabled = on;
    document.querySelectorAll(".ai-chip").forEach((c) => (c.disabled = on));
  }

  // Streaming-Deltas aus dem Hauptprozess.
  window.claudeAPI.onDelta((d) => {
    if (!cur || d.reqId !== cur.reqId) return;
    cur.raw += d.text;
    cur.bubble.textContent = cur.raw;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  });
  window.claudeAPI.onError((d) => {
    if (!cur || d.reqId !== cur.reqId) return;
    setStatus("Claude: " + d.error);
  });

  /* --------------------------- Aktionen -------------------------------- */

  function runSelectionAction(kind) {
    const t = selectionText();
    if (!t) { setStatus("Bitte zuerst Text im Dokument markieren."); return; }
    const prompt = kind === "improve"
      ? "Verbessere den folgenden Text stilistisch und grammatikalisch, ohne die Bedeutung zu verändern. Gib nur den überarbeiteten Text zurück:\n\n" + t
      : "Übersetze den folgenden Text ins Deutsche (ist er bereits Deutsch, dann ins Englische). Gib nur die Übersetzung zurück:\n\n" + t;
    // Auswahl-Aktionen tragen ihren Text selbst → Kontext auf „keiner".
    el("aiContext").value = "none";
    send(prompt);
  }

  /* -------------------------- Schlüssel-UI ------------------------------ */

  async function refreshKeyState() {
    let has = false;
    try { has = (await window.claudeAPI.keyStatus()).hasKey; } catch (e) { }
    el("aiNoKey").hidden = has;
    el("aiBody").hidden = !has;
    el("aiKeyState").textContent = has
      ? "Ein Schlüssel ist hinterlegt."
      : "Noch kein Schlüssel hinterlegt.";
    return has;
  }

  function openSettings() {
    el("aiKeyInput").value = "";
    refreshKeyState();
    el("aiSettingsDlg").showModal();
  }

  /* ------------------------------ Wiring -------------------------------- */

  async function togglePanel(show) {
    const open = show == null ? panel.hidden : show;
    panel.hidden = !open;
    if (open) {
      const has = await refreshKeyState();
      if (has) inputEl.focus();
    }
  }

  el("btnAI").addEventListener("click", () => togglePanel());
  el("btnAIClose").addEventListener("click", () => togglePanel(false));
  el("btnAISettings").addEventListener("click", openSettings);
  el("btnAISetup").addEventListener("click", openSettings);

  el("aiSend").addEventListener("click", () => { const v = inputEl.value; inputEl.value = ""; autoGrow(); send(v); });
  el("aiStop").addEventListener("click", () => { if (cur) window.claudeAPI.abort(cur.reqId); });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const v = inputEl.value; inputEl.value = ""; autoGrow(); send(v);
    }
  });
  function autoGrow() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 140) + "px";
  }
  inputEl.addEventListener("input", autoGrow);

  document.getElementById("aiChips").addEventListener("click", (e) => {
    const chip = e.target.closest(".ai-chip");
    if (!chip || streaming) return;
    if (chip.dataset.action) { runSelectionAction(chip.dataset.action); return; }
    if (chip.dataset.prompt) {
      if (!state.pages.length) { setStatus("Bitte zuerst ein PDF öffnen."); return; }
      send(chip.dataset.prompt);
    }
  });

  // Einstellungs-Dialog
  el("aiKeySave").addEventListener("click", async () => {
    const k = el("aiKeyInput").value.trim();
    if (!k) return;
    const r = await window.claudeAPI.setKey(k);
    if (r && r.ok) { el("aiKeyInput").value = ""; await refreshKeyState(); setStatus("API-Schlüssel gespeichert."); }
    else { el("aiKeyState").textContent = "Fehler: " + ((r && r.error) || "unbekannt"); }
  });
  el("aiKeyClear").addEventListener("click", async () => {
    await window.claudeAPI.clearKey();
    await refreshKeyState();
    setStatus("API-Schlüssel entfernt.");
  });
  el("aiSetClose").addEventListener("click", () => el("aiSettingsDlg").close());
  el("aiKeyLink").addEventListener("click", (e) => { e.preventDefault(); window.electronAPI && window.electronAPI.openExternal(KEY_URL); });

  // Persistente Modellwahl
  try {
    const saved = localStorage.getItem("ai.model");
    if (saved) el("aiModel").value = saved;
  } catch (e) { }
  el("aiModel").addEventListener("change", () => { try { localStorage.setItem("ai.model", el("aiModel").value); } catch (e) { } });
})();
