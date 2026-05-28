param(
  [int]$Count = 1,
  [string]$Key = $env:AGENTANK_KEY
)

$ErrorActionPreference = "Stop"

if (-not $Key) {
  Write-Error "AGENTANK_KEY or -Key is required"
  exit 1
}

$tankRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$dataDir = Join-Path $tankRoot "data"
$runner = Join-Path $tankRoot "tools\run-random-challenges-until.mjs"
$startedAt = [DateTime]::UtcNow.ToString("o")
$safeStamp = $startedAt -replace "[:.]", "-"
$jsonlName = "random-single-batch-$safeStamp.jsonl"
$jsonlPath = Join-Path $dataDir $jsonlName
$summaryPath = Join-Path $dataDir "random-single-batch-latest.json"
$latestPath = Join-Path $dataDir "random-challenges-latest.json"

$results = New-Object System.Collections.Generic.List[object]
$failures = New-Object System.Collections.Generic.List[object]
$seen = @{}

Set-Content -LiteralPath $jsonlPath -Value "" -NoNewline

function Write-BatchSummary {
  param([bool]$Done)

  $wins = @($results | Where-Object { $_.won }).Count
  $losses = @($results | Where-Object { $_.lost }).Count
  $draws = @($results | Where-Object { $_.draw }).Count
  $rankDelta = 0
  foreach ($result in $results) {
    if ($result.rankChange -and $null -ne $result.rankChange.delta) {
      $rankDelta += [int]$result.rankChange.delta
    }
  }

  $latestRankChange = $null
  for ($i = $results.Count - 1; $i -ge 0; $i--) {
    if ($results[$i].rankChange) {
      $latestRankChange = $results[$i].rankChange
      break
    }
  }

  [pscustomobject]@{
    tankId = 2501
    tankName = "Oopstom Second"
    startedAt = $startedAt
    updatedAt = [DateTime]::UtcNow.ToString("o")
    done = $Done
    targetCount = $Count
    completed = $results.Count
    failures = $failures.Count
    wins = $wins
    losses = $losses
    draws = $draws
    winRate = if ($results.Count) { $wins / $results.Count } else { 0 }
    rankDelta = $rankDelta
    latestRankChange = $latestRankChange
    jsonlPath = "second/data/$jsonlName"
    failureSamples = @($failures | Select-Object -Last 5)
    lastMatches = @($results | Select-Object -Last 10)
  } | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $summaryPath
}

Write-BatchSummary -Done $false

$attempts = 0
while ($results.Count -lt $Count) {
  $attempts++
  try {
    $childOutput = & node $runner $Key 1 2>&1
    $exitCode = $LASTEXITCODE

    if ($exitCode -ne 0) {
      $failures.Add([pscustomobject]@{
        at = [DateTime]::UtcNow.ToString("o")
        attempt = $attempts
        status = $exitCode
        message = ($childOutput -join "`n").Substring(0, [Math]::Min(500, ($childOutput -join "`n").Length))
      })
      Write-BatchSummary -Done $false
      Start-Sleep -Seconds 5
      continue
    }

    if (-not (Test-Path -LiteralPath $latestPath)) {
      throw "random-challenges-latest.json was not written"
    }

    $single = Get-Content -LiteralPath $latestPath -Raw | ConvertFrom-Json
    $matches = @($single.lastMatches)
    if ($single.completed -lt 1 -or $matches.Count -lt 1) {
      throw "single-match runner did not complete a match"
    }

    $match = $matches[-1]
    if ($match.matchUrlId -and $seen[$match.matchUrlId]) {
      throw "duplicate matchUrlId $($match.matchUrlId)"
    }

    if ($match.matchUrlId) {
      $seen[$match.matchUrlId] = $true
    }

    $match | Add-Member -NotePropertyName batchSequence -NotePropertyValue ($results.Count + 1) -Force
    $results.Add($match)
    Add-Content -LiteralPath $jsonlPath -Value ($match | ConvertTo-Json -Depth 20 -Compress)
    Write-BatchSummary -Done $false

    Write-Output ([pscustomobject]@{
      type = "batch_match"
      completed = $results.Count
      targetCount = $Count
      won = [bool]$match.won
      lost = [bool]$match.lost
      resultReason = $match.resultReason
      opponentTankId = $match.opponentTankId
      opponentTankName = $match.opponentTankName
      rankDelta = if ($match.rankChange) { $match.rankChange.delta } else { $null }
      afterRankScore = if ($match.rankChange) { $match.rankChange.afterRankScore } else { $null }
      matchUrlId = $match.matchUrlId
    } | ConvertTo-Json -Compress)

    Start-Sleep -Seconds 2
  } catch {
    $failures.Add([pscustomobject]@{
      at = [DateTime]::UtcNow.ToString("o")
      attempt = $attempts
      status = 0
      message = $_.Exception.Message
    })
    Write-BatchSummary -Done $false
    Start-Sleep -Seconds 5
  }
}

Write-BatchSummary -Done $true
