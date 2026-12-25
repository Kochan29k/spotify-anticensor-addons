# Fetch both public manifests and title/artist tables. No audio.
$ErrorActionPreference = 'Stop'
$inputs = @()
foreach ($base in @(
    'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/',
    'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/'
)) {
    foreach ($name in 'list_v2.json', 'README.md') {
        $response = Invoke-WebRequest -UseBasicParsing -Uri ($base + $name) -TimeoutSec 30
        $body = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray())
        if ($name -eq 'list_v2.json') {
            if (-not ($body | ConvertFrom-Json).sources) { throw "Missing sources at $base" }
        } elseif ($body -notmatch '/track/\d+') { throw "Missing track metadata at $base" }
        $inputs += $body
    }
}
$dir = Join-Path $PSScriptRoot 'results'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$out = Join-Path $dir 'sources.json'
if (Test-Path -LiteralPath $out) {
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
    Copy-Item -LiteralPath $out -Destination (Join-Path $dir "sources-$stamp.json")
}
[IO.File]::WriteAllText($out, (ConvertTo-Json -InputObject $inputs -Compress), [Text.UTF8Encoding]::new($false))
Write-Output $out
