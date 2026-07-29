/* =========================================================================
 * BESTER PDF Editor — Signatur (Fill & Sign)
 * Unterschrift zeichnen / tippen / als Bild importieren, optional lokal
 * speichern (localStorage) und als Bild-Anmerkung platzieren. Setzt auf die
 * vorhandene Bild-Pipeline auf: insertImage(blob) erzeugt ein skalier- und
 * verschiebbares image-Annot, das über pdf-lib mitgespeichert wird.
 * ========================================================================= */
"use strict";

(function () {
  const el = (id) => document.getElementById(id);
  const dlg = el("signDlg");
  if (!dlg || !el("btnSign")) return;

  const STORE_KEY = "besterpdf.signatures";
  const canvas = el("signCanvas");
  const ctx = canvas.getContext("2d");

  let mode = "draw";
  let selectedSaved = null; // dataURL einer angeklickten gespeicherten Signatur
  let imgDataURL = null;    // im Bild-Tab geladene Datei

  /* ------------------------- Zeichnen ---------------------------------- */

  let drawing = false, hasInk = false, last = null;

  function canvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top) * (canvas.height / r.height),
    };
  }
  function strokeStart(e) {
    e.preventDefault();
    drawing = true; hasInk = true; last = canvasPos(e);
    clearSavedSelection();
    canvas.setPointerCapture(e.pointerId);
  }
  function strokeMove(e) {
    if (!drawing) return;
    const p = canvasPos(e);
    ctx.strokeStyle = el("signColor").value;
    ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p;
  }
  function strokeEnd() { drawing = false; }

  canvas.addEventListener("pointerdown", strokeStart);
  canvas.addEventListener("pointermove", strokeMove);
  canvas.addEventListener("pointerup", strokeEnd);
  canvas.addEventListener("pointerleave", strokeEnd);
  el("signClear").addEventListener("click", () => { ctx.clearRect(0, 0, canvas.width, canvas.height); hasInk = false; });

  /* --------------------- Bild-Zuschnitt (Alpha) ------------------------ */
  // Schneidet transparente Ränder weg, damit die platzierte Signatur nicht in
  // einer großen leeren Box steckt.
  function trimmed(src) {
    const w = src.width, h = src.height;
    const data = src.getContext("2d").getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = 0, maxY = 0, found = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 12) {
          found = true;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) return null;
    const pad = 8;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    const ow = maxX - minX + 1, oh = maxY - minY + 1;
    const out = document.createElement("canvas");
    out.width = ow; out.height = oh;
    out.getContext("2d").drawImage(src, minX, minY, ow, oh, 0, 0, ow, oh);
    return out.toDataURL("image/png");
  }

  /* --------------------------- Tippen ---------------------------------- */

  function renderTyped(text, color) {
    const fontPx = 64;
    const font = `${fontPx}px "Segoe Script", "Brush Script MT", cursive`;
    const meas = document.createElement("canvas").getContext("2d");
    meas.font = font;
    const w = Math.ceil(meas.measureText(text).width) + 60;
    const h = Math.ceil(fontPx * 1.7);
    const c = document.createElement("canvas");
    c.width = Math.max(w, 20); c.height = h;
    const cx = c.getContext("2d");
    cx.font = font; cx.fillStyle = color; cx.textBaseline = "middle";
    cx.fillText(text, 30, h / 2);
    return trimmed(c);
  }

  function updateTypePreview() {
    const t = el("signTypeInput").value.trim();
    const box = el("signTypePreview");
    box.classList.remove("empty");
    if (!t) { box.innerHTML = ""; box.classList.add("empty"); box.textContent = "Vorschau"; return; }
    box.innerHTML = "";
    const span = document.createElement("span");
    span.className = "sign-type-text";
    span.style.color = el("signTypeColor").value;
    span.textContent = t;
    box.appendChild(span);
  }
  el("signTypeInput").addEventListener("input", () => { clearSavedSelection(); updateTypePreview(); });
  el("signTypeColor").addEventListener("input", updateTypePreview);

  /* ---------------------------- Bild ----------------------------------- */

  el("signPickImg").addEventListener("click", () => el("fileSignImg").click());
  el("fileSignImg").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      imgDataURL = rd.result;
      clearSavedSelection();
      const box = el("signImgPreview");
      box.innerHTML = "";
      const im = new Image(); im.src = imgDataURL; box.appendChild(im);
    };
    rd.readAsDataURL(f);
  });

  /* ------------------------ Tabs / Umschalten -------------------------- */

  function setMode(m) {
    mode = m;
    document.querySelectorAll(".sign-tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === m));
    document.querySelectorAll(".sign-pane").forEach((p) => (p.hidden = p.dataset.pane !== m));
  }
  document.querySelectorAll(".sign-tab").forEach((t) =>
    t.addEventListener("click", () => setMode(t.dataset.mode)));

  /* --------------------- Gespeicherte Signaturen ----------------------- */

  function loadSaved() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || "[]"); } catch (e) { return []; }
  }
  function storeSaved(list) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, 12))); } catch (e) { }
  }
  function clearSavedSelection() {
    selectedSaved = null;
    document.querySelectorAll(".sign-saved-item").forEach((i) => i.classList.remove("sel"));
  }
  function renderSaved() {
    const list = loadSaved();
    const wrap = el("signSaved");
    const listEl = el("signSavedList");
    wrap.hidden = !list.length;
    listEl.innerHTML = "";
    list.forEach((url, i) => {
      const item = document.createElement("div");
      item.className = "sign-saved-item";
      const im = document.createElement("img");
      im.src = url;
      im.addEventListener("click", () => {
        clearSavedSelection();
        selectedSaved = url;
        item.classList.add("sel");
      });
      const del = document.createElement("button");
      del.className = "sign-saved-del"; del.textContent = "×"; del.title = "Entfernen";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = loadSaved(); cur.splice(i, 1); storeSaved(cur);
        if (selectedSaved === url) selectedSaved = null;
        renderSaved();
      });
      item.appendChild(im); item.appendChild(del);
      listEl.appendChild(item);
    });
  }

  /* ---------------------- Aktuelle Signatur holen ---------------------- */
  // Liefert { dataURL, isNew }. isNew = frisch erstellt (kann gespeichert werden).
  function currentSignature() {
    if (selectedSaved) return { dataURL: selectedSaved, isNew: false };
    if (mode === "draw") {
      if (!hasInk) return null;
      return { dataURL: trimmed(canvas), isNew: true };
    }
    if (mode === "type") {
      const t = el("signTypeInput").value.trim();
      if (!t) return null;
      return { dataURL: renderTyped(t, el("signTypeColor").value), isNew: true };
    }
    if (mode === "image") {
      if (!imgDataURL) return null;
      return { dataURL: imgDataURL, isNew: true };
    }
    return null;
  }

  async function place() {
    const sig = currentSignature();
    if (!sig || !sig.dataURL) { setStatus("Bitte zuerst eine Signatur zeichnen, tippen oder wählen."); return; }
    if (sig.isNew && el("signSaveChk").checked) {
      const list = loadSaved();
      if (!list.includes(sig.dataURL)) { list.unshift(sig.dataURL); storeSaved(list); }
    }
    try {
      const blob = await (await fetch(sig.dataURL)).blob();
      dlg.close();
      await insertImage(blob); // zentriert, ausgewählt, ziehbar/skalierbar
      setStatus("Signatur platziert — an die richtige Stelle ziehen, Ecke zum Skalieren.");
    } catch (e) {
      setStatus("Signatur konnte nicht eingefügt werden: " + e.message);
    }
  }

  /* ------------------------------ Öffnen ------------------------------- */

  function openDialog() {
    ctx.clearRect(0, 0, canvas.width, canvas.height); hasInk = false;
    imgDataURL = null; el("signImgPreview").innerHTML = "";
    el("signTypeInput").value = ""; updateTypePreview();
    clearSavedSelection();
    setMode("draw");
    renderSaved();
    dlg.showModal();
  }

  el("btnSign").addEventListener("click", openDialog);
  el("signPlace").addEventListener("click", place);
  el("signClose").addEventListener("click", () => dlg.close());
})();
