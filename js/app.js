/* =========================================================================
 * BESTER PDF Editor — lokaler PDF-Editor (Vorbild: PDF-XChange)
 * Rendering: pdf.js  ·  Speichern/Bearbeiten: pdf-lib  ·  100 % offline
 * ========================================================================= */
"use strict";

pdfjsLib.GlobalWorkerOptions.workerSrc = "libs/pdf.worker.min.js";

/* ------------------------------ State ---------------------------------- */

const state = {
  sources: [],        // {bytes:Uint8Array, pdf:PDFDocumentProxy, name}
  pages: [],          // {id, srcIdx, pageIdx, extraRot, annots:[], pdfPage, text:null}
  images: {},         // id -> {bytes, mime, url, natW, natH}
  scale: 1.25,
  tool: "select",
  color: "#e11d1d",
  strokeW: 2,
  fontSize: 16,
  docName: "dokument.pdf",
  sel: null,          // {pageId, annotId}
  undo: [], redo: [],
  query: "",
  matches: [],        // [{pageId}]
  matchPos: -1,
  dirty: false,
  currentPage: 1,
};

let nextId = 1;
const uid = () => "a" + (nextId++);
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const deep = (o) => JSON.parse(JSON.stringify(o));
const norm360 = (r) => ((r % 360) + 360) % 360;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const viewer = $("#viewer");
const thumbsEl = $("#thumbs");

function pageById(id) { return state.pages.find((p) => p.id === id); }
function rotTotal(entry) { return norm360(entry.pdfPage.rotate + entry.extraRot); }
function vp1(entry) { return entry.pdfPage.getViewport({ scale: 1, rotation: rotTotal(entry) }); }

function setStatus(msg) { $("#stHint").textContent = msg || ""; }
function setDirty() { state.dirty = true; }

/* --------------------------- Datei öffnen ------------------------------- */

async function addSource(bytes, name) {
  const task = pdfjsLib.getDocument({ data: bytes.slice() });
  task.onPassword = (cb, reason) => {
    const p = prompt(reason === 2 ? "Falsches Passwort. Erneut versuchen:" : "Diese PDF ist geschützt. Passwort:");
    if (p === null) throw new Error("Abgebrochen");
    cb(p);
  };
  const pdf = await task.promise;
  state.sources.push({ bytes, pdf, name });
  return state.sources.length - 1;
}

async function appendPagesFromSource(srcIdx) {
  const pdf = state.sources[srcIdx].pdf;
  for (let i = 0; i < pdf.numPages; i++) {
    const pdfPage = await pdf.getPage(i + 1);
    state.pages.push({ id: uid(), srcIdx, pageIdx: i, extraRot: 0, annots: [], pdfPage, text: null });
  }
}

async function openFile(file, merge) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!merge) resetState();
    const srcIdx = await addSource(bytes, file.name);
    await appendPagesFromSource(srcIdx);
    if (!merge) {
      state.docName = file.name;
      document.body.classList.add("has-doc");
      $("#stDoc").textContent = file.name;
    } else {
      $("#stDoc").textContent = state.docName + " (+" + file.name + ")";
      setDirty();
    }
    rebuildUI();
    setStatus(merge ? `„${file.name}" angehängt.` : `${state.pages.length} Seiten geladen.`);
  } catch (err) {
    if (err && err.message !== "Abgebrochen") alert("PDF konnte nicht geöffnet werden:\n" + err.message);
  }
}

function resetState() {
  state.sources = []; state.pages = []; state.images = {};
  state.undo = []; state.redo = []; state.sel = null;
  state.query = ""; state.matches = []; state.matchPos = -1;
  state.dirty = false; state.currentPage = 1;
  $("#inpSearch").value = ""; $("#searchInfo").textContent = "";
}

/* --------------------------- Viewer / Seiten ---------------------------- */

let io = null;        // IntersectionObserver Seiten
let ioThumb = null;   // IntersectionObserver Thumbnails

function rebuildUI() {
  buildViewer();
  buildThumbs();
  $("#pageCount").textContent = state.pages.length;
  $("#inpPage").max = state.pages.length;
  updateCurrentPage();
}

function buildViewer() {
  if (io) io.disconnect();
  viewer.innerHTML = "";
  io = new IntersectionObserver(onPageIntersect, { root: viewer, rootMargin: "600px 0px" });

  for (const entry of state.pages) {
    const v = vp1(entry);
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.id = entry.id;
    el.innerHTML =
      `<canvas class="pageCanvas"></canvas>` +
      `<div class="textLayer"></div>` +
      `<svg class="annotSvg" xmlns="http://www.w3.org/2000/svg"></svg>` +
      `<div class="annotHtml"></div>` +
      `<div class="hitLayer"></div>`;
    sizePageDom(entry, el, v);
    bindPageEvents(entry, el);
    viewer.appendChild(el);
    entry._el = el;
    entry._rendered = false;
    io.observe(el);
    renderAnnots(entry);
  }
}

function sizePageDom(entry, el, v1) {
  const s = state.scale;
  const w = v1.width * s, h = v1.height * s;
  el.style.width = w + "px";
  el.style.height = h + "px";
  // Altes Canvas bis zum Re-Render mitskalieren (kein Sprung beim Zoomen)
  const canvas = el.querySelector("canvas.pageCanvas");
  if (canvas.width > 0) { canvas.style.width = w + "px"; canvas.style.height = h + "px"; }
  const svg = el.querySelector("svg.annotSvg");
  svg.setAttribute("width", w); svg.setAttribute("height", h);
  svg.setAttribute("viewBox", `0 0 ${v1.width} ${v1.height}`);
  const html = el.querySelector(".annotHtml");
  html.style.width = v1.width + "px"; html.style.height = v1.height + "px";
  html.style.transform = `scale(${s})`;
  const tl = el.querySelector(".textLayer");
  tl.style.setProperty("--scale-factor", s);
}

