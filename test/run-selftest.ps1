# Selbsttest: erzeugt selftest.html aus index.html + Test-Skript und führt ihn headless in Edge aus.
$root = Split-Path -Parent $PSScriptRoot
$html = Get-Content -Raw -Encoding UTF8 "$root\index.html"
$html = $html -replace '</body>', '<script src="test/selftest-inject.js"></script></body>'
[IO.File]::WriteAllText("$root\selftest.html", $html, (New-Object System.Text.UTF8Encoding $false))

$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }
$domFile = Join-Path $env:TEMP 'besterpdf_selftest_dom.html'
$url = 'file:///' + ($root -replace '\\', '/') + '/selftest.html'

& $edge --headless=new --disable-gpu --no-first-run --virtual-time-budget=25000 --dump-dom $url 2>$null |
  Out-File -Encoding utf8 $domFile

Write-Host "--- Testprotokoll ---"
Select-String -Path $domFile -Pattern 'TEST\|' | ForEach-Object { $_.Line.Trim() }
Remove-Item "$root\selftest.html" -ErrorAction SilentlyContinue
