# Veroeffentlicht eine neue DeltaPDF-Version:
#   1. bumpt die Version in package.json
#   2. baut das Setup.exe (make-installer.ps1)
#   3. committet/pusht den Versionbump auf main
#   4. schreibt update.json auf den release-Branch und pusht (loest den In-App-Hinweis aus)
#   5. Setup.exe zum GitHub-Release hochladen (automatisch mit PAT, sonst Anleitung)
#
# Aufruf:  powershell -ExecutionPolicy Bypass -File windows\release.ps1 -Version 1.0.1 -Notes "Was neu ist"
# Optional fuer Auto-Upload:  $env:GITHUB_TOKEN = "<fine-grained PAT mit Contents: write>"
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Notes = "",
  [string]$Token = $env:GITHUB_TOKEN
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$pkgPath = Join-Path $root "package.json"

# owner/repo aus package.json ableiten
$pkg = Get-Content -Raw $pkgPath | ConvertFrom-Json
if ($pkg.repository -notmatch 'github\.com[/:]+([^/]+)/([^/.]+)') { throw "repository in package.json nicht erkennbar." }
$owner = $Matches[1]; $repo = $Matches[2]
$assetName = "DeltaPDF-Setup.exe"
$downloadUrl = "https://github.com/$owner/$repo/releases/latest/download/$assetName"

Write-Host "Release $Version fuer $owner/$repo" -ForegroundColor Cyan

# 1. Version in package.json setzen (Formatierung erhalten: gezielt die version-Zeile ersetzen)
$raw = Get-Content -Raw $pkgPath
$raw = [regex]::Replace($raw, '("version"\s*:\s*")[^"]*(")', "`${1}$Version`${2}", 1)
[IO.File]::WriteAllText($pkgPath, $raw, (New-Object System.Text.UTF8Encoding $false))
Write-Host "package.json -> $Version"

# 2. Setup bauen (build-electron.ps1 backt die neue Version in build-info.json)
& (Join-Path $PSScriptRoot "make-installer.ps1")
$setup = Join-Path $root "dist\DeltaPDF-Setup-$Version.exe"
if (-not (Test-Path $setup)) { throw "Setup nicht gefunden: $setup" }

# 3. Versionbump auf main committen + pushen
& git -C $root add package.json
& git -C $root commit -m "Release v$Version"
& git -C $root push origin main
if ($LASTEXITCODE -ne 0) { throw "git push main fehlgeschlagen." }

# 4. update.json auf den release-Branch schreiben (via temporaerem Worktree)
& git -C $root fetch origin release
$wt = Join-Path $env:TEMP ("deltapdf_release_" + [guid]::NewGuid().ToString('N'))
& git -C $root worktree add --checkout $wt release
try {
  & git -C $wt pull --ff-only origin release 2>$null
  $manifest = [ordered]@{ version = $Version; notes = $Notes; download = $downloadUrl } | ConvertTo-Json
  [IO.File]::WriteAllText((Join-Path $wt "update.json"), $manifest, (New-Object System.Text.UTF8Encoding $false))
  & git -C $wt add update.json
  & git -C $wt commit -m "release: v$Version"
  & git -C $wt push origin release
  if ($LASTEXITCODE -ne 0) { throw "git push release fehlgeschlagen." }
} finally {
  & git -C $root worktree remove $wt --force
}
Write-Host "update.json auf release gepusht." -ForegroundColor Green

# 5. GitHub-Release + Asset
if ($Token) {
  Write-Host "Erstelle GitHub-Release v$Version und lade Setup hoch ..."
  $hdr = @{ Authorization = "Bearer $Token"; "User-Agent" = "DeltaPDF-Release"; Accept = "application/vnd.github+json" }
  $body = @{ tag_name = "v$Version"; name = "DeltaPDF $Version"; body = $Notes; draft = $false; prerelease = $false } | ConvertTo-Json
  $rel = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$owner/$repo/releases" -Headers $hdr -Body $body -ContentType "application/json"
  $uploadUrl = ($rel.upload_url -replace '\{.*\}', '') + "?name=$assetName"
  $bytes = [IO.File]::ReadAllBytes($setup)
  Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $hdr -Body $bytes -ContentType "application/octet-stream" | Out-Null
  Write-Host "Release v$Version veroeffentlicht, Asset hochgeladen." -ForegroundColor Green
} else {
  Write-Host ""
  Write-Host "Letzter Schritt (manuell, da kein GITHUB_TOKEN gesetzt):" -ForegroundColor Yellow
  Write-Host "  1. https://github.com/$owner/$repo/releases/new"
  Write-Host "  2. Tag: v$Version  (Target: main)"
  Write-Host "  3. Datei hochladen und dabei in '$assetName' umbenennen:"
  Write-Host "     $setup"
  Write-Host "  4. Publish release."
  Write-Host ""
  Write-Host "Wichtig: Der Asset-Name muss '$assetName' sein, damit der In-App-Download passt."
}
