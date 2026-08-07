/* =========================================================================
 * DeltaPDF — lokaler PDF-Editor (Vorbild: PDF-XChange)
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
  docDir: null,       // Ursprungsordner (nur Electron) — Vorgabe beim Speichern
  docPath: null,      // Voller Pfad der geöffneten Datei (nur Electron) — Ziel beim Überschreiben
  sel: null,          // {pageId, annotId}
  undo: [], redo: [],
  query: "",
  matches: [],        // [{pageId}]
  matchPos: -1,
  dirty: false,
  currentPage: 1,
  hist: { back: [], fwd: [] },
  linkFocus: null,    // {pageId, linkIds:[], marker:{x,y}|null} — Gegenverweis-Hervorhebung
};

let nextId = 1;
const uid = () => "a" + (nextId++);
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const deep = (o) => JSON.parse(JSON.stringify(o));
const norm360 = (r) => ((r % 360) + 360) % 360;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ZWSP = "​"; // Nullbreiten-Leerzeichen: Platzhalter für den Cursor in leeren Rich-Text-Spans

const viewer = $("#viewer");
const thumbsEl = $("#thumbs");

/* --------------------------- Icon-Set (SVG) ----------------------------- */

const ICONS = {
  folder: '<path d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  "file-plus": '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 12v6M9 15h6"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
  printer: '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v7H6z"/>',
  cursor: '<path d="m5 3 15 7-6.7 2.3L11 19z"/>',
  pencil: '<path d="M17.3 3.3a2.4 2.4 0 1 1 3.4 3.4L8 19.4 3 21l1.6-5z"/>',
  highlighter: '<path d="m15 4 5 5-9.5 9.5H6V14z"/><path d="M3 21h18"/>',
  line: '<path d="M5 19 19 5"/>',
  arrow: '<path d="M5 19 19 5"/><path d="M11 5h8v8"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6"/>',
  text: '<path d="M5 7V5h14v2"/><path d="M12 5v14"/><path d="M9 19h6"/>',
  textbox: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M7 9.5h10M7 12.5h10M7 15.5h6"/>',
  "text-edit": '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>',
  note: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  whiteout: '<path d="M4 5h16M4 9h10"/><rect x="9" y="12" width="12" height="8" rx="1.5" fill="currentColor" opacity="0.85"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 15-4.5-4.5L7 19"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v4"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0-6 6v4"/>',
  "nav-back": '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  "nav-fwd": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  "zoom-in": '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6M8 11h6"/>',
  "zoom-out": '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
  "fit-width": '<path d="m7 8-4 4 4 4"/><path d="m17 8 4 4-4 4"/><path d="M3 12h18"/>',
  "fit-page": '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.2a2.8 2.8 0 1 1 4.2 2.4c-.9.5-1.5 1.1-1.5 2.1"/><path d="M12 17h.01"/>',
  ai: '<path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  signature: '<path d="M3 17c2.5 0 3.5-8 5.5-8s1 6 2.8 6 1.8-3.5 3.7-3.5c1.2 0 1.8.8 3 .8"/><path d="M2 21h20"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  "chev-up": '<path d="m6 15 6-6 6 6"/>',
  "chev-down": '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  "rot-l": '<path d="M2.5 4v5.5H8"/><path d="M4 14.5A8 8 0 1 0 5.8 6L2.5 9.5"/>',
  "rot-r": '<path d="M21.5 4v5.5H16"/><path d="M20 14.5A8 8 0 1 1 18.2 6L21.5 9.5"/>',
  up: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  extract: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m6 6 1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/><path d="M10 11v6M14 11v6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><path d="M4 20h16"/>',
  strike: '<path d="M16.5 7A4.5 4.5 0 0 0 12 4.5c-2.5 0-4.5 1.4-4.5 3.4 0 1 .4 1.7 1.2 2.3"/><path d="M8 16.6c.7 1.7 2.3 2.9 4.3 2.9 2.5 0 4.2-1.4 4.2-3.4 0-.8-.3-1.5-.8-2"/><path d="M4 12h16"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

/* Statische [data-icon]-Platzhalter im HTML mit SVGs füllen */
$$("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon); });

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

async function openFile(file, merge, srcPath) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!merge) resetState();
    const srcIdx = await addSource(bytes, file.name);
    await appendPagesFromSource(srcIdx);
    if (!merge) {
      state.docName = file.name;
      // Vollen Pfad merken (Electron), damit Speichern das Original überschreiben kann:
      // explizit übergeben (Auto-Öffnen) oder aus der Datei ermitteln (Dialog/Drag&Drop).
      let p = srcPath || null;
      if (!p && window.electronAPI && window.electronAPI.getPathForFile) p = window.electronAPI.getPathForFile(file);
      if (p) { state.docPath = p; state.docDir = p.replace(/[\\/][^\\/]*$/, ""); }
      document.body.classList.add("has-doc");
      $("#stDoc").textContent = file.name;
      document.title = file.name + " — DeltaPDF";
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
  state.hist = { back: [], fwd: [] };
  state.linkFocus = null;
  state.docDir = null; state.docPath = null;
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
      `<div class="linkLayer"></div>` +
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
  const links = el.querySelector(".linkLayer");
  links.style.width = v1.width + "px"; links.style.height = v1.height + "px";
  links.style.transform = `scale(${s})`;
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

    renderLinks(entry);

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

/* --------------------- Links & Verweis-Navigation ----------------------- */

async function renderLinks(entry) {
  if (entry._linksDone || !entry._el) return;
  entry._linksDone = true;
  try {
    const annots = await entry.pdfPage.getAnnotations();
    const layer = entry._el.querySelector(".linkLayer");
    layer.innerHTML = "";
    const links = annots.filter((a) => a.subtype === "Link" && (a.dest || a.url || a.unsafeUrl));
    if (!links.length) return;
    const v = vp1(entry);
    for (const ln of links) {
      const r = v.convertToViewportRectangle(ln.rect);
      const a = document.createElement("a");
      a.className = "pdfLink";
      a.style.left = Math.min(r[0], r[2]) + "px";
      a.style.top = Math.min(r[1], r[3]) + "px";
      a.style.width = Math.abs(r[2] - r[0]) + "px";
      a.style.height = Math.abs(r[3] - r[1]) + "px";
      a.title = ln.url ? ln.url : "Zum Verweisziel springen (Alt+← zurück)";
      a.href = "#";
      if (ln.id) a.dataset.linkId = ln.id;
      a.addEventListener("click", (e) => { e.preventDefault(); followLink(entry, ln); });
      layer.appendChild(a);
    }
    applyLinkFocus(entry); // Hervorhebung nach Neuaufbau (Zoom/Drehung) wiederherstellen
  } catch (err) {
    console.error("Linkfehler", err);
  }
}

/* Ziel eines Links auflösen → {idx: Seitenindex im Quelldokument, dest} */
async function resolveDest(srcPdf, dest) {
  if (typeof dest === "string") dest = await srcPdf.getDestination(dest);
  if (!Array.isArray(dest) || !dest.length) return null;
  const idx = typeof dest[0] === "number" ? dest[0] : await srcPdf.getPageIndex(dest[0]);
  return { idx, dest };
}

/* Gegenverweise: Links auf der Zielseite, die zurück zur Ursprungsseite zeigen.
   Bleiben hervorgehoben, bis die Seite verlassen wird. */
async function focusCounterparts(entryT, originEntry, resolved) {
  clearLinkFocus();
  const srcPdf = state.sources[entryT.srcIdx].pdf;
  const linkIds = [];
  try {
    const annots = await entryT.pdfPage.getAnnotations();
    for (const ln of annots) {
      if (ln.subtype !== "Link" || !ln.dest || !ln.id) continue;
      const r = await resolveDest(srcPdf, ln.dest);
      if (r && entryT.srcIdx === originEntry.srcIdx && r.idx === originEntry.pageIdx) linkIds.push(ln.id);
    }
  } catch (err) { console.error(err); }
  let marker = null;
  if (!linkIds.length) {
    // Kein Gegenverweis vorhanden → Zielpunkt markieren
    const v = vp1(entryT);
    let x = 28, y = 28;
    if (resolved.dest[1] && resolved.dest[1].name === "XYZ" && typeof resolved.dest[3] === "number") {
      const p = v.convertToViewportPoint(resolved.dest[2] || 0, resolved.dest[3]);
      x = p[0]; y = p[1];
    }
    marker = { x: clamp(x, 16, v.width - 16), y: clamp(y, 16, v.height - 16) };
  }
  state.linkFocus = { pageId: entryT.id, linkIds, marker };
  applyLinkFocus(entryT);
}

function applyLinkFocus(entry) {
  const lf = state.linkFocus;
  if (!lf || lf.pageId !== entry.id || !entry._el) return;
  const layer = entry._el.querySelector(".linkLayer");
  layer.querySelectorAll(".linkTargetMarker").forEach((el) => el.remove());
  let any = false;
  for (const id of lf.linkIds) {
    const el = layer.querySelector(`a[data-link-id="${id}"]`);
    if (el) { el.classList.add("linkFocus"); any = true; }
  }
  if (!any && lf.marker) {
    const m = document.createElement("div");
    m.className = "linkTargetMarker";
    m.style.left = lf.marker.x + "px";
    m.style.top = lf.marker.y + "px";
    layer.appendChild(m);
  }
}

function clearLinkFocus() {
  const lf = state.linkFocus;
  if (!lf) return;
  state.linkFocus = null;
  const entry = pageById(lf.pageId);
  if (entry && entry._el) {
    entry._el.querySelectorAll(".pdfLink.linkFocus").forEach((el) => el.classList.remove("linkFocus"));
    entry._el.querySelectorAll(".linkTargetMarker").forEach((el) => el.remove());
  }
}

async function followLink(entry, ln) {
  if (ln.url || ln.unsafeUrl) {
    if (ln.url && window.electronAPI) window.electronAPI.openExternal(ln.url);
    else if (ln.url) window.open(ln.url, "_blank", "noopener");
    else setStatus("Externer Verweis kann nicht geöffnet werden.");
    return;
  }
  try {
    const srcPdf = state.sources[entry.srcIdx].pdf;
    const resolved = await resolveDest(srcPdf, ln.dest);
    if (!resolved) { setStatus("Verweisziel nicht gefunden."); return; }
    const target = state.pages.findIndex((p) => p.srcIdx === entry.srcIdx && p.pageIdx === resolved.idx);
    if (target < 0) { setStatus("Verweisziel wurde gelöscht."); return; }
    pushHistory();
    gotoPage(target + 1);
    // XYZ-Ziele: exakte Position auf der Zielseite anfahren
    const entryT = state.pages[target];
    const dest = resolved.dest;
    if (dest[1] && dest[1].name === "XYZ" && typeof dest[3] === "number" && entryT._el) {
      const p = vp1(entryT).convertToViewportPoint(dest[2] || 0, dest[3]);
      viewer.scrollTop = entryT._el.offsetTop + p[1] * state.scale - 24;
    }
    await focusCounterparts(entryT, entry, resolved);
    setStatus(state.linkFocus && state.linkFocus.linkIds.length
      ? `Verweis: Seite ${target + 1} — Gegenverweis hervorgehoben (Alt+← zurück)`
      : `Verweis: Seite ${target + 1} (Alt+← springt zurück)`);
  } catch (err) {
    console.error(err);
    setStatus("Verweis konnte nicht verfolgt werden.");
  }
}

/* Sprung-Historie (wie PDF-XChange: Alt+← / Alt+→) — Positionen als
   Scroll-Verhältnis, damit sie Zoom-Änderungen überleben */
function pushHistory() {
  state.hist.back.push(viewer.scrollTop / Math.max(1, viewer.scrollHeight));
  if (state.hist.back.length > 50) state.hist.back.shift();
  state.hist.fwd = [];
  updateNavButtons();
}
function goBack() {
  if (!state.hist.back.length) return;
  state.hist.fwd.push(viewer.scrollTop / Math.max(1, viewer.scrollHeight));
  viewer.scrollTop = state.hist.back.pop() * viewer.scrollHeight;
  updateNavButtons();
}
function goForward() {
  if (!state.hist.fwd.length) return;
  state.hist.back.push(viewer.scrollTop / Math.max(1, viewer.scrollHeight));
  viewer.scrollTop = state.hist.fwd.pop() * viewer.scrollHeight;
  updateNavButtons();
}
function updateNavButtons() {
  $("#btnNavBack").disabled = !state.hist.back.length;
  $("#btnNavFwd").disabled = !state.hist.fwd.length;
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
  // Gegenverweis-Hervorhebung erlischt, sobald die Zielseite verlassen wird
  if (state.linkFocus) {
    const curEntry = state.pages[cur - 1];
    if (!curEntry || curEntry.id !== state.linkFocus.pageId) clearLinkFocus();
  }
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
      `<button data-act="rotl" title="Links drehen">${icon("rot-l")}</button>` +
      `<button data-act="rotr" title="Rechts drehen">${icon("rot-r")}</button>` +
      `<button data-act="up" title="Nach oben">${icon("up")}</button>` +
      `<button data-act="down" title="Nach unten">${icon("down")}</button>` +
      `<button data-act="extract" title="Seite als PDF exportieren">${icon("extract")}</button>` +
      `<button data-act="del" class="t-del" title="Seite löschen">${icon("trash")}</button>` +
      `</div>`;
    t.addEventListener("click", (e) => {
      const btn = e.target.closest ? e.target.closest("button[data-act]") : null;
      if (btn) { e.stopPropagation(); pageAction(entry.id, btn.dataset.act); return; }
      pushHistory();
      gotoPage(state.pages.indexOf(pageById(entry.id)) + 1);
    });
    // Drag & Drop zum Umsortieren der Seiten
    t.draggable = true;
    t.addEventListener("dragstart", (e) => {
      dragThumbId = entry.id;
      e.dataTransfer.setData("text/plain", entry.id);
      e.dataTransfer.effectAllowed = "move";
      t.classList.add("dragSrc");
    });
    t.addEventListener("dragend", () => {
      dragThumbId = null;
      t.classList.remove("dragSrc");
      clearThumbDropMarkers();
    });
    t.addEventListener("dragover", (e) => {
      if (!dragThumbId || dragThumbId === entry.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const r = t.getBoundingClientRect();
      clearThumbDropMarkers();
      t.classList.add(e.clientY < r.top + r.height / 2 ? "drop-before" : "drop-after");
    });
    t.addEventListener("drop", (e) => {
      if (!dragThumbId || dragThumbId === entry.id) return;
      e.preventDefault();
      e.stopPropagation();
      const r = t.getBoundingClientRect();
      movePageTo(dragThumbId, entry.id, e.clientY < r.top + r.height / 2);
    });

    thumbsEl.appendChild(t);
    entry._thumbEl = t;
    entry._thumbRendered = false;
    ioThumb.observe(t);
  });
  updateCurrentPage();
}

let dragThumbId = null;

function clearThumbDropMarkers() {
  $$("#thumbs .thumb").forEach((el) => el.classList.remove("drop-before", "drop-after"));
}

/* Auto-Scroll der Seitenleiste, wenn beim Ziehen der Rand erreicht wird */
let thumbScrollSpeed = 0;
let thumbScrollRaf = null;

function thumbScrollTick() {
  if (!thumbScrollSpeed || !dragThumbId) { thumbScrollRaf = null; return; }
  thumbsEl.scrollTop += thumbScrollSpeed;
  thumbScrollRaf = requestAnimationFrame(thumbScrollTick);
}

thumbsEl.addEventListener("dragover", (e) => {
  if (!dragThumbId) return;
  e.preventDefault(); // Drop auch in Lücken zwischen Miniaturen erlauben
  const r = thumbsEl.getBoundingClientRect();
  const zone = 60;
  let v = 0;
  if (e.clientY < r.top + zone) v = -Math.ceil((r.top + zone - e.clientY) / 4);
  else if (e.clientY > r.bottom - zone) v = Math.ceil((e.clientY - (r.bottom - zone)) / 4);
  thumbScrollSpeed = v;
  if (v && !thumbScrollRaf) thumbScrollRaf = requestAnimationFrame(thumbScrollTick);
});

thumbsEl.addEventListener("drop", (e) => {
  // Drop in einer Lücke: nimmt die aktuell markierte Einfügeposition
  if (!dragThumbId) return;
  e.preventDefault();
  const marked = thumbsEl.querySelector(".thumb.drop-before, .thumb.drop-after");
  if (marked) movePageTo(dragThumbId, marked.dataset.id, marked.classList.contains("drop-before"));
  thumbScrollSpeed = 0;
});

window.addEventListener("dragend", () => { thumbScrollSpeed = 0; });

/* Seite srcId vor/hinter Seite targetId einsortieren */
function movePageTo(srcId, targetId, before) {
  const from = state.pages.findIndex((p) => p.id === srcId);
  if (from < 0) return;
  const [moved] = state.pages.splice(from, 1);
  let to = state.pages.findIndex((p) => p.id === targetId);
  if (to < 0) { state.pages.splice(from, 0, moved); return; }
  if (!before) to += 1;
  state.pages.splice(to, 0, moved);
  setDirty();
  rebuildUI();
  const pos = state.pages.indexOf(moved) + 1;
  gotoPage(pos);
  setStatus(`Seite an Position ${pos} verschoben.`);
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
  entry._linksDone = false; // Link-Positionen hängen an der Drehung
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
    } else if (a.type === "image" || a.type === "textedit" || a.type === "textbox") {
      const c = m(a.x + a.w / 2, a.y + a.h / 2); // Größe/Ausrichtung behalten, Mitte neu
      a.x = c[0] - a.w / 2; a.y = c[1] - a.h / 2;
    } else if (a.type === "text" || a.type === "note") {
      const c = m(a.x, a.y);
      a.x = c[0]; a.y = c[1];
    } else if (a.type === "textmark") {
      a.rects = a.rects.map((r) => {
        const c1 = m(r.x, r.y), c2 = m(r.x + r.w, r.y + r.h);
        return {
          x: Math.min(c1[0], c2[0]), y: Math.min(c1[1], c2[1]),
          w: Math.abs(c2[0] - c1[0]), h: Math.abs(c2[1] - c1[1]),
        };
      });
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
  const common = `class="annot-el" data-id="${a.id}" stroke-linecap="round" stroke-linejoin="round"`;
  switch (a.type) {
    case "path": {
      if (!a.points.length) return "";
      const d = "M " + a.points.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" L ");
      const extra = a.blend ? `style="mix-blend-mode:multiply" stroke-opacity="${a.opacity}"` : "";
      return `<path ${common} fill="none" d="${d}" stroke="${esc(a.color)}" stroke-width="${a.width}" ${extra}/>`;
    }
    case "line":
      return `<line ${common} fill="none" x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    case "arrow": {
      const h = arrowHead(a);
      return `<path ${common} fill="none" d="M ${a.x1} ${a.y1} L ${a.x2} ${a.y2} M ${a.x2} ${a.y2} L ${h[0].x} ${h[0].y} M ${a.x2} ${a.y2} L ${h[1].x} ${h[1].y}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    }
    case "rect":
      return `<rect ${common} fill="none" x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    case "ellipse":
      return `<ellipse ${common} fill="none" cx="${a.x + a.w / 2}" cy="${a.y + a.h / 2}" rx="${a.w / 2}" ry="${a.h / 2}" stroke="${esc(a.color)}" stroke-width="${a.width}"/>`;
    case "whiteout":
      return `<rect ${common} x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" fill="#ffffff" stroke="#d5d5d5" stroke-width="0.5"/>`;
    case "textbox":
      return `<rect ${common} fill="none" x="${a.x}" y="${a.y}" width="${a.w}" height="${Math.max(a.h, a._h || 0)}" stroke="#9ca3af" stroke-width="0.75" stroke-dasharray="4 3"/>`;
    case "textmark": {
      let inner = "";
      for (const r of a.rects) {
        if (a.mode === "highlight") {
          inner += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${esc(a.color)}" fill-opacity="0.42"/>`;
        } else {
          const y = a.mode === "underline" ? r.y + r.h - 1 : r.y + r.h / 2;
          inner += `<line x1="${r.x}" y1="${y}" x2="${r.x + r.w}" y2="${y}" stroke="${esc(a.color)}" stroke-width="${Math.max(1, r.h * 0.07)}"/>`;
        }
      }
      const blend = a.mode === "highlight" ? `style="mix-blend-mode:multiply"` : "";
      return `<g ${common} ${blend}>${inner}</g>`;
    }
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

/* Textbox-Inhalt in eine flache Run-Liste [{text, size}] zerlegen. "\n" markiert
   harte Zeilenumbrüche. Basis ist a.size; einzelne <span style="font-size:Npx">
   (aus der Rich-Text-Bearbeitung) überschreiben die Größe abschnittsweise.
   Ohne a.html (einfache/alte Box) wird der reine Text mit Basisgröße genutzt. */
function tbRuns(a) {
  const base = a.size;
  if (a.html == null) return [{ text: a.text || "", size: base }];
  const root = document.createElement("div");
  root.innerHTML = a.html;
  const runs = [];
  const endsNL = () => runs.length && /\n$/.test(runs[runs.length - 1].text);
  const walk = (node, size) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const t = child.nodeValue.split(ZWSP).join("");
        if (t) runs.push({ text: t, size });
      } else if (child.nodeType === 1) {
        const tag = child.tagName.toLowerCase();
        if (tag === "br") { runs.push({ text: "\n", size }); continue; }
        let s = size;
        const fs = child.style && child.style.fontSize;
        if (fs && /px$/.test(fs)) { const v = parseFloat(fs); if (v > 0) s = v; }
        const block = tag === "div" || tag === "p";
        if (block && runs.length && !endsNL()) runs.push({ text: "\n", size: s });
        walk(child, s);
        if (block && !endsNL()) runs.push({ text: "\n", size: s });
      }
    }
  };
  walk(root, base);
  if (runs.length && runs[runs.length - 1].text === "\n") runs.pop();
  return runs;
}

