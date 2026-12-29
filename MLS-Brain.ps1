# MLS Brain - runs on the manager PC. Uses a free local AI model (Ollama) to understand employee screenshots,
# saves every screenshot and daily report to Google Drive, and writes a daily summary for the MLS Attendance app.
# Windows PowerShell 5.1. Starts at sign-in, no window.

$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$DataDir = Join-Path $env:ProgramData 'MLS Brain'
$LogFile = Join-Path $DataDir 'brain.log'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
function Log($m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 2MB) { Move-Item $LogFile "$LogFile.old" -Force }
    Add-Content -Path $LogFile -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) -Encoding UTF8
  } catch {}
}

$mutex = New-Object System.Threading.Mutex($false, "Local\MLSBrain")
if (-not $mutex.WaitOne(0)) { exit }

$cfg    = Get-Content (Join-Path $DataDir 'brain.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$Url    = $cfg.url
$Key    = $cfg.key
$Root   = $cfg.drive_folder            # e.g. I:\My Drive\MLS
$Model  = $cfg.model                   # e.g. qwen2.5vl:7b
$Ollama = 'http://127.0.0.1:11434'
$WorkRoot = Join-Path $Root 'Work tracking'

function Api($body) {
  $json = $body | ConvertTo-Json -Depth 8 -Compress
  return Invoke-RestMethod -Uri $Url -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8' -Headers @{ 'x-mls-key' = $Key } -TimeoutSec 90
}
function Ai($prompt, $imageB64) {
  $msg = @{ role = 'user'; content = $prompt }
  if ($imageB64) { $msg.images = @($imageB64) }
  $body = @{ model = $Model; stream = $false; format = 'json'; keep_alive = '10m'; options = @{ temperature = 0.2; num_ctx = 8192 }; messages = @($msg) } | ConvertTo-Json -Depth 6 -Compress
  $r = Invoke-RestMethod -Uri "$Ollama/api/chat" -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 600
  return ($r.message.content | ConvertFrom-Json)
}
function Safe($s) { return (($s -replace '[\\/:*?"<>|]', '-').Trim()) }
function Fmt-Min($m) { $m = [int]$m; if ($m -ge 60) { return ('{0} h {1} min' -f [math]::Floor($m / 60), ($m % 60)) } return "$m min" }

# ---------- 1. screenshots ----------
$ShotPrompt = @'
You are reviewing a screenshot from an office PC at Mr Lazy Studio, a creative agency (graphic design, video editing, 3D, AI content and social media marketing).
Employee: {NAME}. App in front: {APP}. Window title: {TITLE}. Time: {TIME}.
Describe the work being done in one or two short, factual sentences in professional English: the task, and the client or project if it is visible.
Do not copy passwords, personal details or message text. If the screen shows entertainment, shopping or personal browsing, say so plainly.
Reply only with JSON: {"activity": "...", "project": "client or project name, or empty", "category": "design | video | 3d | marketing | communication | research | admin | entertainment | personal | idle | other"}
'@

function Process-Shots {
  $q = Api @{ op = 'queue'; limit = 10 }
  $n = 0
  foreach ($s in $q.shots) {
    $n++
    try {
      $res = @{ activity = 'Screenshot not available.'; project = ''; category = 'other' }
      if ($s.url) {
        $bytes = $null
        try { $bytes = (Invoke-WebRequest -Uri $s.url -UseBasicParsing -TimeoutSec 120).Content } catch { Log "download shot $($s.id): $($_.Exception.Message)" }
        if ($bytes) {
          $when = ([datetime]$s.taken_at).ToLocalTime()
          $b64 = [Convert]::ToBase64String($bytes)
          $p = $ShotPrompt.Replace('{NAME}', "$($s.name)").Replace('{APP}', "$($s.app)").Replace('{TITLE}', "$($s.title)").Replace('{TIME}', $when.ToString('HH:mm'))
          try { $res = Ai $p $b64 } catch { Log "AI shot $($s.id): $($_.Exception.Message)"; $res = @{ activity = 'The AI could not analyse this screenshot.'; project = ''; category = 'other' } }
          try {
            $nm = Safe "$($s.name)"; if (-not $nm) { $nm = 'Employee' }
            $dir = Join-Path $WorkRoot (Join-Path $nm ($when.ToString('yyyy-MM-dd') + '\Screenshots'))
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
            [IO.File]::WriteAllBytes((Join-Path $dir ($when.ToString('HH-mm-ss') + ' ' + (Safe "$($s.app)") + '.jpg')), $bytes)
          } catch { Log "drive save shot $($s.id): $($_.Exception.Message)" }
        }
      }
      [void](Api @{ op = 'shot_done'; id = $s.id; ai_text = "$($res.activity)"; project = "$($res.project)"; category = "$($res.category)".ToLower().Trim() })
    } catch { Log "shot $($s.id) failed: $($_.Exception.Message)"; return 0 }
  }
  return $n
}

# ---------- 2. daily summary ----------
$DayPrompt = @'
You are the work-review assistant of Mr Lazy Studio, a creative agency. Review one employee's working day for the manager.
Write in clear, professional English. Be fair and specific. Use only the data below; do not invent work that is not shown.

Employee: {NAME} ({ROLE})
Date: {DAY}
Attendance: {ATT}
PC usage: first activity {FIRST}, last activity {LAST}; active {ACTIVE}; idle {IDLE}.
Time by app (active): {APPS}
Main windows (active): {TITLES}
What the screenshots showed (time - category - activity):
{SHOTS}
The employee's own report (task - time they stated):
{REPORT}

Reply only with JSON:
{"summary": "4-6 sentences: what was actually worked on, for which clients or projects, and how the day was spent.",
 "check": "2-4 sentences comparing the employee's report with what the PC data and screenshots show: what matches, what is missing or overstated. If there is no report, say so.",
 "tips": "2-3 short, practical suggestions to work faster or better tomorrow, based on this data (for example long idle gaps, switching, time on non-work sites, slow steps).",
 "match_score": a number from 0 to 100 for how well the report matches the observed work (null if there is no report)}
'@

function Summarise-Day($d) {
  $x = Api @{ op = 'day_data'; user_id = $d.user_id; day = $d.day }
  $active = 0; $idle = 0
  foreach ($a in $x.apps) { $active += $a.active_s; $idle += $a.idle_s }
  $activeMin = [int]($active / 60); $idleMin = [int]($idle / 60)
  $apps   = ($x.apps   | Where-Object { $_.active_s -ge 60 } | Select-Object -First 12 | ForEach-Object { "$($_.app) $(Fmt-Min ($_.active_s / 60))" }) -join '; '
  $titles = ($x.titles | Where-Object { $_.active_s -ge 120 } | Select-Object -First 20 | ForEach-Object { "$($_.app): $($_.title) ($(Fmt-Min ($_.active_s / 60)))" }) -join '; '
  $shots  = ($x.shots  | ForEach-Object { "$($_.t) - $($_.ai_category) - $($_.ai_text)" }) -join "`n"
  if (-not $shots) { $shots = '(no screenshots)' }
  $report = '(no report submitted)'; $reported = 0
  if ($x.report) {
    $report = ($x.report.items | ForEach-Object { $reported += $_.minutes; "- $($_.task) - $(Fmt-Min $_.minutes)" }) -join "`n"
    if ($x.report.note) { $report += "`nNote: $($x.report.note)" }
  }
  $att = 'no attendance record'
  if ($x.attendance) { $att = "checked in $($x.attendance.cin)"; if ($x.attendance.cout) { $att += ", checked out $($x.attendance.cout)" } }
  $cats = @{}
  foreach ($s in $x.shots) { $c = "$($s.ai_category)"; if (-not $c) { $c = 'other' }; if (-not $cats.ContainsKey($c)) { $cats[$c] = 0 }; $cats[$c] += 5 }

  $p = $DayPrompt.Replace('{NAME}', $x.name).Replace('{ROLE}', ("$($x.job_title)", 'employee' | Where-Object { $_ } | Select-Object -First 1)).Replace('{DAY}', $x.day).Replace('{ATT}', $att)
  $p = $p.Replace('{FIRST}', "$($x.span.first)").Replace('{LAST}', "$($x.span.last)").Replace('{ACTIVE}', (Fmt-Min $activeMin)).Replace('{IDLE}', (Fmt-Min $idleMin))
  $p = $p.Replace('{APPS}', $apps).Replace('{TITLES}', $titles).Replace('{SHOTS}', $shots).Replace('{REPORT}', $report)
  $r = Ai $p $null

  $score = $null; if ($x.report -and $r.match_score -ne $null -and "$($r.match_score)" -match '^\d+') { $score = [int]$r.match_score }
  $stats = @{ active_min = $activeMin; idle_min = $idleMin; reported_min = $reported; first = "$($x.span.first)"; last = "$($x.span.last)"; categories = $cats
              apps = @($x.apps | Select-Object -First 8 | ForEach-Object { @{ app = $_.app; min = [int]($_.active_s / 60) } }) }
  [void](Api @{ op = 'day_save'; user_id = $d.user_id; day = $d.day; summary = "$($r.summary)"; check_text = "$($r.check)"; tips = "$($r.tips)"; stats = $stats; match_score = $score })

  # daily report file in Google Drive (best-effort)
  try {
  $dir = Join-Path $WorkRoot (Join-Path (Safe "$($x.name)") $x.day)
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $md = @"
# Daily work report - $($x.name) - $($x.day)

**Attendance:** $att
**PC active:** $(Fmt-Min $activeMin)   **Idle:** $(Fmt-Min $idleMin)   **First / last activity:** $($x.span.first) / $($x.span.last)

## Summary
$($r.summary)

## Employee's report vs observed work
$($r.check)
$(if ($score -ne $null) { "`n**Match:** $score / 100" })

## Suggestions
$($r.tips)

## Employee's own report
$report

## Time by app
$((($x.apps | Select-Object -First 12 | ForEach-Object { "- $($_.app): $(Fmt-Min ($_.active_s / 60)) active" }) -join "`n"))

## Screenshot log
$((($x.shots | ForEach-Object { "- $($_.t) [$($_.ai_category)] $($_.ai_text)" }) -join "`n"))
"@
  Set-Content -Path (Join-Path $dir 'Daily report.md') -Value $md -Encoding UTF8
  } catch { Log "drive save day $($x.name): $($_.Exception.Message)" }
  Log "summary saved: $($x.name) $($x.day)"
}

function Process-Days {
  $now = Get-Date; $today = $now.ToString('yyyy-MM-dd')
  $p = Api @{ op = 'days_pending' }
  foreach ($d in $p.days) {
    # today's summary only after the report time, and at most every 30 minutes
    $k = "$($d.user_id)|$($d.day)"
    if ($d.day -eq $today -and $now.ToString('HH:mm') -lt '18:00') { continue }
    if ($script:lastDay.ContainsKey($k) -and ($now - $script:lastDay[$k]).TotalMinutes -lt 30) { continue }
    try { Summarise-Day $d; $script:lastDay[$k] = $now } catch { Log "day $k failed: $($_.Exception.Message)" }
  }
}

# ---------- main loop ----------
Log 'brain started'
$script:lastDay = @{}
$lastDays = [datetime]::MinValue
while ($true) {
  try {
    Invoke-RestMethod -Uri "$Ollama/api/tags" -TimeoutSec 10 | Out-Null
    for ($i = 0; $i -lt 12; $i++) { if ((Process-Shots) -lt 10) { break } }
    if (((Get-Date) - $lastDays).TotalMinutes -ge 10) { Process-Days; $lastDays = Get-Date }
  } catch { Log "loop: $($_.Exception.Message)" }
  Start-Sleep -Seconds 60
}