function onPageIntersect(entries) {
  for (const ie of entries) {
    const entry = pageById(ie.target.dataset.id);
    if (!entry) continue;
    if (ie.isIntersecting && !entry._rendered) renderPage(entry);
    else if (!ie.isIntersecting && entry._rendered && state.pages.length > 30) unrenderPage(entry);
  }
}

async function renderPage(entry) {
  if (entry._rendering) return;
  entry._rendering = true;
  const el = entry._el;
  try {
    const rot = rotTotal(entry);
    const scale = state.scale;
    const vp = entry.pdfPage.getViewport({ scale, rotation: rot });
    let os = Math.min(window.devicePixelRatio || 1, 3);
    // Canvas-Größe deckeln (Speicher)
    const maxPix = 16e6;
    if (vp.width * os * vp.height * os > maxPix) os = Math.sqrt(maxPix / (vp.width * vp.height));

    const canvas = el.querySelector("canvas.pageCanvas");
    canvas.width = Math.floor(vp.width * os);
    canvas.height = Math.floor(vp.height * os);
    canvas.style.width = vp.width + "px";
    canvas.style.height = vp.height + "px";
    const ctx = canvas.getContext("2d", { alpha: false });
    await entry.pdfPage.render({
      canvasContext: ctx, viewport: vp,
      transform: os !== 1 ? [os, 0, 0, os, 0, 0] : null,
    }).promise;

    // Textebene (Auswahl + Suche)
    const tl = el.querySelector(".textLayer");
    tl.innerHTML = "";
    tl.style.setProperty("--scale-factor", scale);
    const tc = await entry.pdfPage.getTextContent();
    await pdfjsLib.renderTextLayer({ textContentSource: tc, container: tl, viewport: vp }).promise;

    entry._rendered = true;
    entry._renderedScale = scale;
    entry._renderedRot = rot;
    if (state.query) highlightPage(entry);
  } catch (err) {
    console.error("Renderfehler Seite", err);
  } finally {
    entry._rendering = false;
  }
  // Hat sich Zoom/Drehung während des Renderns geändert? Dann nochmal.
  if (entry._rendered && (entry._renderedScale !== state.scale || entry._renderedRot !== rotTotal(entry))) {
    entry._rendered = false;
    renderPage(entry);
  }
}

/* Weit entfernte Seiten freigeben (Speicher bei großen Dokumenten) */
function unrenderPage(entry) {
  const el = entry._el;
  if (!el) return;
  const canvas = el.querySelector("canvas.pageCanvas");
  canvas.width = 0; canvas.height = 0;
  canvas.style.width = ""; canvas.style.height = "";
  el.querySelector(".textLayer").innerHTML = "";
  entry._rendered = false;
}

function invalidateAllPages() {
  for (const entry of state.pages) {
    if (!entry._el) continue;
    entry._rendered = false;
    sizePageDom(entry, entry._el, vp1(entry));
    io.unobserve(entry._el);
    io.observe(entry._el); // feuert erneut, rendert sichtbare Seiten
  }
  renderSelBox();
}

/* ------------------------------- Zoom ----------------------------------- */

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4];

function setZoom(scale, anchorRatio) {
  const ratio = anchorRatio ?? (viewer.scrollTop + viewer.clientHeight / 2) / Math.max(1, viewer.scrollHeight);
  state.scale = clamp(scale, 0.25, 6);
  $("#zoomLabel").textContent = Math.round(state.scale * 100) + "%";
  invalidateAllPages();
  requestAnimationFrame(() => {
    viewer.scrollTop = ratio * viewer.scrollHeight - viewer.clientHeight / 2;
  });
}
function zoomStep(dir) {
  const cur = state.scale;
  let next = dir > 0
    ? ZOOM_STEPS.find((z) => z > cur + 0.001) ?? cur * 1.25
    : [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001) ?? cur / 1.25;
  setZoom(next);
}
function fitWidth() {
  const entry = state.pages[state.currentPage - 1];
  if (!entry) return;
  setZoom((viewer.clientWidth - 48) / vp1(entry).width);
}
function fitPage() {
  const entry = state.pages[state.currentPage - 1];
  if (!entry) return;
  const v = vp1(entry);
  setZoom(Math.min((viewer.clientWidth - 48) / v.width, (viewer.clientHeight - 48) / v.height));
}

/* ------------------------- Aktuelle Seite ------------------------------- */

let scrollTick = false;
viewer && viewer.addEventListener("scroll", () => {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => { scrollTick = false; updateCurrentPage(); });
});

function updateCurrentPage() {
  const mid = viewer.scrollTop + viewer.clientHeight * 0.35;
  let cur = 1;
  for (let i = 0; i < state.pages.length; i++) {
    const el = state.pages[i]._el;
    if (!el) continue;
    if (el.offsetTop <= mid) cur = i + 1; else break;
  }
  state.currentPage = cur;
  if (document.activeElement !== $("#inpPage")) $("#inpPage").value = cur;
  $$("#thumbs .thumb").forEach((t, i) => t.classList.toggle("current", i === cur - 1));
}

function gotoPage(n) {
  const entry = state.pages[n - 1];
  if (!entry || !entry._el) return;
  viewer.scrollTop = entry._el.offsetTop - 16;
}

/* ---------------------------- Thumbnails -------------------------------- */