/* Run-Liste auf eine feste Breite umbrechen (greedy, gemischte Größen). Gibt Zeilen
   {segs:[{text,size}], height, ascent} zurück. measure(text,size) liefert die Breite
   in denselben Einheiten wie maxWidth. Zeilenhöhe richtet sich nach der größten
   Schrift der Zeile; leere Zeilen nutzen die Basisgröße. */
function layoutRichRuns(runs, baseSize, maxWidth, measure) {
  const tokens = [];
  for (const run of runs) {
    const parts = run.text.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) tokens.push({ br: true });
      for (const w of parts[i].split(/(\s+)/)) {
        if (w) tokens.push({ text: w, size: run.size, space: /^\s+$/.test(w) });
      }
    }
  }
  const lines = [];
  let segs = [], lineW = 0, maxSize = 0;
  const flush = () => {
    lines.push({ segs, height: (maxSize || baseSize) * 1.25, ascent: (maxSize || baseSize) });
    segs = []; lineW = 0; maxSize = 0;
  };
  for (const tk of tokens) {
    if (tk.br) { flush(); continue; }
    if (tk.space && segs.length === 0) continue; // kein führendes Leerzeichen
    const w = measure(tk.text, tk.size);
    if (!tk.space && segs.length && lineW + w > maxWidth) flush();
    if (tk.space && segs.length === 0) continue;
    segs.push({ text: tk.text, size: tk.size });
    lineW += w;
    if (tk.size > maxSize) maxSize = tk.size;
  }
  flush();
  return lines;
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
    } else if (a.type === "textedit") {
      const d = document.createElement("div");
      d.className = "txtAnnot teAnnot";
      d.dataset.id = a.id;
      d.style.left = a.x + "px";
      d.style.top = a.y + "px";
      d.style.minWidth = a.w + "px";
      d.style.minHeight = a.h + "px";
      d.style.fontSize = a.size + "px";
      d.style.color = a.color;
      d.style.background = a.bg;
      d.textContent = a.text;
      html.appendChild(d);
      a._w = d.offsetWidth; a._h = d.offsetHeight;
    } else if (a.type === "textbox") {
      const d = document.createElement("div");
      d.className = "txtAnnot tbAnnot";
      d.dataset.id = a.id;
      d.style.left = a.x + "px";
      d.style.top = a.y + "px";
      d.style.width = a.w + "px";
      d.style.minHeight = a.h + "px";
      d.style.fontSize = a.size + "px";
      d.style.color = a.color;
      if (a.html != null) d.innerHTML = a.html; // Rich-Text (gemischte Größen)
      else d.textContent = a.text;
      html.appendChild(d);
      a._w = a.w; a._h = d.offsetHeight;
    } else if (a.type === "image") {
      const img = document.createElement("img");
      img.className = "imgAnnot";
      img.dataset.id = a.id;
      img.src = state.images[a.imgId].url;
      img.draggable = false;
      img.style.left = a.x + "px"; img.style.top = a.y + "px";
      img.style.width = a.w + "px"; img.style.height = a.h + "px";
      html.appendChild(img);
    } else if (a.type === "note") {
      const d = document.createElement("div");
      d.className = "noteAnnot";
      d.dataset.id = a.id;
      d.style.left = a.x + "px"; d.style.top = a.y + "px";
      d.style.background = a.color;
      d.innerHTML = icon("note");
      d.title = a.text;
      html.appendChild(d);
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
    case "textedit": return { x: a.x, y: a.y, w: Math.max(a.w, a._w || 0), h: Math.max(a.h, a._h || 0) };
    case "textbox": return { x: a.x, y: a.y, w: a.w, h: Math.max(a.h, a._h || 0) };
    case "note": return { x: a.x, y: a.y, w: NOTE_SIZE, h: NOTE_SIZE };
    case "textmark": {
      const x0 = Math.min(...a.rects.map((r) => r.x)), y0 = Math.min(...a.rects.map((r) => r.y));
      return {
        x: x0, y: y0,
        w: Math.max(...a.rects.map((r) => r.x + r.w)) - x0,
        h: Math.max(...a.rects.map((r) => r.y + r.h)) - y0,
      };
    }
    default: return { x: a.x, y: a.y, w: a.w, h: a.h };
  }
}

