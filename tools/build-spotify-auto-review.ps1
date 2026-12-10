param(
  [string]$Root = (Split-Path $PSScriptRoot -Parent),
  [int]$Limit = 10
)

$ErrorActionPreference = 'Stop'
$mergedPath = Join-Path $Root 'data\merged.json'
$matchesPath = Join-Path $Root 'data\spotify-matches.json'
$autoPath = Join-Path $Root 'data\spotify-auto-matches.json'
$queuePath = Join-Path $Root 'data\spotify-manual-review-queue.json'

function Normalize([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return '' }
  $form = $Value.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  $form = [regex]::Replace($form, '\p{Mn}', '')
  $form = $form -replace '&amp;|&', ' '
  return ([regex]::Replace($form, '[^\p{L}\p{Nd}]+', ' ') -replace '\s+', ' ').Trim()
}

function MaskPattern([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return '' }
  $form = $Value.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  $form = [regex]::Replace($form, '\p{Mn}', '')
  $form = $form -replace '&amp;|&', ' '
  $parts = [regex]::Split($form, '([*#]+)')
  $result = ''
  foreach ($part in $parts) {
    if ($part -match '^[*#]+$') { $result += '.*'; continue }
    $result += [regex]::Escape((Normalize $part)) -replace '\ ', '\s+'
  }
  return '^\s*' + $result + '\s*$'
}

function ArtistMatch($SourceArtists, $SpotifyArtists) {
  $source = @($SourceArtists | ForEach-Object { Normalize ([string]$_) } | Where-Object { $_ })
  $spotify = @($SpotifyArtists | ForEach-Object { Normalize ([string]$_.name) } | Where-Object { $_ })
  foreach ($a in $source) {
    foreach ($b in $spotify) {
      if ($a -eq $b -or $a.Contains($b) -or $b.Contains($a)) { return $true }
    }
  }
  return $false
}

$embedId = '7bwyLRx78jNTYiGZwU5YK2'
$embed = Invoke-WebRequest -UseBasicParsing "https://open.spotify.com/embed/track/$embedId" -TimeoutSec 30
$tokenMatch = [regex]::Match($embed.Content, '"accessToken":"([^"]+)"')
if (-not $tokenMatch.Success) { throw 'Could not obtain Spotify access token' }
$headers = @{ Authorization = "Bearer $($tokenMatch.Groups[1].Value)" }

$tracks = @(ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($mergedPath, [Text.Encoding]::UTF8)) | ForEach-Object { $_ })
$known = @(ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($matchesPath, [Text.Encoding]::UTF8)) | ForEach-Object { $_ })
$knownIds = @{}
foreach ($entry in $known) { $knownIds[[string]$entry.yandex_id] = $true }
$todo = @($tracks | Where-Object { -not $knownIds.ContainsKey([string]$_.id) })

$auto = @()
$queue = @()
$number = 0
$utf8 = New-Object Text.UTF8Encoding($false)

function SaveResults {
  param($AutoItems, $QueueItems)
  [IO.File]::WriteAllText($autoPath, (ConvertTo-Json -InputObject @($AutoItems) -Depth 8), $utf8)
  [IO.File]::WriteAllText($queuePath, (ConvertTo-Json -InputObject @($QueueItems) -Depth 8), $utf8)
}

foreach ($track in $todo) {
  $number++
  $title = [string]$track.t
  $artists = @($track.a)
  $query = (($title -replace '[*#]+', ' ') + ' ' + ($artists -join ' ')).Trim()
  $encoded = [uri]::EscapeDataString($query)
  $response = $null
  for ($attempt = 0; $attempt -lt 3 -and $null -eq $response; $attempt++) {
    try {
      $response = Invoke-RestMethod "https://api.spotify.com/v1/search?q=$encoded&type=track&limit=$Limit&market=US" -Headers $headers -TimeoutSec 30
    } catch {
      if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 429) { Start-Sleep -Seconds 5; continue }
      if ($attempt -eq 2) { break }
      Start-Sleep -Seconds 2
    }
  }
  $candidates = @()
  if ($response -and $response.tracks -and $response.tracks.items) {
    foreach ($item in @($response.tracks.items)) {
      $candidateTitle = Normalize ([string]$item.name)
      $exactTitle = $candidateTitle -eq (Normalize $title)
      $maskedTitle = $false
      if ($title -match '[*#]') { $maskedTitle = $candidateTitle -match (MaskPattern $title) }
      $artistOk = ArtistMatch $artists @($item.artists)
      $score = if (($exactTitle -or $maskedTitle) -and $artistOk) { 1.0 } elseif (($exactTitle -or $maskedTitle)) { 0.65 } else { 0.25 }
      $candidates += [ordered]@{
        spotify_id = [string]$item.id
        spotify_url = "https://open.spotify.com/track/$($item.id)"
        title = [string]$item.name
        artists = @($item.artists | ForEach-Object { [string]$_.name })
        album = [string]$item.album.name
        duration_ms = [int]$item.duration_ms
        explicit = [bool]$item.explicit
        title_match = if ($exactTitle) { 'exact' } elseif ($maskedTitle) { 'masked' } else { 'different' }
        artist_match = $artistOk
        score = $score
      }
    }
  }
  $ordered = @($candidates | Sort-Object @{Expression='score';Descending=$true}, @{Expression='artist_match';Descending=$true})
  $best = if ($ordered.Count) { $ordered[0] } else { $null }
  $high = $best -and $best.score -eq 1.0 -and $best.artist_match -and @($ordered | Where-Object {$_.score -eq 1.0 -and $_.artist_match}).Count -eq 1
  $record = [ordered]@{
    source_id = [string]$track.id
    title = $title
    artists = $artists
    replacement_url = [string]$track.url
    confidence = if ($high) { 'high' } elseif ($best) { 'review' } else { 'none' }
    auto_candidate = if ($high) { [string]$best.spotify_id } else { $null }
    candidates = $ordered
    match_method = if ($best -and $best.title_match -eq 'masked') { 'title_artist_masked_star_hash' } elseif ($best -and $best.title_match -eq 'exact') { 'title_artist_exact' } else { 'search' }
  }
  if ($high) { $auto += $record } else { $queue += $record }
  if (($number % 25) -eq 0) {
    SaveResults $auto $queue
    Write-Host "[$number/$($todo.Count)] high=$($auto.Count) review=$($queue.Count)"
  }
}

SaveResults $auto $queue
"done=$($todo.Count) high_confidence=$($auto.Count) manual_review=$($queue.Count) no_candidates=$(@($queue | Where-Object {$_.confidence -eq 'none'}).Count)"
"auto=$autoPath"
"queue=$queuePath"
