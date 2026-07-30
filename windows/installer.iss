; DeltaPDF — Inno-Setup-Skript
; Baut ein Setup.exe aus dem fertigen dist\DeltaPDF\-Ordner (siehe build-electron.ps1).
; Per-User-Installation (kein Admin), Startmenue-/Desktop-Verknuepfung,
; PDF-Zuordnung (HKCU), Uninstaller. Kompiliert von make-installer.ps1.
;
; Die Version wird per Kommandozeile injiziert:  ISCC /DMyAppVersion=1.0.1 installer.iss

#define MyAppName "DeltaPDF"
#define MyAppExe "DeltaPDF.exe"
#define MyAppPublisher "ENCODy101"
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif

[Setup]
; Eindeutige AppId (stabil lassen, damit Updates dieselbe Installation ersetzen)
AppId={{9E7A4C31-2F8B-4D6E-A1C5-7B3E9F0A2D14}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\DeltaPDF
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=DeltaPDF-Setup-{#MyAppVersion}
SetupIconFile=..\electron\icon.ico
UninstallDisplayIcon={app}\{#MyAppExe}
UninstallDisplayName={#MyAppName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
ChangesAssociations=yes

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"

[Tasks]
Name: "desktopicon"; Description: "Desktop-Verknuepfung erstellen"; Flags: unchecked
Name: "pdfassoc"; Description: "DeltaPDF als App fuer PDF-Dateien registrieren"; Flags: checkedonce

[Files]
Source: "..\dist\DeltaPDF\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: desktopicon

[Registry]
; PDF-Zuordnung pro Benutzer (repliziert windows\install-standardapp.ps1). Nur mit Task "pdfassoc".
Root: HKCU; Subkey: "Software\Classes\DeltaPDF.Editor"; ValueType: string; ValueData: "DeltaPDF"; Flags: uninsdeletekey; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\Classes\DeltaPDF.Editor\DefaultIcon"; ValueType: string; ValueData: "{app}\{#MyAppExe},0"; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\Classes\DeltaPDF.Editor\shell\open\command"; ValueType: string; ValueData: """{app}\{#MyAppExe}"" ""%1"""; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\Classes\.pdf\OpenWithProgIds"; ValueType: string; ValueName: "DeltaPDF.Editor"; ValueData: ""; Flags: uninsdeletevalue; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\DeltaPDF\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "DeltaPDF"; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\DeltaPDF\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Lokaler PDF-Editor mit Anmerkungen, Signatur und Claude-Assistent"; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\DeltaPDF\Capabilities\FileAssociations"; ValueType: string; ValueName: ".pdf"; ValueData: "DeltaPDF.Editor"; Tasks: pdfassoc
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "DeltaPDF"; ValueData: "Software\DeltaPDF\Capabilities"; Flags: uninsdeletevalue; Tasks: pdfassoc

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "DeltaPDF starten"; Flags: nowait postinstall skipifsilent