const RESIZABLE = new Set(["rect", "ellipse", "whiteout", "image", "textedit", "textbox"]);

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

// Toolbar (Farbe/Schriftgroesse/Staerke) an die ausgewaehlte Anmerkung angleichen,
// damit die Regler zeigen, was gerade selektiert ist.
function syncToolbarToAnnot(a) {
  if (!a) return;
  if (a.color && a.type !== "whiteout" && a.type !== "image" && /^#[0-9a-f]{6}$/i.test(a.color)) {
    state.color = a.color;
    $("#inpColor").value = a.color;
  }
  if ((a.type === "text" || a.type === "textedit" || a.type === "textbox") && a.size) {
    state.fontSize = a.size;
    const fs = $("#inpFontSize");
    if ([...fs.options].some((o) => +o.value === a.size)) fs.value = String(a.size);
  }
  if ("width" in a && a.type !== "text" && a.type !== "textedit" && a.type !== "textbox") {
    state.strokeW = a.width;
    const wi = $("#inpWidth");
    if ([...wi.options].some((o) => +o.value === a.width)) wi.value = String(a.width);
  }
}

function selectAnnot(entry, annotId) {
  state.sel = annotId ? { pageId: entry.id, annotId } : null;
  if (state.sel) syncToolbarToAnnot(entry.annots.find((x) => x.id === annotId));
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
    else if (a.type === "textmark") a.rects = o.rects.map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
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
    // Nur bei echter Änderung neu aufbauen — sonst zerstört ein einfacher
    // Klick das DOM-Element und der Doppelklick (Text editieren) geht verloren.
    if (changed) {
      pushUndo(drag.entry, drag.before);
      renderAnnots(drag.entry);
    } else {
      renderSelBox();
    }
  }
  drag = null;
}

