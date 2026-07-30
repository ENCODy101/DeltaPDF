# Baut das DeltaPDF-Setup.exe:
#   1. ruft build-electron.ps1 (erzeugt dist\DeltaPDF inkl. build-info.json)
#   2. kompiliert windows\installer.iss mit dem Inno-Setup-Compiler (ISCC.exe)
# ISCC wird gesucht; fehlt er, wird Inno Setup nach tools\innosetup geladen.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$iss = Join-Path $PSScriptRoot "installer.iss"

# Version aus package.json
$pkg = Get-Content -Raw (Join-Path $root "package.json") | ConvertFrom-Json
$version = $pkg.version

function Find-ISCC {
  $cand = @(
    (Join-Path $root "tools\innosetup\ISCC.exe"),
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
  )
  foreach ($c in $cand) { if ($c -and (Test-Path $c)) { return $c } }
  $cmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

$iscc = Find-ISCC
if (-not $iscc) {
  Write-Host "Inno-Setup-Compiler nicht gefunden - lade und installiere nach tools\innosetup ..."
  $dir = Join-Path $root "tools\innosetup"
  $setup = Join-Path $root "tools\innosetup-latest.exe"
  if (-not (Test-Path $setup)) {
    $ProgressPreference = "SilentlyContinue"
    # Aktuelle Version dynamisch von der Download-Seite holen (feste URLs veralten / 404).
    $url = "https://github.com/jrsoftware/issrc/releases/download/is-6_7_3/innosetup-6.7.3.exe"
    try {
      $page = Invoke-WebRequest -Uri "https://jrsoftware.org/isdl.php" -UseBasicParsing
      $m = [regex]::Match($page.Content, 'https://[^"'']*innosetup-[0-9.]+\.exe')
      if ($m.Success) { $url = $m.Value }
    } catch { }
    Write-Host "Lade Inno Setup: $url"
    Invoke-WebRequest -Uri $url -OutFile $setup
  }
  # Stiller Install in ein eigenes Verzeichnis; /CURRENTUSER = ohne Admin/UAC.
  $p = Start-Process -FilePath $setup -ArgumentList @(
    "/VERYSILENT", "/CURRENTUSER", "/SUPPRESSMSGBOXES", "/NORESTART", "/NOICONS", "/DIR=$dir"
  ) -Wait -PassThru
  $iscc = Find-ISCC
  if (-not $iscc) {
    throw "Inno Setup konnte nicht automatisch installiert werden (Exitcode $($p.ExitCode)). " +
          "Bitte Inno Setup 6 von https://jrsoftware.org/isdl.php manuell installieren und erneut ausfuehren."
  }
}
Write-Host "ISCC: $iscc"

# 1. App bauen (erzeugt dist\DeltaPDF + build-info.json mit aktueller Version)
& (Join-Path $PSScriptRoot "build-electron.ps1")

# 2. Setup kompilieren
& $iscc "/DMyAppVersion=$version" $iss
if ($LASTEXITCODE -ne 0) { throw "ISCC-Kompilierung fehlgeschlagen (Exit $LASTEXITCODE)." }

$out = Join-Path $root "dist\DeltaPDF-Setup-$version.exe"
Write-Host ""
Write-Host "Fertig: $out" -ForegroundColor Green
