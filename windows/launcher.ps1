# BESTER PDF Editor — Windows-Launcher
# Startet einen lokalen Mini-Webserver (nur 127.0.0.1) für die App und die
# übergebene PDF-Datei und öffnet den Standardbrowser. Beendet sich nach
# 5 Minuten ohne Anfragen selbst (die geladene Seite läuft dann weiter,
# alles Nötige ist im Browser-Speicher).
param(
  [string]$PdfPath = "",
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot   # Projektordner (enthält index.html)

# Freien Port finden
$listener = $null; $port = 0
foreach ($p in 8420..8460) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://127.0.0.1:$p/")
    $l.Start()
    $listener = $l; $port = $p
    break
  } catch { }
}
if (-not $listener) { exit 1 }

$mime = @{
  ".html" = "text/html; charset=utf-8"
  ".js"   = "text/javascript; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".pdf"  = "application/pdf"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".ico"  = "image/x-icon"
  ".md"   = "text/plain; charset=utf-8"
}

$pdfFull = $null
$openQuery = ""
if ($PdfPath -and (Test-Path -LiteralPath $PdfPath)) {
  $pdfFull = (Resolve-Path -LiteralPath $PdfPath).Path
  $name = [IO.Path]::GetFileName($pdfFull)
  $openQuery = "?open=doc.pdf&name=" + [Uri]::EscapeDataString($name)
}

"PORT=$port" | Out-Host
if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$port/index.html$openQuery" }

while ($true) {
  $task = $listener.GetContextAsync()
  if (-not $task.Wait(300000)) { break }   # 5 Minuten Leerlauf -> Ende
  $ctx = $task.Result
  $res = $ctx.Response
  try {
    $path = $ctx.Request.Url.AbsolutePath.TrimStart("/")
    if ($path -eq "") { $path = "index.html" }
    $bytes = $null
    if ($path -eq "doc.pdf" -and $pdfFull) {
      $bytes = [IO.File]::ReadAllBytes($pdfFull)
      $res.ContentType = "application/pdf"
    } else {
      $full = [IO.Path]::GetFullPath((Join-Path $root $path))
      if ($full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $full -PathType Leaf)) {
        $bytes = [IO.File]::ReadAllBytes($full)
        $ext = [IO.Path]::GetExtension($full).ToLower()
        if ($mime.ContainsKey($ext)) { $res.ContentType = $mime[$ext] } else { $res.ContentType = "application/octet-stream" }
      }
    }
    if ($bytes) {
      $res.StatusCode = 200
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $res.StatusCode = 404
    }
  } catch {
    try { $res.StatusCode = 500 } catch { }
  } finally {
    try { $res.OutputStream.Close() } catch { }
  }
}
$listener.Stop()
