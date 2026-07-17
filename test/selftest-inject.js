/* Selbsttest — wird in eine Kopie von index.html injiziert und headless ausgeführt */
(async () => {
  const logEl = document.createElement("pre");
  logEl.id = "testlog";
  document.body.appendChild(logEl);
  const out = (m) => { logEl.textContent += "TEST| " + m + "\n"; };
  window.onerror = (msg, src, line, col) => { out("JSERROR: " + msg + " @" + line + ":" + col); };
  window.onunhandledrejection = (e) => { out("REJECTION: " + (e.reason && e.reason.message)); };

  // Download abfangen, Export-Blob einsammeln
  let lastBlob = null;
  const origCreate = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { if (b instanceof Blob && b.type === "application/pdf") lastBlob = b; return origCreate(b); };
  HTMLAnchorElement.prototype.click = function () { out("download-intercepted: " + this.download); };

  try {
    // 1) Test-PDF erzeugen (3 Seiten mit Text)
    const doc = await PDFLib.PDFDocument.create();
    const f = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    for (let i = 0; i < 3; i++) {
      const p = doc.addPage([595, 842]);
      p.drawText("Hallo Welt Seite " + (i + 1), { x: 50, y: 700, size: 24, font: f });
    }
    // Interner Verweis (wie EPLAN-Querverweis): Seite 1 → Seite 3
    const linkDict = doc.context.obj({
      Type: "Annot", Subtype: "Link",
      Rect: [50, 640, 250, 720], Border: [0, 0, 0],
      Dest: [doc.getPage(2).ref, PDFLib.PDFName.of("XYZ"), 0, 800, null],
    });
    doc.getPage(0).node.set(PDFLib.PDFName.of("Annots"), doc.context.obj([doc.context.register(linkDict)]));
    // Gegenverweis (wie EPLAN): Seite 3 → zurück auf Seite 1
    const linkBack = doc.context.obj({
      Type: "Annot", Subtype: "Link",
      Rect: [300, 640, 500, 720], Border: [0, 0, 0],
      Dest: [doc.getPage(0).ref, PDFLib.PDFName.of("XYZ"), 0, 800, null],
    });
    doc.getPage(2).node.set(PDFLib.PDFName.of("Annots"), doc.context.obj([doc.context.register(linkBack)]));
    const bytes = await doc.save();
    const file = new File([bytes], "test.pdf", { type: "application/pdf" });

    // 2) Im Editor öffnen
    await openFile(file, false);
    out("pages=" + state.pages.length);

    // 3) Rendern abwarten (Polling statt fixer Wartezeit — Headless-Timing schwankt)
    const e0 = state.pages[0];
    for (let i = 0; i < 300 && !e0._rendered; i++) await new Promise((r) => setTimeout(r, 100));
    // Link-Ebene wird nach dem Seiten-Render asynchron befüllt
    for (let i = 0; i < 100 && !e0._el.querySelector(".linkLayer a"); i++) await new Promise((r) => setTimeout(r, 50));
    out("rendered=" + !!e0._rendered);
    out("spans=" + e0._el.querySelectorAll(".textLayer span").length);
    out("canvasW=" + e0._el.querySelector("canvas.pageCanvas").width);

    // 3b) Link-Verfolgung + Rücksprung (Historie)
    const linkEls = e0._el.querySelectorAll(".linkLayer a.pdfLink");
    out("links=" + linkEls.length);
    if (linkEls.length) {
      linkEls[0].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 400));
      updateCurrentPage();
      out("afterLink=" + state.currentPage);
      // Gegenverweis auf der Zielseite muss hervorgehoben sein (bis Seite verlassen wird);
      // langes Polling: die Zielseite muss dafür erst real fertig rendern
      for (let i = 0; i < 400 && !document.querySelector(".pdfLink.linkFocus"); i++) await new Promise((r) => setTimeout(r, 100));
      out("counterparts=" + document.querySelectorAll(".pdfLink.linkFocus").length);
      out("focusIds=" + (state.linkFocus ? state.linkFocus.linkIds.length : -1));
      const e2 = state.pages[2];
      out("dbg p3: rendered=" + !!e2._rendered + " linksDone=" + !!e2._linksDone +
        " layerAs=" + e2._el.querySelectorAll(".linkLayer a").length +
        " focusPage=" + (state.linkFocus ? (state.linkFocus.pageId === e2.id) : "-") +
        " ids=" + JSON.stringify(state.linkFocus ? state.linkFocus.linkIds : null) +
        " domIds=" + JSON.stringify([...e2._el.querySelectorAll(".linkLayer a")].map((a) => a.dataset.linkId)));
      goBack();
      await new Promise((r) => setTimeout(r, 100));
      updateCurrentPage();
      out("afterBack=" + state.currentPage);
      out("histFwd=" + state.hist.fwd.length);
      // Beim Verlassen der Zielseite muss die Hervorhebung erlöschen
      out("focusCleared=" + (document.querySelectorAll(".pdfLink.linkFocus, .linkTargetMarker").length === 0 && !state.linkFocus));
    }

    // 3c) Vorhandenen PDF-Text bearbeiten (Overlay: Abdeckung + neuer Text)
    const teSpan = e0._el.querySelector(".textLayer span");
    if (teSpan) {
      editExistingText(e0, teSpan);
      const te = e0.annots.find((x) => x.type === "textedit");
      out("teText=" + JSON.stringify(te && te.text));
      out("teColors=" + (te && (te.bg + "/" + te.color)));
      out("teSize=" + (te && te.size));
      if (document.activeElement && document.activeElement.isContentEditable) document.activeElement.blur();
      await new Promise((r) => setTimeout(r, 80));
      if (te) { te.text = "Ersetzter Titel 42"; renderAnnots(e0); }
    } else {
      out("teText=KEIN-SPAN");
    }

    // 4) Anmerkungen aller Typen setzen
    e0.annots.push({ id: "t1", type: "text", x: 60, y: 60, text: "Prüfung äöüß\nZeile 2", color: "#ff0000", size: 18 });
    e0.annots.push({ id: "p1", type: "path", points: [{ x: 10, y: 10 }, { x: 100, y: 80 }, { x: 150, y: 30 }], color: "#0000ff", width: 3, opacity: 1 });
    e0.annots.push({ id: "hl1", type: "path", points: [{ x: 45, y: 140 }, { x: 250, y: 140 }], color: "#ffee00", width: 14, opacity: 0.45, blend: true });
    e0.annots.push({ id: "r1", type: "rect", x: 200, y: 200, w: 100, h: 50, color: "#00aa00", width: 2 });
    e0.annots.push({ id: "e1", type: "ellipse", x: 250, y: 300, w: 120, h: 60, color: "#aa00aa", width: 2 });
    e0.annots.push({ id: "w1", type: "whiteout", x: 40, y: 400, w: 150, h: 40 });
    e0.annots.push({ id: "a1", type: "arrow", x1: 300, y1: 500, x2: 420, y2: 560, color: "#ff8800", width: 3 });
    e0.annots.push({ id: "l1", type: "line", x1: 100, y1: 600, x2: 400, y2: 600, color: "#333333", width: 2 });
    e0.annots.push({ id: "m1", type: "textmark", mode: "highlight", rects: [{ x: 50, y: 50, w: 120, h: 14 }, { x: 50, y: 66, w: 80, h: 14 }], color: "#ffe234" });
    e0.annots.push({ id: "m2", type: "textmark", mode: "underline", rects: [{ x: 50, y: 90, w: 120, h: 14 }], color: "#ff0000" });
    e0.annots.push({ id: "n1", type: "note", x: 200, y: 40, text: "Eine Notiz äöü", color: "#ffd43b" });
    renderAnnots(e0);
    out("svgEls=" + e0._el.querySelectorAll("svg.annotSvg .annot-el").length);
    out("txtDivs=" + e0._el.querySelectorAll(".txtAnnot").length);

    // 5) Seite drehen (Annotations-Remap + Export auf gedrehter Seite)
    rotatePage(e0, 90);
    out("rot=" + rotTotal(e0));

    // 5b) Textfeld nachträglich editieren (Fix: Doppelklick/F2)
    const t1a = e0.annots.find((a) => a.id === "t1");
    const tdiv = e0._el.querySelector('.txtAnnot[data-id="t1"]');
    startEditText(e0, t1a, tdiv);
    tdiv.innerText = "Editiert äöü\nNeu";
    tdiv.blur();
    await new Promise((r) => setTimeout(r, 80));
    out("editedText=" + JSON.stringify(e0.annots.find((a) => a.id === "t1").text));
    out("editUndoDepth=" + state.undo.length);

    // 6) Suche
    await doSearch("hallo");
    out("matches=" + state.matches.length);

    // 7) Seitenoperationen: verschieben + leere Seite
    await pageAction(state.pages[1].id, "down");
    await addBlankPage();
    out("pagesAfterOps=" + state.pages.length);

    // 7b) Drag&Drop-Umsortierung (Logik): letzte Seite nach ganz vorn, dann zurück
    const orderBefore = state.pages.map((p) => p.id).join(",");
    const lastPage = state.pages[state.pages.length - 1];
    movePageTo(lastPage.id, state.pages[0].id, true);
    out("dndMoved=" + (state.pages[0].id === lastPage.id));
    movePageTo(lastPage.id, state.pages[state.pages.length - 1].id, false);
    out("dndRestored=" + (state.pages.map((p) => p.id).join(",") === orderBefore));

    // 8) Export
    const ok = await exportPdf(state.pages, "out.pdf");
    out("export=" + ok);

    // 9) Re-Import des Exports validieren
    if (lastBlob) {
      const buf = new Uint8Array(await lastBlob.arrayBuffer());
      out("exportBytes=" + buf.length);
      const raw = Array.from(buf).map((b) => String.fromCharCode(b)).join("");
      const inflate = async (bytes) => {
        try {
          const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
          return new Uint8Array(await new Response(s).arrayBuffer());
        } catch (e) { return null; }
      };
      const tjs = [];
      let m2, reStream = /stream\r?\n/g;
      while ((m2 = reStream.exec(raw))) {
        const start = m2.index + m2[0].length;
        const end = raw.indexOf("endstream", start);
        if (end < 0) continue;
        let seg = buf.slice(start, end);
        while (seg.length && (seg[seg.length - 1] === 10 || seg[seg.length - 1] === 13)) seg = seg.slice(0, -1);
        let txt = seg[0] === 0x78 ? (await inflate(seg)) : seg;
        if (!txt) { out("inflateFail@" + start); continue; }
        const str = Array.from(txt).map((b) => String.fromCharCode(b)).join("");
        for (const mm of str.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
          const hex = mm[1];
          let dec = "";
          for (let i = 0; i < hex.length; i += 2) dec += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
          tjs.push(dec);
        }
        for (const mm of str.matchAll(/\(((?:[^\\)]|\\.)*)\)\s*Tj/g)) tjs.push(mm[1]);
      }
      out("decodedTj=" + JSON.stringify(tjs));
      out("teExported=" + tjs.includes("Ersetzter Titel 42"));
      const redoc = await PDFLib.PDFDocument.load(buf.slice(), { ignoreEncryption: true });
      const fdict = redoc.getPage(0).node.Resources().get(PDFLib.PDFName.of("Font"));
      out("fontRes=" + (fdict ? fdict.toString().replace(/\s+/g, " ") : "none"));
      // Notiz muss als echte PDF-Annotation ankommen
      const annotsArr = redoc.getPage(0).node.lookup(PDFLib.PDFName.of("Annots"));
      out("annotCount=" + (annotsArr ? annotsArr.size() : 0));
      if (annotsArr && annotsArr.size()) {
        let noteDict = null;
        for (let i = 0; i < annotsArr.size(); i++) {
          const d = annotsArr.lookup(i);
          const st = d.lookup(PDFLib.PDFName.of("Subtype"));
          if (st && st.toString() === "/Text") noteDict = d;
        }
        out("noteContents=" + (noteDict ? noteDict.lookup(PDFLib.PDFName.of("Contents")).decodeText() : "KEINE"));
      }
      const re = await pdfjsLib.getDocument({ data: buf.slice() }).promise;
      out("reimportPages=" + re.numPages);
      const rp1 = await re.getPage(1);
      out("reimportRot=" + rp1.rotate);
      const tc = await rp1.getTextContent();
      out("reimportItems=" + JSON.stringify(tc.items.map((i) => i.str)));

      // Rendering-Pixeltest: Text-Annotation t1 muss an ihrer Position sichtbar sein
      const t1entry = state.pages.find((p) => p.annots.some((x) => x.id === "t1"));
      const t1 = t1entry.annots.find((x) => x.id === "t1");
      out("t1pos=" + t1.x.toFixed(0) + "," + t1.y.toFixed(0));
      const rvp = rp1.getViewport({ scale: 1 });
      out("rvpDims=" + Math.round(rvp.width) + "x" + Math.round(rvp.height));
      const cv = document.createElement("canvas");
      cv.width = rvp.width; cv.height = rvp.height;
      const cx = cv.getContext("2d", { alpha: false });
      cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);
      await rp1.render({ canvasContext: cx, viewport: rvp }).promise;
      const count = (x, y, w, h) => {
        const d = cx.getImageData(Math.max(0, x), Math.max(0, y), w, h).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 140) n++;
        return n;
      };
      out("darkAtText=" + count(t1.x - 4, t1.y - 4, 200, 60));
      out("sanitized=" + JSON.stringify(sanitizeWinAnsi("Prüfung äöüß")));
      out("annotText=" + JSON.stringify(state.pages.find((p) => p.annots.some((a) => a.id === "t1")).annots.find((a) => a.id === "t1").text));
    } else {
      out("NO-BLOB");
    }
    out("DONE");
  } catch (err) {
    out("FAIL: " + (err && (err.stack || err.message)));
  }
})();