function buildThumbs() {
  if (ioThumb) ioThumb.disconnect();
  thumbsEl.innerHTML = "";
  ioThumb = new IntersectionObserver(onThumbIntersect, { root: thumbsEl, rootMargin: "300px 0px" });

  state.pages.forEach((entry, i) => {
    const t = document.createElement("div");
    t.className = "thumb";
    t.dataset.id = entry.id;
    t.innerHTML =
      `<canvas></canvas><span class="t-num">${i + 1}</span>` +
      `<div class="t-bar">` +
      `<button data-act="rotl" title="Links drehen">↺</button>` +
      `<button data-act="rotr" title="Rechts drehen">↻</button>` +
      `<button data-act="up" title="Nach oben">↑</button>` +
      `<button data-act="down" title="Nach unten">↓</button>` +
      `<button data-act="extract" title="Seite als PDF exportieren">⧉</button>` +
      `<button data-act="del" class="t-del" title="Seite löschen">🗑</button>` +
      `</div>`;
    t.addEventListener("click", (e) => {
      const act = e.target.dataset && e.target.dataset.act;
      if (act) { e.stopPropagation(); pageAction(entry.id, act); return; }
      gotoPage(state.pages.indexOf(pageById(entry.id)) + 1);
    });
    thumbsEl.appendChild(t);
    entry._thumbEl = t;
    entry._thumbRendered = false;
    ioThumb.observe(t);
  });
  updateCurrentPage();
}

function onThumbIntersect(entries) {
  for (const ie of entries) {
    const entry = pageById(ie.target.dataset.id);
    if (entry && ie.isIntersecting && !entry._thumbRendered) renderThumb(entry);
  }
}

async function renderThumb(entry) {
  if (entry._thumbRendering) return;
  entry._thumbRendering = true;
  try {
    const v = vp1(entry);
    const scale = 150 / v.width;
    const vp = entry.pdfPage.getViewport({ scale, rotation: rotTotal(entry) });
    const canvas = entry._thumbEl.querySelector("canvas");
    canvas.width = Math.floor(vp.width * 2);
    canvas.height = Math.floor(vp.height * 2);
    await entry.pdfPage.render({
      canvasContext: canvas.getContext("2d", { alpha: false }),
      viewport: vp, transform: [2, 0, 0, 2, 0, 0],
    }).promise;
    entry._thumbRendered = true;
  } catch (e) { console.error(e); }
  finally { entry._thumbRendering = false; }
}

/* --------------------------- Seiten-Aktionen ---------------------------- */

