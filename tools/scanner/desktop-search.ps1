$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
function Test-DesktopSearchNode($exe) {
    if (!$exe) {return $false}
    & $exe --no-warnings -e "try{if(!require('node:sqlite').backup)process.exit(1)}catch{process.exit(1)}"
    return ($LASTEXITCODE -eq 0)
}
if (!(Test-DesktopSearchNode $node)) {
    $node = Get-AppxPackage 'OpenAI.CodexPrimaryRuntime.*' | Sort-Object Version -Descending |
        ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' } |
        Where-Object { (Test-Path -LiteralPath $_ -PathType Leaf) -and (Test-DesktopSearchNode $_) } | Select-Object -First 1
}
if (!$node) {throw 'Use Node.js 24 with node:sqlite backup support.'}
$entry = Join-Path $PSScriptRoot 'desktop-search.cjs'
Write-Host 'Spotify Desktop search for missing Review candidates'
Write-Host '1. Track + artist   2. Title only   3. Restore after interruption'
Write-Host 'Spotify restarts twice. Press Esc inside Spotify to stop. Allow the scanner to finish restoring the extension.'
$mode = Read-Host 'Choose 1, 2 or 3 (Enter to cancel)'
if ($mode -eq '3') {& $node $entry --restore; exit $LASTEXITCODE}
if ($mode -notin '1','2') {exit 0}
$options = @()
if ($mode -eq '2') {$options += '--title'}
& $node $entry @options
if ($LASTEXITCODE) {exit $LASTEXITCODE}
& $node $entry @options --preview
if ($LASTEXITCODE) {exit $LASTEXITCODE}
if ((Read-Host 'Import candidates into local Review for listening? No rules will be written. [y/N]') -eq 'y') {
    & $node $entry @options --import
    exit $LASTEXITCODE
}