/* Ausgewähltes Textfeld in den Bearbeitungsmodus versetzen (F2/Enter/Doppelklick) */
function editSelectedText() {
  if (!state.sel) return false;
  const entry = pageById(state.sel.pageId);
  if (!entry || !entry._el) return false;
  const a = entry.annots.find((x) => x.id === state.sel.annotId);
  if (!a) return false;
  if (a.type === "text" || a.type === "textbox") {
    const div = entry._el.querySelector(`.txtAnnot[data-id="${a.id}"]`);
    if (div) { startEditText(entry, a, div); return true; }
  } else if (a.type === "note") {
    editNote(entry, a);
    return true;
  }
  return false;
}

/* ------------------------ Zeichnen (Hit-Layer) --------------------------- */

function bindPageEvents(entry, el) {
  const hit = el.querySelector(".hitLayer");
  hit.addEventListener("pointerdown", (e) => onHitDown(entry, el, e));

  // Auswahl-Werkzeug: Klick auf SVG-Formen (auch Kind-Elemente von Gruppen)
  el.querySelector("svg.annotSvg").addEventListener("pointerdown", (e) => {
    if (state.tool !== "select") return;
    const elWithId = e.target.closest && e.target.closest(".annot-el");
    const id = elWithId && elWithId.dataset.id;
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
    const a = entry.annots.find((x) => x.id === t.dataset.id);
    if (!a) return;
    if (t.classList.contains("txtAnnot")) startEditText(entry, a, t);
    else if (t.classList.contains("noteAnnot")) editNote(entry, a);
  });

  // Bearbeiten-Werkzeug: Klick auf vorhandenen PDF-Text
  el.querySelector(".textLayer").addEventListener("click", (e) => {
    if (state.tool !== "textedit") return;
    if (e.target.tagName === "SPAN") editExistingText(entry, e.target);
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
  if (tool === "note") {
    createNote(entry, p0);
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
  } else if (tool === "rect" || tool === "ellipse" || tool === "whiteout" || tool === "textbox") {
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
    if (tiny) { entry.annots.pop(); renderAnnots(entry); return; }
    if (a.type === "textbox") {
      // Direkt in den Bearbeitungsmodus wechseln, damit der Absatztext eingetippt werden kann
      delete a.width;
      a.text = ""; a.color = state.color; a.size = state.fontSize;
      entry._textBefore = before;
      renderAnnots(entry);
      const div = entry._el.querySelector(`.txtAnnot[data-id="${a.id}"]`);
      if (div) startEditText(entry, a, div, true);
      return;
    }
    pushUndo(entry, before); setDirty();
    renderAnnots(entry);
  };

  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerup", up, { once: true });
  svg.innerHTML = entry.annots.map(svgForAnnot).join("");
}

/* --------------------------- Text-Anmerkungen --------------------------- */

function createTextAnnot(entry, p) {
  const before = deep(entry.annots);
  // Klickpunkt auf die vertikale Mitte der ersten Textzeile legen (Zeilenhoehe
  // 1.25), damit die Box unter dem Cursor entsteht statt darunter/rechts versetzt.
  const size = state.fontSize;
  const a = { id: uid(), type: "text", x: p.x, y: Math.max(0, p.y - size * 0.625), text: "", color: state.color, size };
  entry.annots.push(a);
  entry._textBefore = before;
  renderAnnots(entry);
  const div = entry._el.querySelector(`.txtAnnot[data-id="${a.id}"]`);
  if (div) startEditText(entry, a, div, true);
}

/* Aktuell im Rich-Text-Modus editierte Textbox. Erlaubt der Toolbar (Schriftgröße/
   Farbe), auf die Auswahl zu wirken, ohne dass der Fokusverlust die Bearbeitung
   beendet. null, wenn gerade keine Textbox bearbeitet wird. */
let activeTBEdit = null;

const cleanTbText = (s) => s.replace(/ /g, " ").split(ZWSP).join("").replace(/\n$/, "");

function startEditText(entry, a, div, isNew) {
  const isTB = a.type === "textbox";
  // Zustand vor der Bearbeitung für Undo (a steckt bereits mit altem Inhalt in annots)
  const editBefore = isNew ? entry._textBefore : deep(entry.annots);

  div.contentEditable = "true";
  div.classList.add("editing");
  div.focus();
  // Cursor ans Ende
  const range = document.createRange();
  range.selectNodeContents(div);
  range.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges(); sel.addRange(range);

  let savedRange = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  const remember = () => {
    const s = getSelection();
    if (s.rangeCount && div.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange();
  };

  if (isTB) {
    document.addEventListener("selectionchange", remember);
    activeTBEdit = {
      a, div,
      getRange: () => savedRange,
      setRange: (r) => { savedRange = r; },
      focusBack: () => {
        div.focus();
        if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); }
      },
    };
  }

  const finish = () => {
    div.removeEventListener("blur", onBlur);
    if (isTB) {
      document.removeEventListener("selectionchange", remember);
      if (activeTBEdit && activeTBEdit.div === div) activeTBEdit = null;
      a.html = div.innerHTML;
    }
    div.contentEditable = "false";
    div.classList.remove("editing");
    const txt = cleanTbText(div.innerText);
    a.text = txt;
    if (!txt.trim()) {
      entry.annots = entry.annots.filter((x) => x.id !== a.id);
      if (!isNew) pushUndo(entry, editBefore);
    } else {
      pushUndo(entry, editBefore); setDirty();
    }
    entry._textBefore = null;
    renderAnnots(entry);
  };

  // Klick auf ein Toolbar-Bedienelement (Schriftgröße/Farbe) darf die Textbox-
  // Bearbeitung nicht beenden — sonst ließe sich die Auswahl nicht formatieren.
  const onBlur = (e) => {
    if (isTB && e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("#toolbar")) {
      remember();
      return;
    }
    finish();
  };
  div.addEventListener("blur", onBlur);
  div.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); div.blur(); }
    e.stopPropagation();
  });
}