async function pageAction(pageId, act) {
  const entry = pageById(pageId);
  if (!entry) return;
  const idx = state.pages.indexOf(entry);

  if (act === "rotl" || act === "rotr") {
    rotatePage(entry, act === "rotr" ? 90 : -90);
  } else if (act === "up" && idx > 0) {
    [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
    setDirty(); rebuildUI(); gotoPage(idx);
  } else if (act === "down" && idx < state.pages.length - 1) {
    [state.pages[idx + 1], state.pages[idx]] = [state.pages[idx], state.pages[idx + 1]];
    setDirty(); rebuildUI(); gotoPage(idx + 2);
  } else if (act === "del") {
    if (state.pages.length === 1) { alert("Die letzte Seite kann nicht gelöscht werden."); return; }
    if (!confirm(`Seite ${idx + 1} wirklich löschen?`)) return;
    state.pages.splice(idx, 1);
    if (state.sel && state.sel.pageId === pageId) state.sel = null;
    setDirty(); rebuildUI(); gotoPage(Math.min(idx + 1, state.pages.length));
  } else if (act === "extract") {
    const base = state.docName.replace(/\.pdf$/i, "");
    await exportPdf([entry], `${base}_Seite${idx + 1}.pdf`);
    setStatus(`Seite ${idx + 1} exportiert.`);
  }
}

function rotatePage(entry, delta) {
  const oldRot = rotTotal(entry);
  entry.extraRot = norm360(entry.extraRot + delta);
  const newRot = rotTotal(entry);
  remapAnnotsForRotation(entry, oldRot, newRot);
  setDirty();
  if (entry._el) {
    entry._rendered = false;
    sizePageDom(entry, entry._el, vp1(entry));
    renderPage(entry);
    renderAnnots(entry);
  }
  entry._thumbRendered = false;
  renderThumb(entry);
  renderSelBox();
}

function remapAnnotsForRotation(entry, oldRot, newRot) {
  const vpo = entry.pdfPage.getViewport({ scale: 1, rotation: oldRot });
  const vpn = entry.pdfPage.getViewport({ scale: 1, rotation: newRot });
  const m = (x, y) => {
    const p = vpo.convertToPdfPoint(x, y);
    return vpn.convertToViewportPoint(p[0], p[1]);
  };
  for (const a of entry.annots) {
    if (a.type === "path") {
      a.points = a.points.map((p) => { const q = m(p.x, p.y); return { x: q[0], y: q[1] }; });
    } else if (a.type === "line" || a.type === "arrow") {
      const p1 = m(a.x1, a.y1), p2 = m(a.x2, a.y2);
      a.x1 = p1[0]; a.y1 = p1[1]; a.x2 = p2[0]; a.y2 = p2[1];
    } else if (a.type === "rect" || a.type === "ellipse" || a.type === "whiteout") {
      const c1 = m(a.x, a.y), c2 = m(a.x + a.w, a.y + a.h);
      a.x = Math.min(c1[0], c2[0]); a.y = Math.min(c1[1], c2[1]);
      a.w = Math.abs(c2[0] - c1[0]); a.h = Math.abs(c2[1] - c1[1]);
    } else if (a.type === "image") {
      const c = m(a.x + a.w / 2, a.y + a.h / 2); // Größe/Ausrichtung behalten, Mitte neu
      a.x = c[0] - a.w / 2; a.y = c[1] - a.h / 2;
    } else if (a.type === "text") {
      const c = m(a.x, a.y);
      a.x = c[0]; a.y = c[1];
    }
  }
}

async function addBlankPage() {
  const doc = await PDFLib.PDFDocument.create();
  doc.addPage([595.28, 841.89]); // A4
  const bytes = await doc.save();
  const srcIdx = await addSource(new Uint8Array(bytes), "Leere Seite");
  await appendPagesFromSource(srcIdx);
  setDirty(); rebuildUI();
  gotoPage(state.pages.length);
  setStatus("Leere Seite eingefügt.");
}

/* ------------------------ Anmerkungen: Rendern -------------------------- */

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function svgForAnnot(a) {
  const common = `class="annot-el" data-id="${a.id}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
  switch (a.type) {
    case "path": {
      if (!a.points.length) return "";
      const d = "M " + a.points.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" L ");
      const extra = a.blend ? `style="mix-blend-mode:multiply" stroke-opacity="${a.opacity}"` : "";
      return `<path ${common} d="${d}" stroke="${esc(a.color)}" stroke-width="${a.width}" ${extra}/>`;
    }
    case "line":
      return `<line ${common} x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    case "arrow": {
      const h = arrowHead(a);
      return `<path ${common} d="M ${a.x1} ${a.y1} L ${a.x2} ${a.y2} M ${a.x2} ${a.y2} L ${h[0].x} ${h[0].y} M ${a.x2} ${a.y2} L ${h[1].x} ${h[1].y}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    }
    case "rect":
      return `<rect ${common} x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    case "ellipse":
      return `<ellipse ${common} cx="${a.x + a.w / 2}" cy="${a.y + a.h / 2}" rx="${a.w / 2}" ry="${a.h / 2}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    case "whiteout":
      return `<rect ${common} x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" fill="#ffffff" stroke="#d5d5d5" stroke-width="0.5"/>`;
  }
  return "";
}

function arrowHead(a) {
  const dx = a.x2 - a.x1, dy = a.y2 - a.y1;
  const len = Math.hypot(dx, dy) || 1;
  const hl = Math.max(10, a.width * 4);
  const ang = Math.atan2(dy, dx);
  const mk = (da) => ({ x: a.x2 - hl * Math.cos(ang + da), y: a.y2 - hl * Math.sin(ang + da) });
  return [mk(0.5), mk(-0.5)];
}

function renderAnnots(entry) {
  const el = entry._el;
  if (!el) return;
  const svg = el.querySelector("svg.annotSvg");
  const html = el.querySelector(".annotHtml");
  svg.innerHTML = entry.annots.map(svgForAnnot).join("");
  html.innerHTML = "";
  for (const a of entry.annots) {
    if (a.type === "text") {
      const d = document.createElement("div");
      d.className = "txtAnnot";
      d.dataset.id = a.id;
      d.style.left = a.x + "px";
      d.style.top = a.y + "px";
      d.style.fontSize = a.size + "px";
      d.style.color = a.color;
      d.textContent = a.text;
      html.appendChild(d);
      a._w = d.offsetWidth; a._h = d.offsetHeight;
    } else if (a.type === "image") {
      const img = document.createElement("img");
      img.className = "imgAnnot";
      img.dataset.id = a.id;
      img.src = state.images[a.imgId].url;
      img.draggable = false;
      img.style.left = a.x + "px"; img.style.top = a.y + "px";
      img.style.width = a.w + "px"; img.style.height = a.h + "px";
      html.appendChild(img);
    }
  }
  renderSelBox();
}

/* --------------------- Auswahl / Verschieben / Größe -------------------- */

function annotBBox(a) {
  switch (a.type) {
    case "path": {
      const xs = a.points.map((p) => p.x), ys = a.points.map((p) => p.y);
      const pad = a.width / 2 + 2;
      return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
    }
    case "line": case "arrow": {
      const pad = a.width + 4;
      return { x: Math.min(a.x1, a.x2) - pad, y: Math.min(a.y1, a.y2) - pad, w: Math.abs(a.x2 - a.x1) + 2 * pad, h: Math.abs(a.y2 - a.y1) + 2 * pad };
    }
    case "text": return { x: a.x, y: a.y, w: a._w || 40, h: a._h || a.size * 1.3 };
    default: return { x: a.x, y: a.y, w: a.w, h: a.h };
  }
}

const RESIZABLE = new Set(["rect", "ellipse", "whiteout", "image"]);

function renderSelBox() {
  $$(".selBox").forEach((e) => e.remove());
  if (!state.sel) return;
  const entry = pageById(state.sel.pageId);
  if (!entry || !entry._el) { state.sel = null; return; }
  const a = entry.annots.find((x) => x.id === state.sel.annotId);
  if (!a) { state.sel = null; return; }
  const b = annotBBox(a);
  const s = state.scale;
  const box = document.createElement("div");
  box.className = "selBox";
  box.style.left = b.x * s - 3 + "px";
  box.style.top = b.y * s - 3 + "px";
  box.style.width = b.w * s + 6 + "px";
  box.style.height = b.h * s + 6 + "px";
  if (RESIZABLE.has(a.type)) {
    const h = document.createElement("div");
    h.className = "selHandle";
    h.addEventListener("pointerdown", (e) => startResize(entry, a, e));
    box.appendChild(h);
  }
  entry._el.appendChild(box);
}

function selectAnnot(entry, annotId) {
  state.sel = annotId ? { pageId: entry.id, annotId } : null;
  renderSelBox();
}

function deleteSelected() {
  if (!state.sel) return;
  const entry = pageById(state.sel.pageId);
  if (!entry) return;
  const before = deep(entry.annots);
  entry.annots = entry.annots.filter((a) => a.id !== state.sel.annotId);
  pushUndo(entry, before);
  state.sel = null;
  renderAnnots(entry);
}

/* Verschieben per Pointer (Auswahl-Werkzeug) */
let drag = null;

function startMove(entry, a, e) {
  e.preventDefault(); e.stopPropagation();
  selectAnnot(entry, a.id);
  drag = {
    kind: "move", entry, a,
    startX: e.clientX, startY: e.clientY,
    before: deep(entry.annots),
    orig: deep(a),
  };
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", onDragEnd, { once: true });
}

function startResize(entry, a, e) {
  e.preventDefault(); e.stopPropagation();
  drag = {
    kind: "resize", entry, a,
    startX: e.clientX, startY: e.clientY,
    before: deep(entry.annots),
    orig: deep(a),
  };
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", onDragEnd, { once: true });
}

function onDragMove(e) {
  if (!drag) return;
  const s = state.scale;
  const dx = (e.clientX - drag.startX) / s;
  const dy = (e.clientY - drag.startY) / s;
  const a = drag.a, o = drag.orig;
  if (drag.kind === "move") {
    if (a.type === "path") a.points = o.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    else if (a.type === "line" || a.type === "arrow") { a.x1 = o.x1 + dx; a.y1 = o.y1 + dy; a.x2 = o.x2 + dx; a.y2 = o.y2 + dy; }
    else { a.x = o.x + dx; a.y = o.y + dy; }
  } else {
    a.w = Math.max(8, o.w + dx);
    a.h = Math.max(8, o.h + dy);
    if (a.type === "image" && e.shiftKey) a.h = a.w * (o.h / o.w);
  }
  renderAnnots(drag.entry);
}

function onDragEnd() {
  window.removeEventListener("pointermove", onDragMove);
  if (drag) {
    const changed = JSON.stringify(drag.a) !== JSON.stringify(drag.orig);
    if (changed) pushUndo(drag.entry, drag.before);
    renderAnnots(drag.entry);
  }
  drag = null;
}

/* ------------------------ Zeichnen (Hit-Layer) --------------------------- */

function bindPageEvents(entry, el) {
  const hit = el.querySelector(".hitLayer");
  hit.addEventListener("pointerdown", (e) => onHitDown(entry, el, e));

  // Auswahl-Werkzeug: Klick auf SVG-Formen
  el.querySelector("svg.annotSvg").addEventListener("pointerdown", (e) => {
    if (state.tool !== "select") return;
    const id = e.target.dataset && e.target.dataset.id;
    if (!id) return;
    const a = entry.annots.find((x) => x.id === id);
    if (a) startMove(entry, a, e);
  });

  // Text- und Bild-Anmerkungen (HTML-Ebene)
  const html = el.querySelector(".annotHtml");
  html.addEventListener("pointerdown", (e) => {
    if (state.tool !== "select") return;
    const t = e.target;
    if (t.classList.contains("editing")) return;
    const id = t.dataset && t.dataset.id;
    if (!id) return;
    const a = entry.annots.find((x) => x.id === id);
    if (a) startMove(entry, a, e);
  });
  html.addEventListener("dblclick", (e) => {
    const t = e.target;
    if (!t.classList.contains("txtAnnot")) return;
    const a = entry.annots.find((x) => x.id === t.dataset.id);
    if (a) startEditText(entry, a, t);
  });

  // Klick auf leere Fläche: Auswahl aufheben
  el.addEventListener("pointerdown", (e) => {
    if (state.tool === "select" && (e.target.tagName === "CANVAS" || e.target.classList.contains("textLayer") || e.target.closest(".textLayer")))
      selectAnnot(entry, null);
  });
}

function hitCoords(el, e) {
  const r = el.getBoundingClientRect();
  return { x: (e.clientX - r.left) / state.scale, y: (e.clientY - r.top) / state.scale };
}

function onHitDown(entry, el, e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const tool = state.tool;
  const p0 = hitCoords(el, e);
  const svg = el.querySelector("svg.annotSvg");

  if (tool === "text") {
    createTextAnnot(entry, p0);
    return;
  }

  const before = deep(entry.annots);
  let a = null;

  if (tool === "pen" || tool === "highlight") {
    a = {
      id: uid(), type: "path", points: [p0],
      color: tool === "highlight" ? state.color : state.color,
      width: tool === "highlight" ? Math.max(12, state.strokeW * 4) : state.strokeW,
      opacity: tool === "highlight" ? 0.45 : 1,
      blend: tool === "highlight",
    };
  } else if (tool === "line" || tool === "arrow") {
    a = { id: uid(), type: tool, x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y, color: state.color, width: state.strokeW };
  } else if (tool === "rect" || tool === "ellipse" || tool === "whiteout") {
    a = { id: uid(), type: tool, x: p0.x, y: p0.y, w: 0, h: 0, color: state.color, width: state.strokeW };
  } else {
    return;
  }

  entry.annots.push(a);
  const hit = el.querySelector(".hitLayer");
  hit.setPointerCapture(e.pointerId);

  const move = (ev) => {
    const p = hitCoords(el, ev);
    if (a.type === "path") {
      const last = a.points[a.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) > 0.7) a.points.push(p);
    } else if (a.type === "line" || a.type === "arrow") {
      a.x2 = p.x; a.y2 = p.y;
      if (ev.shiftKey) { // gerade Linien einrasten
        const dx = a.x2 - a.x1, dy = a.y2 - a.y1;
        if (Math.abs(dx) > Math.abs(dy)) a.y2 = a.y1; else a.x2 = a.x1;
      }
    } else {
      a.x = Math.min(p0.x, p.x); a.y = Math.min(p0.y, p.y);
      a.w = Math.abs(p.x - p0.x); a.h = Math.abs(p.y - p0.y);
      if (ev.shiftKey) { a.w = a.h = Math.max(a.w, a.h); }
    }
    svg.innerHTML = entry.annots.map(svgForAnnot).join("");
  };

  const up = () => {
    hit.removeEventListener("pointermove", move);
    // Mini-Geste = verwerfen
    const b = annotBBox(a);
    const tiny = (a.type === "path" && a.points.length < 2) || (a.type !== "path" && b.w < 3 && b.h < 3);
    if (tiny) entry.annots.pop();
    else { pushUndo(entry, before); setDirty(); }
    renderAnnots(entry);
  };

  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerup", up, { once: true });
  svg.innerHTML = entry.annots.map(svgForAnnot).join("");
}

