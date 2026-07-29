# Baut die Electron-Desktop-App nach dist\BESTER-PDF-Editor\ zusammen.
# Kein Node/npm nötig: nutzt die Electron-Runtime aus tools\ (Zip) und legt
# die App-Dateien in resources\app ab. Nach Code-Änderungen einfach erneut
# ausführen.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$version = "33.2.0"
$zip = Join-Path $root "tools\electron-v$version-win32-x64.zip"
$dist = Join-Path $root "dist\BESTER-PDF-Editor"

if (-not (Test-Path $zip)) {
  Write-Host "Lade Electron v$version herunter ..."
  New-Item -ItemType Directory -Force (Join-Path $root "tools") | Out-Null
  $ProgressPreference = "SilentlyContinue"
  Invoke-WebRequest -Uri "https://github.com/electron/electron/releases/download/v$version/electron-v$version-win32-x64.zip" -OutFile $zip
}

# Laufende Instanzen blockieren das Überschreiben der Exe
$running = Get-Process "BESTER-PDF-Editor" -ErrorAction SilentlyContinue
if ($running) {
  Write-Host "Beende laufende Editor-Instanz(en) ..."
  $running | Stop-Process -Force
  Start-Sleep -Seconds 1
}

Write-Host "Entpacke Runtime ..."
if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
New-Item -ItemType Directory -Force $dist | Out-Null
Expand-Archive -Path $zip -DestinationPath $dist -Force

# Demo-App der Runtime entfernen, eigene App einsetzen
Remove-Item -Force "$dist\resources\default_app.asar" -ErrorAction SilentlyContinue
$app = "$dist\resources\app"
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item (Join-Path $root "index.html") $app
Copy-Item (Join-Path $root "package.json") $app
foreach ($d in "css", "js", "libs", "electron") {
  Copy-Item -Recurse (Join-Path $root $d) (Join-Path $app $d)
}

Rename-Item "$dist\electron.exe" "BESTER-PDF-Editor.exe"

# Exe-Metadaten setzen (Name in "Öffnen mit", Explorer-Eigenschaften, Icon)
$rcedit = Join-Path $root "tools\rcedit-x64.exe"
if (-not (Test-Path $rcedit)) {
  Write-Host "Lade rcedit herunter ..."
  $ProgressPreference = "SilentlyContinue"
  Invoke-WebRequest -Uri "https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe" -OutFile $rcedit
}
$exe = "$dist\BESTER-PDF-Editor.exe"
& $rcedit $exe `
  --set-version-string "FileDescription" "BESTER PDF Editor" `
  --set-version-string "ProductName" "BESTER PDF Editor" `
  --set-version-string "CompanyName" "Hannes Schnell" `
  --set-version-string "LegalCopyright" "(c) Hannes Schnell" `
  --set-version-string "OriginalFilename" "BESTER-PDF-Editor.exe" `
  --set-file-version "1.0.0" `
  --set-product-version "1.0.0" `
  --set-icon (Join-Path $root "electron\icon.ico")
if ($LASTEXITCODE -ne 0) { throw "rcedit fehlgeschlagen" }

# Windows cached den Anzeigenamen ("Oeffnen mit", Standard-Apps) im MuiCache.
# Ohne Bereinigung bleibt der alte Electron-Name haengen, obwohl die EXE-
# Metadaten korrekt sind. Stale Eintraege fuer genau diese EXE entfernen,
# damit Windows den Namen frisch aus den Ressourcen liest.
$mui = "HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache"
if (Test-Path $mui) {
  foreach ($suffix in ".FriendlyAppName", ".ApplicationCompany") {
    try { Remove-ItemProperty -Path $mui -Name "$exe$suffix" -ErrorAction Stop } catch {}
  }
  Write-Host "MuiCache-Anzeigename zurueckgesetzt."
}

Write-Host ""
Write-Host "Fertig: $dist\BESTER-PDF-Editor.exe" -ForegroundColor Green
Write-Host "Dateizuordnung aktualisieren: windows\install-standardapp.ps1 erneut ausfuehren."