/* Schriftgröße auf die aktuelle Auswahl der gerade editierten Textbox anwenden.
   Ohne Auswahl (nur Cursor) gilt sie für neu getippten Text ab dem Cursor.
   Gibt true zurück, wenn eine Textbox aktiv bearbeitet wurde. */
function applyFontSizeToActiveTextbox(size) {
  if (!activeTBEdit) return false;
  const { div } = activeTBEdit;
  const sel = getSelection();
  // Gemerkte Auswahl bevorzugen — die Live-Selektion ist unzuverlässig, sobald der
  // Fokus auf dem Toolbar-Dropdown liegt.
  let range = activeTBEdit.getRange();
  if (!range && sel.rangeCount && div.contains(sel.anchorNode)) range = sel.getRangeAt(0);
  if (!range) { activeTBEdit.focusBack(); return true; }

  const span = document.createElement("span");
  span.style.fontSize = size + "px";
  let newRange;
  if (range.collapsed) {
    // Zukünftiger Text: leeres Span mit Platzhalter, Cursor hinein
    span.appendChild(document.createTextNode(ZWSP));
    range.insertNode(span);
    newRange = document.createRange();
    newRange.setStart(span.firstChild, 1); newRange.collapse(true);
  } else {
    const frag = range.extractContents();
    // innere Größenangaben entfernen, damit die neue Größe durchgreift
    if (frag.querySelectorAll) frag.querySelectorAll("[style]").forEach((el) => { el.style.fontSize = ""; });
    span.appendChild(frag);
    range.insertNode(span);
    newRange = document.createRange();
    newRange.selectNodeContents(span);
  }
  activeTBEdit.setRange(newRange.cloneRange());
  sel.removeAllRanges(); sel.addRange(newRange);
  activeTBEdit.a.html = div.innerHTML;
  activeTBEdit.a.text = cleanTbText(div.innerText);
  setDirty();
  activeTBEdit.focusBack();
  return true;
}

/* --------------------- Vorhandenen PDF-Text bearbeiten ------------------ */
/* Ansatz: Textzeile unter dem Klick erkennen, Hintergrund-/Schriftfarbe vom
   gerenderten Canvas sampeln, Abdeckung in Hintergrundfarbe + editierbarer
   Text als ein Overlay ("textedit"). Beim Export wird beides eingebrannt.
   Hinweis: Der Originaltext bleibt unter der Abdeckung im PDF erhalten
   (keine Schwärzung/Redaction). */

function editExistingText(entry, span) {
  const pageEl = entry._el;
  const pr = pageEl.getBoundingClientRect();
  const s = state.scale;
  const r0 = span.getBoundingClientRect();
  const cy = r0.top + r0.height / 2;

  // Punkt bereits von einer bestehenden Bearbeitung abgedeckt? Dann diese editieren.
  const px = (r0.left - pr.left) / s, py = (r0.top - pr.top) / s;
  const existing = entry.annots.find((a) => a.type === "textedit" &&
    px >= a.x && px <= a.x + Math.max(a.w, a._w || 0) && py >= a.y && py <= a.y + Math.max(a.h, a._h || 0));
  if (existing) {
    const div = pageEl.querySelector(`.txtAnnot[data-id="${existing.id}"]`);
    if (div) startEditText(entry, existing, div);
    return;
  }

  // Alle Spans derselben Zeile einsammeln (gleiche Grundlinie)
  const spans = [...pageEl.querySelectorAll(".textLayer span")]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0.5 && r.height > 0.5 &&
      Math.abs(r.top + r.height / 2 - cy) < Math.max(r.height, r0.height) * 0.55)
    .sort((a, b) => a.r.left - b.r.left);
  if (!spans.length) return;

  // Text zusammensetzen (Lücken zwischen Spans als Leerzeichen)
  let text = "";
  let prevRight = null;
  for (const { el, r } of spans) {
    if (prevRight !== null && r.left - prevRight > r.height * 0.22 && !text.endsWith(" ")) text += " ";
    text += el.textContent;
    prevRight = r.right;
  }
  text = text.replace(/\s+/g, " ").trim();
  if (!text) return;

  // Bounding-Box der Zeile in vp1-Koordinaten (leicht gepolstert)
  const left = Math.min(...spans.map(({ r }) => r.left));
  const top = Math.min(...spans.map(({ r }) => r.top));
  const right = Math.max(...spans.map(({ r }) => r.right));
  const bottom = Math.max(...spans.map(({ r }) => r.bottom));
  const pad = 1.5;
  const bx = (left - pr.left) / s - pad, by = (top - pr.top) / s - pad;
  const bw = (right - left) / s + 2 * pad, bh = (bottom - top) / s + 2 * pad;

  // Schriftgröße aus dem Span-Stil (gerendert bei aktueller Skalierung)
  let size = 0;
  for (const { el } of spans) size = Math.max(size, parseFloat(el.style.fontSize) || 0);
  size = size ? size / s : bh * 0.8;

  const colors = samplePageColors(entry, bx, by, bw, bh);

  const before = deep(entry.annots);
  const a = {
    id: uid(), type: "textedit",
    x: bx, y: by, w: bw, h: bh,
    text, size: Math.round(size * 10) / 10,
    color: colors.fg, bg: colors.bg,
  };
  entry.annots.push(a);
  pushUndo(entry, before);
  renderAnnots(entry);
  const div = pageEl.querySelector(`.txtAnnot[data-id="${a.id}"]`);
  if (div) startEditText(entry, a, div);
  setStatus("Text ersetzen — tippen und daneben klicken. Strg+Z entfernt die Ersetzung.");
}