/* --------------------------- Text-Anmerkungen --------------------------- */

function createTextAnnot(entry, p) {
  const before = deep(entry.annots);
  const a = { id: uid(), type: "text", x: p.x, y: p.y, text: "", color: state.color, size: state.fontSize };
  entry.annots.push(a);
  entry._textBefore = before;
  renderAnnots(entry);
  const div = entry._el.querySelector(`.txtAnnot[data-id="${a.id}"]`);
  if (div) startEditText(entry, a, div, true);
}

function startEditText(entry, a, div, isNew) {
  div.contentEditable = "true";
  div.classList.add("editing");
  div.focus();
  // Cursor ans Ende
  const range = document.createRange();
  range.selectNodeContents(div);
  range.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges(); sel.addRange(range);

  const finish = () => {
    div.removeEventListener("blur", finish);
    div.contentEditable = "false";
    div.classList.remove("editing");
    const txt = div.innerText.replace(/ /g, " ").replace(/\n$/, "");
    const before = isNew ? entry._textBefore : deep(entry.annots.map((x) => x.id === a.id ? { ...x, text: a.text } : x));
    a.text = txt;
    if (!txt.trim()) {
      entry.annots = entry.annots.filter((x) => x.id !== a.id);
      if (!isNew) pushUndo(entry, before);
    } else {
      pushUndo(entry, before); setDirty();
    }
    entry._textBefore = null;
    renderAnnots(entry);
  };
  div.addEventListener("blur", finish);
  div.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); div.blur(); }
    e.stopPropagation();
  });
}

