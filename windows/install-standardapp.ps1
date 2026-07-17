# Registriert den BESTER PDF Editor in Windows als PDF-Anwendung (pro Benutzer,
# kein Admin nötig). Danach erscheint er unter "Öffnen mit" und in den
# Windows-Einstellungen bei den Standard-Apps.
#
# Hinweis: Windows 10/11 erlaubt Programmen NICHT, sich selbst als Standard zu
# setzen — der letzte Schritt ist ein Klick des Benutzers:
#   Rechtsklick auf eine PDF → "Öffnen mit" → "Immer" → BESTER PDF Editor
param([switch]$OpenSettings)

$ErrorActionPreference = "Stop"
$dir = $PSScriptRoot
$root = Split-Path -Parent $dir

$progId = "BESTERPDF.Editor"
$cls = "HKCU:\Software\Classes"

# Bevorzugt: echte Desktop-App (Electron, siehe build-electron.ps1);
# Fallback: Browser-Variante über unsichtbaren Launcher.
$exe = Join-Path $root "dist\BESTER-PDF-Editor\BESTER-PDF-Editor.exe"
if (Test-Path $exe) {
  $cmd = "`"$exe`" `"%1`""
  $icon = "$exe,0"
  Write-Host "Registriere Desktop-App: $exe"
} else {
  $vbs = Join-Path $dir "launch-hidden.vbs"
  if (-not (Test-Path $vbs)) { throw "Weder dist-Exe noch launch-hidden.vbs gefunden." }
  $cmd = "wscript.exe `"$vbs`" `"%1`""
  $icon = "$env:SystemRoot\System32\imageres.dll,-102"
  Write-Host "Registriere Browser-Launcher (dist-Exe nicht gefunden)."
}

# ProgID mit Open-Befehl und Icon
New-Item -Force -Path "$cls\$progId\shell\open\command" | Out-Null
Set-Item -Path "$cls\$progId" -Value "BESTER PDF Editor"
New-Item -Force -Path "$cls\$progId\DefaultIcon" | Out-Null
Set-Item -Path "$cls\$progId\DefaultIcon" -Value $icon
Set-Item -Path "$cls\$progId\shell\open\command" -Value $cmd

# In der "Öffnen mit"-Liste für .pdf auftauchen
New-Item -Force -Path "$cls\.pdf\OpenWithProgIds" | Out-Null
New-ItemProperty -Force -Path "$cls\.pdf\OpenWithProgIds" -Name $progId -Value "" -PropertyType String | Out-Null

# Als Anwendung registrieren -> erscheint in Einstellungen > Standard-Apps
$capPath = "HKCU:\Software\BESTERPDFEditor\Capabilities"
New-Item -Force -Path "$capPath\FileAssociations" | Out-Null
Set-ItemProperty -Path $capPath -Name "ApplicationName" -Value "BESTER PDF Editor"
Set-ItemProperty -Path $capPath -Name "ApplicationDescription" -Value "Lokaler PDF-Editor: Anzeigen, Anmerkungen, Seiten verwalten, E-Plan-Querverweise"
Set-ItemProperty -Path "$capPath\FileAssociations" -Name ".pdf" -Value $progId
if (-not (Test-Path "HKCU:\Software\RegisteredApplications")) { New-Item -Force -Path "HKCU:\Software\RegisteredApplications" | Out-Null }
New-ItemProperty -Force -Path "HKCU:\Software\RegisteredApplications" -Name "BESTER PDF Editor" -Value "Software\BESTERPDFEditor\Capabilities" -PropertyType String | Out-Null

# Explorer über geänderte Zuordnungen informieren
Add-Type -Namespace Win32 -Name Shell -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
'@
[Win32.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host ""
Write-Host "Registrierung abgeschlossen." -ForegroundColor Green
Write-Host ""
Write-Host "Letzter Schritt (macht Windows absichtlich nur per Benutzerklick):"
Write-Host "  Rechtsklick auf eine PDF-Datei -> 'Oeffnen mit' -> 'Andere App auswaehlen'"
Write-Host "  -> 'BESTER PDF Editor' waehlen -> 'Immer' anklicken."
Write-Host ""
Write-Host "Alternativ: Einstellungen -> Apps -> Standard-Apps -> BESTER PDF Editor -> .pdf zuweisen."
if ($OpenSettings) { Start-Process "ms-settings:defaultapps" }