/* Hintergrund- und Schriftfarbe eines Bereichs vom gerenderten Canvas ablesen */
function samplePageColors(entry, bx, by, bw, bh) {
  const fallback = { bg: "#ffffff", fg: "#000000" };
  try {
    const canvas = entry._el.querySelector("canvas.pageCanvas");
    if (!canvas.width) return fallback;
    const f = canvas.width / vp1(entry).width; // vp1 -> Canvas-Pixel
    const m = Math.ceil(4 * f); // Rand außen für Hintergrund-Sampling
    const x = Math.max(0, Math.floor(bx * f) - m);
    const y = Math.max(0, Math.floor(by * f) - m);
    const w = Math.min(canvas.width - x, Math.ceil(bw * f) + 2 * m);
    const h = Math.min(canvas.height - y, Math.ceil(bh * f) + 2 * m);
    if (w < 4 || h < 4) return fallback;
    const data = canvas.getContext("2d").getImageData(x, y, w, h).data;

    const bucket = (i) => ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const counts = new Map();
    const tally = (i) => {
      const k = bucket(i);
      const e = counts.get(k) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += data[i]; e.g += data[i + 1]; e.b += data[i + 2];
      counts.set(k, e);
    };
    // Hintergrund: Pixel des äußeren Rahmens
    for (let ix = 0; ix < w; ix++) { tally((ix) * 4); tally(((h - 1) * w + ix) * 4); }
    for (let iy = 0; iy < h; iy++) { tally((iy * w) * 4); tally((iy * w + w - 1) * 4); }
    let bg = null, bgKey = 0, max = -1;
    for (const [k, e] of counts) if (e.n > max) { max = e.n; bgKey = k; bg = e; }
    const bgc = bg ? [Math.round(bg.r / bg.n), Math.round(bg.g / bg.n), Math.round(bg.b / bg.n)] : [255, 255, 255];

    // Schriftfarbe: häufigste deutlich vom Hintergrund abweichende Farbe im Inneren
    counts.clear();
    for (let iy = m; iy < h - m; iy += 1) {
      for (let ix = m; ix < w - m; ix += 1) {
        const i = (iy * w + ix) * 4;
        const d = Math.abs(data[i] - bgc[0]) + Math.abs(data[i + 1] - bgc[1]) + Math.abs(data[i + 2] - bgc[2]);
        if (d > 120) tally(i);
      }
    }
    let fg = null; max = -1;
    for (const [k, e] of counts) if (k !== bgKey && e.n > max) { max = e.n; fg = e; }
    const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
    return {
      bg: hex(bgc),
      fg: fg ? hex([Math.round(fg.r / fg.n), Math.round(fg.g / fg.n), Math.round(fg.b / fg.n)]) : "#000000",
    };
  } catch (err) {
    console.error("Sampling fehlgeschlagen", err);
    return fallback;
  }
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

/* ------------------------------ Notizen --------------------------------- */

const NOTE_SIZE = 22;

function createNote(entry, p) {
  const text = prompt("Notiztext:");
  if (text === null || !text.trim()) return;
  const before = deep(entry.annots);
  const a = {
    id: uid(), type: "note",
    x: p.x - NOTE_SIZE / 2, y: p.y - NOTE_SIZE / 2,
    text: text.trim(), color: "#ffd43b",
  };
  entry.annots.push(a);
  pushUndo(entry, before);
  renderAnnots(entry);
}

function editNote(entry, a) {
  const text = prompt("Notiz bearbeiten (leer = löschen):", a.text);
  if (text === null) return;
  const before = deep(entry.annots);
  if (!text.trim()) {
    entry.annots = entry.annots.filter((x) => x.id !== a.id);
    state.sel = null;
  } else {
    a.text = text.trim();
  }
  pushUndo(entry, before);
  renderAnnots(entry);
}

/* ------------------- Quick-Menü bei Textauswahl ------------------------- */

function getSelectionInfo() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const c = range.commonAncestorContainer;
  const node = c.nodeType === 1 ? c : c.parentElement;
  if (!node || !node.closest) return null;
  const pageEl = node.closest(".page");
  if (!pageEl) return null; // Auswahl über mehrere Seiten: kein Menü
  return { sel, range, pageEl };
}

/* DOM-Rechtecke der Auswahl → vp1-Koordinaten, zeilenweise zusammengefasst */
function selectionRects(info) {
  const pr = info.pageEl.getBoundingClientRect();
  const s = state.scale;
  const raw = [...info.range.getClientRects()]
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({ x: (r.left - pr.left) / s, y: (r.top - pr.top) / s, w: r.width / s, h: r.height / s }));
  raw.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const r of raw) {
    const cy = r.y + r.h / 2;
    const row = rows.find((g) => Math.abs(g.y + g.h / 2 - cy) < Math.max(g.h, r.h) * 0.6);
    if (row) {
      const x2 = Math.max(row.x + row.w, r.x + r.w);
      const y2 = Math.max(row.y + row.h, r.y + r.h);
      row.x = Math.min(row.x, r.x); row.y = Math.min(row.y, r.y);
      row.w = x2 - row.x; row.h = y2 - row.y;
    } else {
      rows.push({ ...r });
    }
  }
  return rows;
}

function createTextmark(mode) {
  const info = getSelectionInfo();
  if (!info) return;
  const entry = pageById(info.pageEl.dataset.id);
  if (!entry) return;
  const rects = selectionRects(info);
  if (!rects.length) return;
  const before = deep(entry.annots);
  const a = {
    id: uid(), type: "textmark", mode, rects,
    color: mode === "highlight" ? "#ffe234" : state.color,
  };
  entry.annots.push(a);
  pushUndo(entry, before);
  info.sel.removeAllRanges();
  hideQuickMenu();
  renderAnnots(entry);
  const names = { highlight: "markiert", underline: "unterstrichen", strike: "durchgestrichen" };
  setStatus(`Text ${names[mode]}.`);
}

async function copySelection() {
  const sel = getSelection();
  const text = sel ? sel.toString() : "";
  if (!text) return;
  try { await navigator.clipboard.writeText(text); }
  catch (e) { document.execCommand("copy"); }
  hideQuickMenu();
  setStatus("Text kopiert.");
}

let qmTimer = null;
function updateQuickMenu() {
  clearTimeout(qmTimer);
  qmTimer = setTimeout(() => {
    const qm = $("#quickMenu");
    const info = state.tool === "select" ? getSelectionInfo() : null;
    if (!info) { qm.hidden = true; return; }
    const r = info.range.getBoundingClientRect();
    qm.hidden = false;
    const w = qm.offsetWidth || 180;
    qm.style.left = clamp(r.left + r.width / 2 - w / 2, 8, window.innerWidth - w - 8) + "px";
    qm.style.top = Math.max(48, r.top - 42) + "px";
  }, 150);
}
function hideQuickMenu() { clearTimeout(qmTimer); $("#quickMenu").hidden = true; }

/* -------------------- Nudge & Duplizieren ------------------------------- */

function offsetAnnot(a, dx, dy) {
  if (a.type === "path") a.points = a.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  else if (a.type === "line" || a.type === "arrow") { a.x1 += dx; a.y1 += dy; a.x2 += dx; a.y2 += dy; }
  else if (a.type === "textmark") a.rects = a.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy }));
  else { a.x += dx; a.y += dy; }
}

function nudgeSelected(dx, dy) {
  if (!state.sel) return;
  const entry = pageById(state.sel.pageId);
  const a = entry && entry.annots.find((x) => x.id === state.sel.annotId);
  if (!a) return;
  const before = deep(entry.annots);
  offsetAnnot(a, dx, dy);
  // Aufeinanderfolgende Nudges zu einem Undo-Schritt zusammenfassen
  const last = state.undo[state.undo.length - 1];
  const now = Date.now();
  if (last && last._nudge === a.id && now - last._t < 1500) {
    last.after = deep(entry.annots); last._t = now;
  } else {
    pushUndo(entry, before);
    const op = state.undo[state.undo.length - 1];
    op._nudge = a.id; op._t = now;
  }
  renderAnnots(entry);
}

function duplicateSelected() {
  if (!state.sel) return;
  const entry = pageById(state.sel.pageId);
  const a = entry && entry.annots.find((x) => x.id === state.sel.annotId);
  if (!a) return;
  const before = deep(entry.annots);
  const copy = deep(a);
  copy.id = uid();
  offsetAnnot(copy, 14, 14);
  entry.annots.push(copy);
  pushUndo(entry, before);
  renderAnnots(entry);
  selectAnnot(entry, copy.id);
}

/* ------------------------------ Drucken --------------------------------- */

function imageElFor(imgId) {
  const info = state.images[imgId];
  if (!info) return Promise.resolve(null);
  if (info._imgEl) return Promise.resolve(info._imgEl);
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => { info._imgEl = im; res(im); };
    im.onerror = () => res(null);
    im.src = info.url;
  });
}