/* ------------------------------ Bilder ---------------------------------- */

async function insertImage(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = file.type;
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const dims = await new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = rej;
    im.src = url;
  });
  const id = uid();
  state.images[id] = { bytes, mime, url, natW: dims.w, natH: dims.h };

  const entry = state.pages[state.currentPage - 1];
  if (!entry) return;
  const v = vp1(entry);
  const w = Math.min(300, v.width * 0.5);
  const h = w * (dims.h / dims.w);
  const before = deep(entry.annots);
  const a = { id: uid(), type: "image", imgId: id, x: (v.width - w) / 2, y: (v.height - h) / 2, w, h };
  entry.annots.push(a);
  pushUndo(entry, before); setDirty();
  setTool("select");
  renderAnnots(entry);
  selectAnnot(entry, a.id);
  setStatus("Bild eingefügt — ziehen zum Verschieben, Ecke zum Skalieren.");
}

/* --------------------------- Undo / Redo -------------------------------- */

function pushUndo(entry, before) {
  state.undo.push({ pageId: entry.id, before, after: deep(entry.annots) });
  if (state.undo.length > 100) state.undo.shift();
  state.redo = [];
  setDirty();
  updateUndoButtons();
}

function doUndo() {
  const op = state.undo.pop();
  if (!op) return;
  const entry = pageById(op.pageId);
  if (entry) {
    state.redo.push(op);
    entry.annots = deep(op.before);
    state.sel = null;
    renderAnnots(entry);
  }
  updateUndoButtons();
}

function doRedo() {
  const op = state.redo.pop();
  if (!op) return;
  const entry = pageById(op.pageId);
  if (entry) {
    state.undo.push(op);
    entry.annots = deep(op.after);
    state.sel = null;
    renderAnnots(entry);
  }
  updateUndoButtons();
}

function updateUndoButtons() {
  $("#btnUndo").disabled = !state.undo.length;
  $("#btnRedo").disabled = !state.redo.length;
}

/* ------------------------------- Suche ---------------------------------- */

async function getPageText(entry) {
  if (entry.text === null) {
    const tc = await entry.pdfPage.getTextContent();
    entry.text = tc.items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join("").toLowerCase();
  }
  return entry.text;
}

async function doSearch(q) {
  state.query = q.trim().toLowerCase();
  state.matches = [];
  state.matchPos = -1;
  if (!state.query) {
    $("#searchInfo").textContent = "";
    $$(".textLayer .hl").forEach((s) => s.classList.remove("hl", "hl-cur"));
    return;
  }
  for (const entry of state.pages) {
    const text = await getPageText(entry);
    let i = -1;
    while ((i = text.indexOf(state.query, i + 1)) !== -1) state.matches.push({ pageId: entry.id });
  }
  if (state.matches.length) gotoMatch(0);
  else $("#searchInfo").textContent = "0 Treffer";
}

function gotoMatch(pos) {
  if (!state.matches.length) return;
  state.matchPos = ((pos % state.matches.length) + state.matches.length) % state.matches.length;
  $("#searchInfo").textContent = `${state.matchPos + 1}/${state.matches.length}`;
  const pageId = state.matches[state.matchPos].pageId;
  const entry = pageById(pageId);
  const idx = state.pages.indexOf(entry);
  gotoPage(idx + 1);
  // Alle Seiten neu markieren (aktuelle Treffer-Seite hervorheben)
  for (const p of state.pages) if (p._rendered) highlightPage(p);
}

function highlightPage(entry) {
  const el = entry._el;
  if (!el) return;
  const cur = state.matches[state.matchPos];
  const isCurPage = cur && cur.pageId === entry.id;
  el.querySelectorAll(".textLayer span").forEach((span) => {
    span.classList.remove("hl", "hl-cur");
    if (state.query && span.textContent.toLowerCase().includes(state.query)) {
      span.classList.add("hl");
      if (isCurPage) span.classList.add("hl-cur");
    }
  });
}

/* --------------------------- Export (pdf-lib) --------------------------- */

const WINANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
function sanitizeWinAnsi(s) {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255) || WINANSI_EXTRA.includes(ch)) out += ch;
    else out += "?";
  }
  return out;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

