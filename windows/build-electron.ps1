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

Write-Host ""
Write-Host "Fertig: $dist\BESTER-PDF-Editor.exe" -ForegroundColor Green
Write-Host "Dateizuordnung aktualisieren: windows\install-standardapp.ps1 erneut ausfuehren."
