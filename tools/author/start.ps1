$ErrorActionPreference='Stop'
$node=(Get-Command node.exe -ErrorAction SilentlyContinue).Source
function Test-QueueRuntime($exe) {
  if (!$exe) {return $false}
  & $exe --no-warnings -e "try{require('node:sqlite').DatabaseSync}catch{process.exit(1)}"
  return ($LASTEXITCODE -eq 0)
}
if (!(Test-QueueRuntime $node)) {
  $node=Get-AppxPackage 'OpenAI.CodexPrimaryRuntime.*' | Sort-Object Version -Descending |
    ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' } |
    Where-Object { (Test-Path -LiteralPath $_ -PathType Leaf) -and (Test-QueueRuntime $_) } | Select-Object -First 1
}
if (!$node) {throw 'Node.js with node:sqlite is required (22.13+ or 24 LTS).'}
$env:Path=(Split-Path -Parent $node)+';'+$env:Path
$entry=Join-Path $PSScriptRoot 'main.cjs'
$port=47833
function Test-AuthorServer {
  try {
    $response=Invoke-WebRequest "http://127.0.0.1:$port/author.js" -UseBasicParsing -TimeoutSec 2 -MaximumRedirection 0
    $content=$response.Content
    if ($content -is [byte[]]) {$content=[Text.Encoding]::UTF8.GetString($content)}
    return $response.StatusCode -eq 200 -and $content.Contains('mountAuthor')
  } catch {return $false}
}
if (!(Test-AuthorServer)) {
  $process=Start-Process -FilePath $node -ArgumentList @('"'+$entry+'" --serve') -WindowStyle Hidden -PassThru
  Start-Sleep -Milliseconds 800
  if ($process.HasExited -or !(Test-AuthorServer)) {throw 'AntiCensor helper could not start on 127.0.0.1:47833'}
}
if (!$env:AC_AUTHOR_NO_PIN) {& $node $entry --pin;exit $LASTEXITCODE}
