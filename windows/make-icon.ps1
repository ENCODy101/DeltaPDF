# Erzeugt electron\icon.ico aus der Delta-Marke (SVG) ohne Fremd-Tools:
# rendert die SVG headless mit Edge (wie der Selbsttest) in mehreren Groessen
# und setzt daraus eine PNG-eingebettete .ico zusammen (Vista+-Format).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root "electron\icon.ico"

$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }
if (-not (Test-Path $edge)) { throw "Microsoft Edge nicht gefunden (fuer das Icon-Rendering benoetigt)." }

# Delta-Marke als SVG (identisch zum In-App-Logo / Favicon). Die Groesse wird
# je Durchlauf explizit in Pixel gesetzt, damit die Ausgabe deterministisch ist.
$svgInner = "<rect x='1' y='1' width='22' height='22' rx='5.5' fill='#2563eb'/><path d='M12 4.8 20 18.5 4 18.5Z' fill='#fff'/><rect x='4' y='18.5' width='16' height='2.2' rx='1.1' fill='#dc2626'/>"

$sizes = 256, 64, 48, 32, 16
$pngs = @()
foreach ($s in $sizes) {
  $html = "<!doctype html><meta charset='utf-8'><style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style><svg xmlns='http://www.w3.org/2000/svg' width='$s' height='$s' viewBox='0 0 24 24'>$svgInner</svg>"
  $htmlFile = Join-Path $env:TEMP "deltapdf_icon_$s.html"
  [IO.File]::WriteAllText($htmlFile, $html, (New-Object System.Text.UTF8Encoding $false))
  $url = 'file:///' + ($htmlFile -replace '\\', '/')

  $png = Join-Path $env:TEMP "deltapdf_icon_$s.png"
  if (Test-Path $png) { Remove-Item $png -Force }
  # Eigenes Edge-Profil je Groesse: isolierte Instanz ohne Profil-Lock-Konflikt,
  # haengt sich nicht an ein laufendes Edge und beendet sich sauber.
  $edgeProfile = Join-Path $env:TEMP ("deltapdf_edge_" + [guid]::NewGuid().ToString('N'))
  $edgeArgs = @(
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
    "--default-background-color=00000000", "--user-data-dir=$edgeProfile",
    "--screenshot=$png", "--window-size=$s,$s", $url
  )
  # Headless-Edge beendet sich nach dem Screenshot nicht zuverlaessig (haengt am
  # Broker). Darum nicht auf Prozess-Exit warten, sondern auf die PNG-Datei pollen
  # und danach gezielt nur die isolierte Instanz (per Profilpfad) beenden.
  Start-Process -FilePath $edge -ArgumentList $edgeArgs -WindowStyle Hidden | Out-Null
  $ok = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    if ((Test-Path $png) -and ((Get-Item $png).Length -gt 0)) { Start-Sleep -Milliseconds 400; $ok = $true; break }
  }
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($edgeProfile) } |
    ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
  Remove-Item -Recurse -Force $edgeProfile -ErrorAction SilentlyContinue
  if (-not $ok) { throw "Rendern fehlgeschlagen fuer Groesse $s (Timeout)." }
  $pngs += @{ size = $s; bytes = [IO.File]::ReadAllBytes($png) }
}

# ICO zusammensetzen: ICONDIR + je ICONDIRENTRY + PNG-Daten
$ms = New-Object IO.MemoryStream
$bw = New-Object IO.BinaryWriter($ms)
$bw.Write([uint16]0)            # reserved
$bw.Write([uint16]1)            # type = icon
$bw.Write([uint16]$pngs.Count)  # Anzahl Bilder
$offset = 6 + 16 * $pngs.Count
foreach ($p in $pngs) {
  $dim = if ($p.size -ge 256) { 0 } else { $p.size }   # 0 bedeutet 256
  $bw.Write([byte]$dim)         # Breite
  $bw.Write([byte]$dim)         # Hoehe
  $bw.Write([byte]0)            # Farbpalette
  $bw.Write([byte]0)            # reserved
  $bw.Write([uint16]1)          # Farbebenen
  $bw.Write([uint16]32)         # Bits pro Pixel
  $bw.Write([uint32]$p.bytes.Length)
  $bw.Write([uint32]$offset)
  $offset += $p.bytes.Length
}
foreach ($p in $pngs) { $bw.Write($p.bytes) }
$bw.Flush()
[IO.File]::WriteAllBytes($out, $ms.ToArray())
$bw.Dispose(); $ms.Dispose()

Write-Host ("Fertig: " + $out + " (" + $pngs.Count + " Groessen: " + ($sizes -join ', ') + ")") -ForegroundColor Green
