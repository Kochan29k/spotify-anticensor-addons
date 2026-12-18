param(
  [Parameter(Mandatory = $true)]
  [string]$RunId,
  [int]$CheckpointEvery = 25
)

$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$envPath = Join-Path $root '.env'
$runDir = Join-Path (Join-Path $PSScriptRoot 'results') $RunId
$resultsPath = Join-Path $runDir 'results.json'
$reviewPath = Join-Path $runDir 'review.jsonl'
$summaryPath = Join-Path $runDir 'summary.json'

if (-not (Test-Path -LiteralPath $envPath)) { throw "Required file not found: $envPath" }
if (-not (Test-Path -LiteralPath $resultsPath)) { throw "Run results not found: $resultsPath" }
if ($CheckpointEvery -lt 1) { throw 'CheckpointEvery must be greater than zero.' }

$envLines = Get-Content -LiteralPath $envPath -Encoding UTF8
$clientId = (($envLines | Where-Object { $_ -match '^SPOTIFY_CLIENT_ID=' } | Select-Object -First 1) -replace '^SPOTIFY_CLIENT_ID=', '').Trim()
$clientSecret = (($envLines | Where-Object { $_ -match '^SPOTIFY_CLIENT_SECRET=' } | Select-Object -First 1) -replace '^SPOTIFY_CLIENT_SECRET=', '').Trim()
if (-not $clientId -or -not $clientSecret) { throw 'Spotify credentials are missing from the root .env file.' }

$basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("${clientId}:${clientSecret}"))
$tokenResponse = Invoke-RestMethod -Method Post -Uri 'https://accounts.spotify.com/api/token' `
  -Headers @{ Authorization = "Basic $basic" } `
  -ContentType 'application/x-www-form-urlencoded' `
  -Body 'grant_type=client_credentials' -TimeoutSec 30
$headers = @{ Authorization = "Bearer $($tokenResponse.access_token)" }
if (-not $tokenResponse.access_token) { throw 'Spotify OAuth did not return an access token.' }

$results = @(ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($resultsPath, [Text.Encoding]::UTF8)) | ForEach-Object { $_ })
$utf8 = New-Object Text.UTF8Encoding($false)
$updated = 0
$quotaExceeded = $false

function Save-Checkpoint {
  $jsonl = @($results | ForEach-Object { ConvertTo-Json -InputObject $_ -Depth 10 -Compress })
  [IO.File]::WriteAllText($resultsPath, (ConvertTo-Json -InputObject $results -Depth 12), $utf8)
  [IO.File]::WriteAllLines($reviewPath, [string[]]$jsonl, $utf8)
  if (Test-Path -LiteralPath $summaryPath) {
    $summary = Get-Content -LiteralPath $summaryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $bestCandidates = @($results | Where-Object { @($_.candidates).Count -gt 0 } | ForEach-Object { $_.candidates[0] })
    $summary | Add-Member -NotePropertyName isrc_enriched -NotePropertyValue @($bestCandidates | Where-Object enrichment_status -eq 'complete').Count -Force
    $summary | Add-Member -NotePropertyName isrc_unavailable -NotePropertyValue @($bestCandidates | Where-Object enrichment_status -eq 'no_isrc').Count -Force
    $summary | Add-Member -NotePropertyName enrichment_errors -NotePropertyValue @($bestCandidates | Where-Object { $_.enrichment_status -and $_.enrichment_status -notin @('complete', 'no_isrc') }).Count -Force
    $summary | Add-Member -NotePropertyName enrichment_updated_at_utc -NotePropertyValue (Get-Date).ToUniversalTime().ToString('o') -Force
    [IO.File]::WriteAllText($summaryPath, (ConvertTo-Json -InputObject $summary -Depth 5), $utf8)
  }
}

for ($index = 0; $index -lt $results.Count; $index++) {
  $record = $results[$index]
  $candidates = @($record.candidates)
  if ($candidates.Count -eq 0) { continue }

  $best = $candidates[0]
  if ($best.isrc -or $best.enrichment_status -in @('complete', 'no_isrc')) { continue }
  if ([string]$best.spotify_id -notmatch '^[A-Za-z0-9]{22}$') {
    $best | Add-Member -NotePropertyName enrichment_status -NotePropertyValue 'invalid_spotify_id' -Force
    continue
  }

  $response = $null
  $statusCode = 0
  $reason = $null
  $retryAfter = 0
  for ($attempt = 0; $attempt -lt 5 -and $null -eq $response -and -not $reason; $attempt++) {
    try {
      $response = Invoke-RestMethod -Method Get -Uri "https://api.spotify.com/v1/tracks/$($best.spotify_id)" -Headers $headers -TimeoutSec 30
    } catch {
      $statusCode = 0
      try { $statusCode = [int]$_.Exception.Response.StatusCode } catch { }
      $errorBody = ''
      try {
        $stream = $_.Exception.Response.GetResponseStream()
        if ($stream) {
          $reader = New-Object IO.StreamReader($stream)
          $errorBody = $reader.ReadToEnd()
          $reader.Dispose()
        }
      } catch { }

      $errorObject = $null
      if ($errorBody) { try { $errorObject = $errorBody | ConvertFrom-Json } catch { } }
      if ($errorObject.error.reason -eq 'QUOTA_EXCEEDED') {
        $reason = 'quota_exceeded'
        try { $retryAfter = [int]$_.Exception.Response.Headers['Retry-After'] } catch { }
        break
      }

      if ($statusCode -eq 429) {
        try { $waitSeconds = [Math]::Max(1, [int]$_.Exception.Response.Headers['Retry-After']) } catch { $waitSeconds = 5 }
        Start-Sleep -Seconds $waitSeconds
      } elseif ($attempt -lt 4) {
        Start-Sleep -Seconds ([Math]::Min(2 * ($attempt + 1), 8))
      }
    }
  }

  if ($reason -eq 'quota_exceeded') {
    $best | Add-Member -NotePropertyName enrichment_status -NotePropertyValue 'quota_exceeded' -Force
    $best | Add-Member -NotePropertyName retry_after_seconds -NotePropertyValue $retryAfter -Force
    Save-Checkpoint
    $quotaExceeded = $true
    Write-Warning "Spotify quota exceeded. Checkpoint saved; rerun this script with -RunId '$RunId' after Retry-After ($retryAfter seconds)."
    break
  }

  if ($response) {
    $isrc = [string]$response.external_ids.isrc
    $best | Add-Member -NotePropertyName isrc -NotePropertyValue $isrc -Force
    $best | Add-Member -NotePropertyName available_markets -NotePropertyValue @($response.available_markets) -Force
    $best | Add-Member -NotePropertyName enrichment_status -NotePropertyValue $(if ($isrc) { 'complete' } else { 'no_isrc' }) -Force
  } else {
    $best | Add-Member -NotePropertyName enrichment_status -NotePropertyValue "http_$statusCode" -Force
  }

  $updated++
  if (($updated % $CheckpointEvery) -eq 0) { Save-Checkpoint }
  if (($updated % 10) -eq 0) { Write-Host "Enriched best candidates: $updated" }
}

Save-Checkpoint
$bestCandidates = @($results | Where-Object { @($_.candidates).Count -gt 0 } | ForEach-Object { $_.candidates[0] })
$completedCount = @($bestCandidates | Where-Object enrichment_status -eq 'complete').Count
$missingIsrcCount = @($bestCandidates | Where-Object enrichment_status -eq 'no_isrc').Count
$pendingCount = @($bestCandidates | Where-Object { $_.enrichment_status -notin @('complete', 'no_isrc') }).Count
"run_id=$RunId"
"best_candidates_with_isrc=$completedCount"
"best_candidates_without_isrc=$missingIsrcCount"
"pending_or_failed=$pendingCount"
if ($quotaExceeded) { 'stopped_for_quota=true' }