async function exportPdf(entries, filename) {
  const { PDFDocument, StandardFonts, degrees, rgb, LineCapStyle, BlendMode } = PDFLib;
  setStatus("Exportiere PDF …");
  try {
    const out = await PDFDocument.create();
    out.setProducer("BESTER PDF Editor");
    out.setModificationDate(new Date());
    const font = await out.embedFont(StandardFonts.Helvetica);
    const libDocs = new Map();
    const embeddedImgs = new Map();

    const getLib = async (srcIdx) => {
      if (!libDocs.has(srcIdx)) {
        libDocs.set(srcIdx, await PDFDocument.load(state.sources[srcIdx].bytes, { ignoreEncryption: true }));
      }
      return libDocs.get(srcIdx);
    };

    for (const entry of entries) {
      const libDoc = await getLib(entry.srcIdx);
      const [page] = await out.copyPages(libDoc, [entry.pageIdx]);
      out.addPage(page);
      const rot = rotTotal(entry);
      page.setRotation(degrees(rot));

      if (!entry.annots.length) continue;

      const vp = vp1(entry);
      const mb = page.getMediaBox();
      const topY = mb.y + mb.height;
      const toPdf = (x, y) => vp.convertToPdfPoint(x, y);
      const sv = (x, y) => {
        const [X, Y] = toPdf(x, y);
        return `${(X - mb.x).toFixed(2)},${(topY - Y).toFixed(2)}`;
      };
      const svgOpts = { x: mb.x, y: topY };

      for (const a of entry.annots) {
        if (a.type === "path" && a.points.length > 1) {
          const d = "M" + a.points.map((p) => sv(p.x, p.y)).join(" L");
          page.drawSvgPath(d, {
            ...svgOpts, borderColor: hexToRgb(a.color), borderWidth: a.width,
            borderOpacity: a.opacity ?? 1,
            borderLineCap: LineCapStyle.Round,
            blendMode: a.blend ? BlendMode.Multiply : undefined,
          });
        } else if (a.type === "line") {
          page.drawSvgPath(`M${sv(a.x1, a.y1)} L${sv(a.x2, a.y2)}`, {
            ...svgOpts, borderColor: hexToRgb(a.color), borderWidth: a.width, borderLineCap: LineCapStyle.Round,
          });
        } else if (a.type === "arrow") {
          const h = arrowHead(a);
          const d = `M${sv(a.x1, a.y1)} L${sv(a.x2, a.y2)} M${sv(h[0].x, h[0].y)} L${sv(a.x2, a.y2)} L${sv(h[1].x, h[1].y)}`;
          page.drawSvgPath(d, {
            ...svgOpts, borderColor: hexToRgb(a.color), borderWidth: a.width, borderLineCap: LineCapStyle.Round,
          });
        } else if (a.type === "rect" || a.type === "whiteout") {
          const d = `M${sv(a.x, a.y)} L${sv(a.x + a.w, a.y)} L${sv(a.x + a.w, a.y + a.h)} L${sv(a.x, a.y + a.h)} Z`;
          if (a.type === "whiteout") {
            page.drawSvgPath(d, { ...svgOpts, color: rgb(1, 1, 1), borderWidth: 0 });
          } else {
            page.drawSvgPath(d, { ...svgOpts, borderColor: hexToRgb(a.color), borderWidth: a.width });
          }
        } else if (a.type === "ellipse") {
          const cx = a.x + a.w / 2, cy = a.y + a.h / 2, rx = a.w / 2, ry = a.h / 2;
          const k = 0.552284749831;
          const d =
            `M${sv(cx + rx, cy)} ` +
            `C${sv(cx + rx, cy + k * ry)} ${sv(cx + k * rx, cy + ry)} ${sv(cx, cy + ry)} ` +
            `C${sv(cx - k * rx, cy + ry)} ${sv(cx - rx, cy + k * ry)} ${sv(cx - rx, cy)} ` +
            `C${sv(cx - rx, cy - k * ry)} ${sv(cx - k * rx, cy - ry)} ${sv(cx, cy - ry)} ` +
            `C${sv(cx + k * rx, cy - ry)} ${sv(cx + rx, cy - k * ry)} ${sv(cx + rx, cy)} Z`;
          page.drawSvgPath(d, { ...svgOpts, borderColor: hexToRgb(a.color), borderWidth: a.width });
        } else if (a.type === "text" && a.text.trim()) {
          const lines = a.text.split("\n");
          const lh = a.size * 1.25;
          for (let i = 0; i < lines.length; i++) {
            if (!lines[i]) continue;
            const [X, Y] = toPdf(a.x, a.y + a.size * 0.93 + i * lh);
            page.drawText(sanitizeWinAnsi(lines[i]), {
              x: X, y: Y, size: a.size, font,
              color: hexToRgb(a.color), rotate: degrees(rot),
            });
          }
        } else if (a.type === "image") {
          const info = state.images[a.imgId];
          if (!info) continue;
          if (!embeddedImgs.has(a.imgId)) {
            embeddedImgs.set(a.imgId, info.mime === "image/png"
              ? await out.embedPng(info.bytes) : await out.embedJpg(info.bytes));
          }
          const [X, Y] = toPdf(a.x, a.y + a.h); // Bildschirm-Ecke unten links
          page.drawImage(embeddedImgs.get(a.imgId), {
            x: X, y: Y, width: a.w, height: a.h, rotate: degrees(rot),
          });
        }
      }
    }

    const bytes = await out.save();
    const blob = new Blob([bytes], { type: "application/pdf" });
    const aEl = document.createElement("a");
    aEl.href = URL.createObjectURL(blob);
    aEl.download = filename;
    aEl.click();
    setTimeout(() => URL.revokeObjectURL(aEl.href), 30000);
    setStatus(`Gespeichert: ${filename}`);
    return true;
  } catch (err) {
    console.error(err);
    alert("Export fehlgeschlagen:\n" + err.message);
    setStatus("Export fehlgeschlagen.");
    return false;
  }
}

async function saveAll() {
  if (!state.pages.length) return;
  const base = state.docName.replace(/\.pdf$/i, "");
  const ok = await exportPdf(state.pages, base + "_bearbeitet.pdf");
  if (ok) state.dirty = false;
}

/* ------------------------------ Werkzeuge ------------------------------- */

const TOOL_HINTS = {
  select: "Anmerkung anklicken: verschieben · Doppelklick auf Text: bearbeiten · Entf: löschen",
  pen: "Ziehen zum freien Zeichnen",
  highlight: "Über Text ziehen zum Markieren",
  line: "Ziehen für eine Linie · Shift: gerade",
  arrow: "Ziehen für einen Pfeil · Shift: gerade",
  rect: "Rechteck aufziehen · Shift: Quadrat",
  ellipse: "Ellipse aufziehen · Shift: Kreis",
  text: "Auf die Seite klicken und Text tippen",
  whiteout: "Bereich aufziehen, der weiß abgedeckt wird",
};