/* Anmerkungen einer Seite direkt aufs Druck-Canvas zeichnen (vp1-Koordinaten × s) */
async function drawAnnotsToCanvas(entry, ctx, s) {
  for (const a of entry.annots) {
    ctx.save();
    if (a.type === "path" && a.points.length > 1) {
      ctx.strokeStyle = a.color; ctx.lineWidth = a.width * s;
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.globalAlpha = a.opacity ?? 1;
      if (a.blend) ctx.globalCompositeOperation = "multiply";
      ctx.beginPath();
      ctx.moveTo(a.points[0].x * s, a.points[0].y * s);
      for (const p of a.points.slice(1)) ctx.lineTo(p.x * s, p.y * s);
      ctx.stroke();
    } else if (a.type === "line" || a.type === "arrow") {
      ctx.strokeStyle = a.color; ctx.lineWidth = a.width * s; ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(a.x1 * s, a.y1 * s); ctx.lineTo(a.x2 * s, a.y2 * s);
      if (a.type === "arrow") {
        const h = arrowHead(a);
        ctx.moveTo(h[0].x * s, h[0].y * s); ctx.lineTo(a.x2 * s, a.y2 * s); ctx.lineTo(h[1].x * s, h[1].y * s);
      }
      ctx.stroke();
    } else if (a.type === "rect") {
      ctx.strokeStyle = a.color; ctx.lineWidth = a.width * s;
      ctx.strokeRect(a.x * s, a.y * s, a.w * s, a.h * s);
    } else if (a.type === "whiteout") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(a.x * s, a.y * s, a.w * s, a.h * s);
    } else if (a.type === "ellipse") {
      ctx.strokeStyle = a.color; ctx.lineWidth = a.width * s;
      ctx.beginPath();
      ctx.ellipse((a.x + a.w / 2) * s, (a.y + a.h / 2) * s, a.w / 2 * s, a.h / 2 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (a.type === "textmark") {
      for (const r of a.rects) {
        if (a.mode === "highlight") {
          ctx.globalAlpha = 0.42; ctx.globalCompositeOperation = "multiply";
          ctx.fillStyle = a.color;
          ctx.fillRect(r.x * s, r.y * s, r.w * s, r.h * s);
        } else {
          ctx.strokeStyle = a.color; ctx.lineWidth = Math.max(1, r.h * 0.07) * s;
          const y = a.mode === "underline" ? r.y + r.h - 1 : r.y + r.h / 2;
          ctx.beginPath(); ctx.moveTo(r.x * s, y * s); ctx.lineTo((r.x + r.w) * s, y * s); ctx.stroke();
        }
      }
    } else if ((a.type === "text" || a.type === "textedit") && a.text.trim()) {
      ctx.font = `${a.size * s}px Helvetica, Arial, sans-serif`;
      ctx.textBaseline = "alphabetic";
      const lines = a.text.split("\n");
      const isTe = a.type === "textedit";
      if (isTe) {
        let w = a.w, h = Math.max(a.h, lines.length * a.size * 1.25 + 2);
        for (const line of lines) w = Math.max(w, ctx.measureText(line).width / s + 4);
        ctx.fillStyle = a.bg;
        ctx.fillRect(a.x * s, a.y * s, w * s, h * s);
      }
      ctx.fillStyle = a.color;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], (a.x + (isTe ? 2 : 0)) * s, (a.y + (isTe ? 1.5 : 0) + a.size * 0.93 + i * a.size * 1.25) * s);
      }
    } else if (a.type === "textbox" && (a.text || "").trim()) {
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = a.color;
      const pad = 2;
      const maxW = Math.max(4, a.w - pad * 2);
      const measure = (t, sz) => { ctx.font = `${sz * s}px Helvetica, Arial, sans-serif`; return ctx.measureText(t).width / s; };
      const lines = layoutRichRuns(tbRuns(a), a.size, maxW, measure);
      let yTop = a.y + pad;
      for (const ln of lines) {
        let x = a.x + pad;
        const baseY = yTop + ln.ascent * 0.93;
        for (const seg of ln.segs) {
          ctx.font = `${seg.size * s}px Helvetica, Arial, sans-serif`;
          ctx.fillText(seg.text, x * s, baseY * s);
          x += ctx.measureText(seg.text).width / s;
        }
        yTop += ln.height;
      }
    } else if (a.type === "image") {
      const im = await imageElFor(a.imgId);
      if (im) ctx.drawImage(im, a.x * s, a.y * s, a.w * s, a.h * s);
    } else if (a.type === "note") {
      ctx.font = `${NOTE_SIZE * s * 0.9}px sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText("🗨", a.x * s, a.y * s);
    }
    ctx.restore();
  }
}

async function printDoc() {
  if (!state.pages.length) return;
  if (state.pages.length > 80 && !confirm(`${state.pages.length} Seiten drucken? Das kann etwas dauern.`)) return;
  setStatus("Bereite Druck vor …");
  let root = $("#printRoot");
  if (root) root.remove();
  root = document.createElement("div");
  root.id = "printRoot";
  document.body.appendChild(root);
  try {
    for (const entry of state.pages) {
      const s = 2; // ~144 dpi
      const vp = entry.pdfPage.getViewport({ scale: s, rotation: rotTotal(entry) });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width; canvas.height = vp.height;
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await entry.pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
      await drawAnnotsToCanvas(entry, ctx, s);
      root.appendChild(canvas);
    }
    setStatus("Druckdialog geöffnet.");
    window.print();
  } catch (err) {
    alert("Drucken fehlgeschlagen:\n" + err.message);
  }
}
window.addEventListener("afterprint", () => {
  const root = $("#printRoot");
  if (root) root.remove();
});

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
    out.setProducer("DeltaPDF");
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
        } else if ((a.type === "text" || a.type === "textedit") && a.text.trim()) {
          const lines = a.text.split("\n");
          const lh = a.size * 1.25;
          if (a.type === "textedit") {
            // Abdeckung in Hintergrundfarbe, groß genug für den neuen Text
            let w = a.w, h = a.h;
            for (const line of lines) {
              w = Math.max(w, font.widthOfTextAtSize(sanitizeWinAnsi(line), a.size) + 4);
            }
            h = Math.max(h, lines.length * lh + 2);
            const d = `M${sv(a.x, a.y)} L${sv(a.x + w, a.y)} L${sv(a.x + w, a.y + h)} L${sv(a.x, a.y + h)} Z`;
            page.drawSvgPath(d, { ...svgOpts, color: hexToRgb(a.bg), borderWidth: 0 });
          }
          const padX = a.type === "textedit" ? 2 : 0;
          const padY = a.type === "textedit" ? 1.5 : 0;
          for (let i = 0; i < lines.length; i++) {
            if (!lines[i]) continue;
            const [X, Y] = toPdf(a.x + padX, a.y + padY + a.size * 0.93 + i * lh);
            page.drawText(sanitizeWinAnsi(lines[i]), {
              x: X, y: Y, size: a.size, font,
              color: hexToRgb(a.color), rotate: degrees(rot),
            });
          }
        } else if (a.type === "textbox" && (a.text || "").trim()) {
          const pad = 2;
          const maxW = Math.max(4, a.w - pad * 2);
          const lines = layoutRichRuns(tbRuns(a), a.size, maxW,
            (t, sz) => font.widthOfTextAtSize(sanitizeWinAnsi(t), sz));
          let yTop = a.y + pad;
          for (const ln of lines) {
            let x = a.x + pad;
            const baseY = yTop + ln.ascent * 0.93;
            for (const seg of ln.segs) {
              const st = sanitizeWinAnsi(seg.text);
              if (st) {
                const [X, Y] = toPdf(x, baseY);
                page.drawText(st, { x: X, y: Y, size: seg.size, font, color: hexToRgb(a.color), rotate: degrees(rot) });
                x += font.widthOfTextAtSize(st, seg.size);
              }
            }
            yTop += ln.height;
          }
        } else if (a.type === "textmark") {
          for (const r of a.rects) {
            if (a.mode === "highlight") {
              const d = `M${sv(r.x, r.y)} L${sv(r.x + r.w, r.y)} L${sv(r.x + r.w, r.y + r.h)} L${sv(r.x, r.y + r.h)} Z`;
              page.drawSvgPath(d, { ...svgOpts, color: hexToRgb(a.color), opacity: 0.42, blendMode: BlendMode.Multiply });
            } else {
              const y = a.mode === "underline" ? r.y + r.h - 1 : r.y + r.h / 2;
              page.drawSvgPath(`M${sv(r.x, y)} L${sv(r.x + r.w, y)}`, {
                ...svgOpts, borderColor: hexToRgb(a.color), borderWidth: Math.max(1, r.h * 0.07),
              });
            }
          }
        } else if (a.type === "note") {
          // Echte PDF-Notiz-Annotation (öffnet als Popup in Acrobat & Co.)
          const [x1, y1] = toPdf(a.x, a.y + NOTE_SIZE);
          const [x2, y2] = toPdf(a.x + NOTE_SIZE, a.y);
          const n = parseInt(a.color.slice(1), 16);
          const annotDict = out.context.obj({
            Type: "Annot", Subtype: "Text",
            Rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
            Contents: PDFLib.PDFHexString.fromText(a.text || ""),
            T: PDFLib.PDFHexString.fromText("Notiz"),
            Name: "Comment",
            C: [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255],
            M: PDFLib.PDFString.fromDate(new Date()),
            F: 4,
          });
          const ref = out.context.register(annotDict);
          const existing = page.node.lookup(PDFLib.PDFName.of("Annots"));
          if (existing) existing.push(ref);
          else page.node.set(PDFLib.PDFName.of("Annots"), out.context.obj([ref]));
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
    if (window.electronAPI) {
      // Bekanntes Original → Überschreiben anbieten; sonst "Speichern unter"-Dialog.
      const r = await window.electronAPI.savePdf({
        suggestedName: filename,
        defaultDir: state.docDir,
        originalPath: state.docPath,
        bytes,
      });
      if (r && r.ok) {
        // Gespeicherte Datei wird zum aktuellen Dokument (weitere Speicherungen dorthin)
        if (r.path) {
          state.docPath = r.path;
          if (r.dir) state.docDir = r.dir;
          if (r.name) {
            state.docName = r.name;
            $("#stDoc").textContent = r.name;
            document.title = r.name + " — DeltaPDF";
          }
        }
        setStatus(`Gespeichert: ${r.path}`);
        return true;
      }
      if (r && r.canceled) { setStatus("Speichern abgebrochen."); return false; }
      throw new Error((r && r.error) || "Speichern fehlgeschlagen");
    }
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
  if (!state.pages.length) return false;
  const base = state.docName.replace(/\.pdf$/i, "");
  const ok = await exportPdf(state.pages, base + "_bearbeitet.pdf");
  if (ok) state.dirty = false;
  return ok;
}

/* Für den Electron-Hauptprozess (Schließen-Dialog) */
Object.defineProperty(window, "__isDirty", { get: () => state.dirty });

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
  textbox: "Bereich aufziehen und Absatztext eintippen — Text bricht automatisch um",
  textedit: "Auf eine Textzeile im Dokument klicken, um sie zu ersetzen",
  whiteout: "Bereich aufziehen, der weiß abgedeckt wird",
  note: "Auf die Seite klicken, um eine Notiz anzuheften (Doppelklick: bearbeiten)",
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
  $("#inpFontSize").addEventListener("change", (e) => {
    state.fontSize = +e.target.value;
    // Wird gerade eine Textbox bearbeitet, nur die Auswahl/den neuen Text skalieren
    if (applyFontSizeToActiveTextbox(state.fontSize)) return;
    applyStyleToSelection();
  });

  $("#btnUndo").addEventListener("click", doUndo);
  $("#btnRedo").addEventListener("click", doRedo);

  $("#btnZoomIn").addEventListener("click", () => zoomStep(1));
  $("#btnZoomOut").addEventListener("click", () => zoomStep(-1));
  $("#btnFitWidth").addEventListener("click", fitWidth);
  $("#btnFitPage").addEventListener("click", fitPage);

  $("#inpPage").addEventListener("change", (e) => {
    pushHistory();
    gotoPage(clamp(+e.target.value || 1, 1, state.pages.length));
  });
  $("#btnNavBack").addEventListener("click", goBack);
  $("#btnNavFwd").addEventListener("click", goForward);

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
      else if (k === "p") { e.preventDefault(); printDoc(); }
      else if (k === "f") { e.preventDefault(); $("#inpSearch").focus(); $("#inpSearch").select(); }
      else if (k === "d" && !typing && state.sel) { e.preventDefault(); duplicateSelected(); }
      else if (k === "z" && !typing) { e.preventDefault(); doUndo(); }
      else if (k === "y" && !typing) { e.preventDefault(); doRedo(); }
      else if (k === "+" || k === "=") { e.preventDefault(); zoomStep(1); }
      else if (k === "-") { e.preventDefault(); zoomStep(-1); }
      return;
    }
    if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(); return; }
    if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); goForward(); return; }
    if (typing) return;

    const toolKeys = { v: "select", p: "pen", h: "highlight", l: "line", a: "arrow", r: "rect", e: "ellipse", t: "text", x: "textbox", b: "textedit", w: "whiteout", n: "note" };
    const k = e.key.toLowerCase();
    // H mit aktiver Textauswahl = Auswahl markieren statt Werkzeugwechsel
    if (k === "h" && getSelectionInfo()) { e.preventDefault(); createTextmark("highlight"); return; }
    if (toolKeys[k] && state.pages.length) { setTool(toolKeys[k]); return; }
    if (e.key === "Delete" || e.key === "Backspace") { if (state.sel) { e.preventDefault(); deleteSelected(); } }
    if (e.key === "F2" || e.key === "Enter") { if (editSelectedText()) e.preventDefault(); }
    if (state.sel && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) nudgeSelected(d[0], d[1]);
    }
    if (e.key === "Escape") {
      if (state.sel) selectAnnot({ id: null }, null);
      else setTool("select");
    }
  });

  // Warnung bei ungespeicherten Änderungen: nur im Browser über beforeunload —
  // in Electron würde preventDefault das Schließen stumm blockieren; dort
  // übernimmt der Hauptprozess das mit einem nativen Dialog (win.on close).
  if (!window.electronAPI) {
    window.addEventListener("beforeunload", (e) => {
      if (state.dirty) { e.preventDefault(); e.returnValue = ""; }
    });
  }

  window.addEventListener("resize", () => renderSelBox());

  // Quick-Menü bei Textauswahl
  document.addEventListener("selectionchange", updateQuickMenu);
  viewer.addEventListener("scroll", hideQuickMenu);
  const qm = $("#quickMenu");
  qm.addEventListener("pointerdown", (e) => e.preventDefault()); // Auswahl nicht verlieren
  qm.addEventListener("click", (e) => {
    const act = e.target.closest("button") && e.target.closest("button").dataset.act;
    if (act === "copy") copySelection();
    else if (act) createTextmark(act);
  });

  $("#btnPrint").addEventListener("click", printDoc);
}

/* Farbe/Stärke/Größe auf ausgewählte Anmerkung anwenden */
function applyStyleToSelection() {
  if (!state.sel) return;
  const entry = pageById(state.sel.pageId);
  if (!entry) return;
  const a = entry.annots.find((x) => x.id === state.sel.annotId);
  if (!a) return;
  // Wird die Textbox gerade bearbeitet, kein renderAnnots (würde die Bearbeitung
  // abbrechen). Farbe wirkt live auf die ganze Box, Fokus bleibt im Editor.
  if (activeTBEdit && activeTBEdit.a === a) {
    a.color = state.color;
    activeTBEdit.div.style.color = state.color;
    setDirty();
    activeTBEdit.focusBack();
    return;
  }
  const before = deep(entry.annots);
  if ("color" in a && a.type !== "whiteout" && a.type !== "image") a.color = state.color;
  if ("width" in a && a.type !== "text" && a.type !== "textedit" && a.type !== "textbox") a.width = state.strokeW;
  if (a.type === "text" || a.type === "textedit" || a.type === "textbox") a.size = state.fontSize;
  pushUndo(entry, before);
  renderAnnots(entry);
}

/* ------------------------------- Start ---------------------------------- */

setTool("select");
wireEvents();
updateUndoButtons();
setStatus("PDF öffnen oder per Drag & Drop hierher ziehen.");

/* Autostart: In Electron liefert der Hauptprozess die per Dateizuordnung
   geöffnete PDF; im Browser serviert sie der Windows-Launcher über ?open=<url>. */
(async () => {
  if (window.electronAPI) {
    try {
      const f = await window.electronAPI.getOpenFile();
      if (f && f.error) throw new Error(f.error);
      if (f) {
        await openFile(new File([f.data], f.name, { type: "application/pdf" }), false, f.path || null);
      }
    } catch (err) {
      setStatus("Automatisches Öffnen fehlgeschlagen: " + err.message);
    }
    return;
  }
  const params = new URLSearchParams(location.search);
  const openUrl = params.get("open");
  if (!openUrl) return;
  try {
    setStatus("Lade Dokument …");
    const resp = await fetch(openUrl);
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const name = params.get("name") || "dokument.pdf";
    await openFile(new File([bytes], name, { type: "application/pdf" }), false);
  } catch (err) {
    setStatus("Automatisches Öffnen fehlgeschlagen: " + err.message);
  }
})();
