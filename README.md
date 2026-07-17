# 📄 BESTER PDF Editor

Ein schneller, vollständig **lokaler** PDF-Editor im Browser — inspiriert von
[PDF-XChange Editor](https://www.pdf-xchange.com/product/pdf-xchange-editor):
funktionsdicht, schnell, ohne Cloud, ohne Installation, ohne Abo.

## Starten

Einfach **`index.html` doppelklicken** — läuft komplett offline im Browser
(Edge/Chrome/Firefox). Kein Server, kein Build, keine Internetverbindung nötig;
alle Bibliotheken liegen lokal in `libs/`.

## Desktop-App (Electron)

Aus derselben Codebasis lässt sich eine echte Windows-App bauen — ohne
Node/npm, das Build-Skript lädt nur die Electron-Runtime (einmalig ~110 MB)
und legt die App-Dateien hinein:

```powershell
powershell -ExecutionPolicy Bypass -File windows\build-electron.ps1
```

Ergebnis: `dist\BESTER-PDF-Editor\BESTER-PDF-Editor.exe` — eigenes Fenster,
eigener Taskleisten-Eintrag, nimmt PDF-Pfade als Argument entgegen
(Doppelklick auf PDFs nach Registrierung, s. u.), und **Speichern öffnet
einen echten Dialog** mit dem Ursprungsordner der Datei als Vorgabe
(Überschreiben möglich) statt eines Browser-Downloads. Jede weitere
geöffnete PDF bekommt ein eigenes Fenster (Einzelinstanz).

Nach Code-Änderungen das Build-Skript einfach erneut ausführen.

## Als Standard-App für PDFs in Windows

Einmalig registrieren (pro Benutzer, kein Admin nötig):

```powershell
powershell -ExecutionPolicy Bypass -File windows\install-standardapp.ps1
```

Danach den letzten Schritt bestätigen — Windows erlaubt das aus
Sicherheitsgründen nur per Benutzerklick:
**Rechtsklick auf eine PDF → „Öffnen mit“ → „Andere App auswählen“ →
BESTER PDF Editor → „Immer“.**
(Alternativ: Einstellungen → Apps → Standard-Apps → BESTER PDF Editor.)

Ab dann öffnet ein Doppelklick auf jede PDF den Editor mit genau dieser Datei.
Das Skript registriert bevorzugt die **Electron-Exe** (falls
`windows\build-electron.ps1` ausgeführt wurde); sonst die Browser-Variante:
`windows\launch-hidden.vbs` startet unsichtbar den `windows\launcher.ps1`,
der einen Mini-Webserver nur auf `127.0.0.1` hochzieht (freier Port ab 8420),
App + PDF ausliefert und den Standardbrowser öffnet. Der Server liefert
ausschließlich Dateien aus dem Projektordner plus die angeklickte PDF und
beendet sich nach 5 Minuten Leerlauf von selbst.

Rückgängig machen: `powershell -ExecutionPolicy Bypass -File windows\uninstall-standardapp.ps1`

## Funktionen

**Anzeigen & Navigieren**
- Fortlaufendes Scrollen, Seitenminiaturansichten, Seitennavigation
- **Link-Verfolgung**: interne PDF-Verweise (z. B. Kreuzverweise in
  EPLAN-Schaltplänen) sind klickbar und springen exakt zur Zielposition;
  externe URLs öffnen im Browser
- **Gegenverweis-Hervorhebung**: nach einem Link-Sprung werden auf der
  Zielseite alle Verweise markiert, die zurück zur Ursprungsseite zeigen
  (der EPLAN-Gegenkontakt) — die Markierung bleibt, bis man die Seite
  verlässt; gibt es keinen Rückverweis, pulsiert ein Marker am Zielpunkt
- **Sprung-Historie** mit Zurück/Vor (Alt+← / Alt+→) — wie in PDF-XChange;
  auch Sprünge über Miniaturen und Seitenzahl-Eingabe landen in der Historie
- Zoom (Strg+Mausrad, Buttons, An-Breite / Ganze-Seite), bis 600 %
- Textauswahl und **Volltextsuche** mit Treffer-Hervorhebung und Navigation
- Lazy Rendering — auch große Dokumente bleiben flüssig

**Anmerkungen** (werden beim Speichern fest ins PDF eingebettet)
- **Quick-Menü bei Textauswahl**: Markieren, Unterstreichen, Durchstreichen, Kopieren
- ✏️ Freihand-Stift · 🖍️ Textmarker (transparent, Multiply-Blend)
- Linie, Pfeil, Rechteck, Ellipse (Shift = gerade/quadratisch)
- 𝐓 Textfelder (mehrzeilig, Umlaute, Farbe, Schriftgröße) — nachträglich
  editierbar per Doppelklick oder F2
- ✏️ **Vorhandenen PDF-Text bearbeiten** (Werkzeug „Bearbeiten“, Taste B):
  Klick auf eine Textzeile erkennt Zeile, Schriftgröße sowie Text- und
  Hintergrundfarbe automatisch (Pixel-Sampling) und ersetzt sie durch eine
  passende Abdeckung mit neuem Text — direkt an Ort und Stelle editierbar
- 🗨 **Notizen** (Sticky Notes) — beim Export echte PDF-Popup-Annotationen
  (öffnen sich in Acrobat & Co.)
- ⬜ Whiteout zum Abdecken von Inhalten
- 🖼️ Bilder/Stempel (PNG/JPEG) einfügen, verschieben, skalieren
- Auswählen, Verschieben (auch per Pfeiltasten), Größe ändern, Duplizieren
  (Strg+D), Löschen, **Undo/Redo**

**Seiten verwalten**
- Drehen (links/rechts — Anmerkungen drehen korrekt mit)
- Umsortieren per **Drag & Drop** in der Seitenleiste (oder hoch/runter-Buttons)
- Löschen, leere Seite einfügen
- Einzelne Seite als PDF **extrahieren**
- Mehrere PDFs **zusammenführen** (Anhängen-Button oder Drag & Drop)

**Speichern & Drucken**
- Export als neues PDF über pdf-lib — Seitenreihenfolge, Drehungen und alle
  Anmerkungen werden übernommen; gedrehte Seiten werden korrekt behandelt
- 🖨️ Drucken (Strg+P) **inklusive Anmerkungen** über den Browser-Druckdialog

## Tastenkürzel

| Kürzel | Funktion |
|---|---|
| `Strg+O` / `Strg+S` / `Strg+P` | Öffnen / Speichern / Drucken |
| Klick auf Verweis | Link verfolgen (interne Ziele & URLs) |
| `Alt+←` / `Alt+→` | Zurück / Vor in der Sprung-Historie |
| `Strg+F` | Suchen (Enter = weiter, Shift+Enter = zurück) |
| `Strg+Z` / `Strg+Y` | Rückgängig / Wiederholen |
| `Strg+D` | Ausgewählte Anmerkung duplizieren |
| `Strg` + `+`/`−`/Mausrad | Zoom |
| `V P H L A R E T N W` | Werkzeuge |
| Text auswählen | Quick-Menü: Markieren / Unter- / Durchstreichen / Kopieren |
| `F2` / Doppelklick | Textfeld oder Notiz bearbeiten |
| Pfeiltasten (+`Shift`) | Ausgewählte Anmerkung verschieben |
| `Entf` | Ausgewählte Anmerkung löschen |
| `Esc` | Auswahl aufheben / zurück zur Auswahl |

## Technik

| Komponente | Zweck |
|---|---|
| [pdf.js](https://mozilla.github.io/pdf.js/) 3.11 | Rendering, Textebene, Suche |
| [pdf-lib](https://pdf-lib.js.org/) 1.17 | Seiten kopieren/drehen, Anmerkungen zeichnen, Export |

Anmerkungen werden in Viewport-Koordinaten (Skalierung 1) gehalten und beim
Export über `viewport.convertToPdfPoint` in den PDF-Benutzerraum transformiert —
dadurch stimmen Positionen auch auf gedrehten Seiten exakt.

## Selbsttest

```powershell
powershell -File test\run-selftest.ps1
```

Erzeugt headless (Edge) ein Test-PDF, öffnet es im Editor, setzt alle
Anmerkungstypen, dreht/verschiebt Seiten, sucht, exportiert, re-importiert und
prüft das Ergebnis inklusive Pixeltest des gerenderten Exports.

## Grenzen (Roadmap)

- Textbearbeitung ersetzt per Abdeckung + neuem Text (Helvetica): Der
  Originaltext bleibt technisch unter der Abdeckung im PDF erhalten —
  das ist **keine Schwärzung/Redaction** für vertrauliche Inhalte, und die
  Original-Schriftart wird nicht übernommen
- Kein OCR, kein Ausfüllen interaktiver AcroForm-Formulare
- Interne Links funktionieren im Editor; im exportierten PDF werden ihre
  Sprungziele nach Seiten-Umsortierung nicht neu verdrahtet
- Passwortgeschützte PDFs: Öffnen mit Passwort ja, Export entfernt ggf. den Schutz nicht zuverlässig