function setTool(tool) {
  state.tool = tool;
  document.body.className = document.body.className.replace(/\btool-\S+/g, "").trim();
  document.body.classList.add("tool-" + tool);
  if (state.pages.length) document.body.classList.add("has-doc");
  $$(".tool-btn").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  if (tool !== "select") selectAnnot({ id: null }, null);
  setStatus(TOOL_HINTS[tool] || "");
}

/* ------------------------------ Events ---------------------------------- */

function wireEvents() {
  $("#btnOpen").addEventListener("click", () => $("#fileOpen").click());
  $("#btnOpen2").addEventListener("click", () => $("#fileOpen").click());
  $("#btnMerge").addEventListener("click", () => $("#fileMerge").click());
  $("#btnSave").addEventListener("click", saveAll);
  $("#btnImage").addEventListener("click", () => $("#fileImage").click());
  $("#btnAddBlank").addEventListener("click", addBlankPage);
  $("#btnHelp").addEventListener("click", () => $("#helpDlg").showModal());

  $("#fileOpen").addEventListener("change", (e) => {
    if (e.target.files[0]) openFile(e.target.files[0], false);
    e.target.value = "";
  });
  $("#fileMerge").addEventListener("change", (e) => {
    if (e.target.files[0]) openFile(e.target.files[0], true);
    e.target.value = "";
  });
  $("#fileImage").addEventListener("change", (e) => {
    if (e.target.files[0]) insertImage(e.target.files[0]);
    e.target.value = "";
  });

  $$(".tool-btn").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));

  $("#inpColor").addEventListener("input", (e) => { state.color = e.target.value; applyStyleToSelection(); });
  $("#inpWidth").addEventListener("change", (e) => { state.strokeW = +e.target.value; applyStyleToSelection(); });
  $("#inpFontSize").addEventListener("change", (e) => { state.fontSize = +e.target.value; applyStyleToSelection(); });

  $("#btnUndo").addEventListener("click", doUndo);
  $("#btnRedo").addEventListener("click", doRedo);

  $("#btnZoomIn").addEventListener("click", () => zoomStep(1));
  $("#btnZoomOut").addEventListener("click", () => zoomStep(-1));
  $("#btnFitWidth").addEventListener("click", fitWidth);
  $("#btnFitPage").addEventListener("click", fitPage);

  $("#inpPage").addEventListener("change", (e) => gotoPage(clamp(+e.target.value || 1, 1, state.pages.length)));

  let searchTimer = null;
  $("#inpSearch").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => doSearch(e.target.value), 300);
  });
  $("#inpSearch").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); gotoMatch(state.matchPos + (e.shiftKey ? -1 : 1)); }
    if (e.key === "Escape") { e.target.value = ""; doSearch(""); viewer.focus(); }
    e.stopPropagation();
  });
  $("#btnSearchNext").addEventListener("click", () => gotoMatch(state.matchPos + 1));
  $("#btnSearchPrev").addEventListener("click", () => gotoMatch(state.matchPos - 1));

  // Drag & Drop
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
    if ([...e.dataTransfer.items].some((i) => i.type === "application/pdf" || i.kind === "file"))
      document.body.classList.add("dragging");
  });
  window.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) document.body.classList.remove("dragging");
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    document.body.classList.remove("dragging");
    const files = [...e.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!files.length) return;
    const hasDoc = state.pages.length > 0;
    files.forEach((f, i) => openFile(f, hasDoc || i > 0));
  });

  // Strg+Mausrad = Zoom
  viewer.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(state.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }, { passive: false });

  // Tastatur
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    const typing = t.isContentEditable || t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA";

    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === "o") { e.preventDefault(); $("#fileOpen").click(); }
      else if (k === "s") { e.preventDefault(); saveAll(); }
      else if (k === "f") { e.preventDefault(); $("#inpSearch").focus(); $("#inpSearch").select(); }
      else if (k === "z" && !typing) { e.preventDefault(); doUndo(); }
      else if (k === "y" && !typing) { e.preventDefault(); doRedo(); }
      else if (k === "+" || k === "=") { e.preventDefault(); zoomStep(1); }
      else if (k === "-") { e.preventDefault(); zoomStep(-1); }
      return;
    }
    if (typing) return;

    const toolKeys = { v: "select", p: "pen", h: "highlight", l: "line", a: "arrow", r: "rect", e: "ellipse", t: "text", w: "whiteout" };
    const k = e.key.toLowerCase();
    if (toolKeys[k] && state.pages.length) { setTool(toolKeys[k]); return; }
    if (e.key === "Delete" || e.key === "Backspace") { if (state.sel) { e.preventDefault(); deleteSelected(); } }
    if (e.key === "Escape") {
      if (state.sel) selectAnnot({ id: null }, null);
      else setTool("select");
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  window.addEventListener("resize", () => renderSelBox());
}

/* Farbe/Stärke/Größe auf ausgewählte Anmerkung anwenden */
function applyStyleToSelection() {
  if (!state.sel) return;
  const entry = pageById(state.sel.pageId);
  if (!entry) return;
  const a = entry.annots.find((x) => x.id === state.sel.annotId);
  if (!a) return;
  const before = deep(entry.annots);
  if ("color" in a && a.type !== "whiteout" && a.type !== "image") a.color = state.color;
  if ("width" in a && a.type !== "text") a.width = state.strokeW;
  if (a.type === "text") a.size = state.fontSize;
  pushUndo(entry, before);
  renderAnnots(entry);
}

/* ------------------------------- Start ---------------------------------- */

setTool("select");
wireEvents();
updateUndoButtons();
setStatus("PDF öffnen oder per Drag & Drop hierher ziehen.");
