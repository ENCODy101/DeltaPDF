# Entfernt die Windows-Registrierung des BESTER PDF Editors wieder (pro Benutzer).
$ErrorActionPreference = "SilentlyContinue"
Remove-Item -Recurse -Force "HKCU:\Software\Classes\BESTERPDF.Editor"
Remove-ItemProperty -Path "HKCU:\Software\Classes\.pdf\OpenWithProgIds" -Name "BESTERPDF.Editor"
Remove-Item -Recurse -Force "HKCU:\Software\BESTERPDFEditor"
Remove-ItemProperty -Path "HKCU:\Software\RegisteredApplications" -Name "BESTER PDF Editor"
Add-Type -Namespace Win32 -Name Shell -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
'@
[Win32.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Host "Registrierung entfernt."
