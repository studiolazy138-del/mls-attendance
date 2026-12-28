# MLS Agent - work tracking for Mr Lazy Studio office PCs (Windows PowerShell 5.1).
# Starts when the employee signs in to Windows and stops when the PC shuts down.
# Records: the app and window in front, active/idle time (no keystrokes), a silent screenshot every few minutes,
# and the employee's end-of-day report from the 6 PM popup. Data goes to the MLS Attendance server.
# Banking, payment, password and private-chat windows are never captured.

$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$DataDir  = Join-Path $env:ProgramData 'MLS Agent'
$QueueDir = Join-Path $DataDir 'queue'
$LogFile  = Join-Path $DataDir 'agent.log'
New-Item -ItemType Directory -Force -Path $QueueDir | Out-Null

function Log($m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Move-Item $LogFile "$LogFile.old" -Force }
    Add-Content -Path $LogFile -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) -Encoding UTF8
  } catch {}
}

# one copy per Windows user session
$mutex = New-Object System.Threading.Mutex($false, "Local\MLSAgent")
if (-not $mutex.WaitOne(0)) { exit }

$AgentVersion = '1.3'
$SelfPath = $PSCommandPath
$SelfHash = (Get-FileHash -Path $SelfPath -Algorithm SHA256).Hash
$lastSelfCheck = Get-Date

$cfg = Get-Content (Join-Path $DataDir 'agent.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$Url = $cfg.url
$Key = $cfg.key

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MlsWin {
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static uint IdleMs() {
    LASTINPUTINFO i = new LASTINPUTINFO(); i.cbSize = (uint)Marshal.SizeOf(i);
    if (!GetLastInputInfo(ref i)) return 0;
    return (uint)Environment.TickCount - i.dwTime;
  }
  public static string Title(IntPtr h) { StringBuilder s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
}
"@
[void][MlsWin]::SetProcessDPIAware()

# ---------- settings (updated from the server) ----------
$SampleS   = 5
$ShotEvery = 300
$ReportAt  = '18:00'
$IdleAfter = 60   # seconds without mouse or keyboard = idle

# never screenshot or keep the title of these (matched against app and window title)
$Private = 'bank|netbanking|net banking|paytm|phonepe|gpay|google pay|bhim|upi|razorpay|password|bitwarden|1password|lastpass|keepass|credential|sign in to|login|otp|whatsapp|telegram|signal|messenger|incognito|inprivate'

function Api($body) {
  $json = $body | ConvertTo-Json -Depth 6 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Uri $Url -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' -Headers @{ 'x-mls-key' = $Key } -TimeoutSec 60
}

# ---------- offline queue ----------
function Queue-Save($body) {
  try {
    $files = Get-ChildItem $QueueDir -Filter *.json -ErrorAction SilentlyContinue | Sort-Object Name
    if ($files.Count -ge 600) { $files | Select-Object -First ($files.Count - 599) | Remove-Item -Force }
    $name = (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + $body.op + '.json'
    ($body | ConvertTo-Json -Depth 6 -Compress) | Set-Content -Path (Join-Path $QueueDir $name) -Encoding UTF8
  } catch { Log "queue save failed: $_" }
}
function Send-OrQueue($body) {
  try { [void](Api $body); return $true } catch { Log "send $($body.op) failed: $($_.Exception.Message)"; Queue-Save $body; return $false }
}
function Queue-Flush {
  $files = Get-ChildItem $QueueDir -Filter *.json -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 20
  foreach ($f in $files) {
    try {
      $b = Get-Content $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
      [void](Api $b); Remove-Item $f.FullName -Force
    } catch {
      $code = $null; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
      if ($code -eq 400) { Remove-Item $f.FullName -Force } else { return }
    }
  }
}

# ---------- app names ----------
$AppNames = @{}
function App-Name($proc) {
  if ($AppNames.ContainsKey($proc.Id)) { return $AppNames[$proc.Id] }
  $n = $proc.ProcessName
  try { $d = $proc.MainModule.FileVersionInfo.FileDescription; if ($d -and $d.Trim()) { $n = $d.Trim() } } catch {}
  if ($AppNames.Count -gt 500) { $AppNames.Clear() }
  $AppNames[$proc.Id] = $n
  return $n
}
function Foreground {
  $h = [MlsWin]::GetForegroundWindow()
  if ($h -eq [IntPtr]::Zero) { return @{ app = 'Locked or no window'; title = ''; private = $true; locked = $true } }
  $procId = 0; [void][MlsWin]::GetWindowThreadProcessId($h, [ref]$procId)
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not $p) { return @{ app = 'unknown'; title = ''; private = $false; locked = $false } }
  if ($p.ProcessName -match '^(LockApp|LogonUI)$') { return @{ app = 'Locked or no window'; title = ''; private = $true; locked = $true } }
  $app = App-Name $p
  $title = [MlsWin]::Title($h)
  $priv = ("$app $title" -match $Private)
  if ($priv) { $title = '(private)' }
  return @{ app = $app; title = $title; private = $priv; locked = $false }
}

# ---------- screenshot (all screens, silent) ----------
function Take-Shot($fg) {
  if ($fg.private -or $fg.locked) { return }
  try {
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $vs.Width, $vs.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size)
    $g.Dispose()
    $maxW = 1600
    if ($bmp.Width -gt $maxW) {
      $h = [int]($bmp.Height * $maxW / $bmp.Width)
      $small = New-Object System.Drawing.Bitmap $maxW, $h
      $g2 = [System.Drawing.Graphics]::FromImage($small)
      $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
      $g2.DrawImage($bmp, 0, 0, $maxW, $h); $g2.Dispose(); $bmp.Dispose(); $bmp = $small
    }
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]60)
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, $codec, $ep); $bmp.Dispose()
    $b64 = [Convert]::ToBase64String($ms.ToArray()); $ms.Dispose()
    [void](Send-OrQueue @{ op = 'shot'; taken_at = (Get-Date).ToUniversalTime().ToString('o'); app = $fg.app; title = $fg.title; jpg = $b64 })
  } catch { Log "screenshot failed: $_" }
}

# ---------- end-of-day report popup ----------
# parse a time entry (1:30, 90m, 1.5h) into minutes
function Parse-Min($t) {
  $t = "$t".Trim().ToLower()
  if ($t -match '^(\d{1,2})[:.](\d{1,2})$') { return [int]$matches[1] * 60 + [int]$matches[2] }
  elseif ($t -match '^(\d+(\.\d+)?)\s*h') { return [int]([double]$matches[1] * 60) }
  elseif ($t -match '^(\d+)\s*m?$') { return [int]$matches[1] }
  return 0
}
function Fmt-Dur($m) { $m = [int]$m; if ($m -ge 60) { return ('{0}h {1:00}m' -f [math]::Floor($m / 60), ($m % 60)) } return "$m" + 'm' }
function Show-Report($day, $name) {
  $histFile  = Join-Path $DataDir 'task-history.txt'
  $draftFile = Join-Path $DataDir ('draft-' + $env:USERNAME + '.json')

  $form = New-Object System.Windows.Forms.Form
  $form.Text = "MLS - Daily work report ($day)"
  $form.AutoScaleMode = [System.Windows.Forms.AutoScaleMode]::Dpi
  $form.ClientSize = New-Object System.Drawing.Size(600, 540)
  $form.StartPosition = 'CenterScreen'; $form.TopMost = $true
  $form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false; $form.MinimizeBox = $false
  $form.BackColor = [System.Drawing.Color]::White
  $form.Font = New-Object System.Drawing.Font('Segoe UI', 10)

  $first = ($name -split ' ')[0]
  $lbl = New-Object System.Windows.Forms.Label
  $lbl.Text = "Hi $first, what did you work on today?`nAdd each task and the time it took. This replaces the daily Excel work report."
  if ($day -ne (Get-Date -Format 'yyyy-MM-dd')) { $lbl.Text = "Hi $first, your work report for $day was not sent.`nAdd each task and the time it took." }
  $lbl.Location = New-Object System.Drawing.Point(16, 14); $lbl.Size = New-Object System.Drawing.Size(568, 42)
  $form.Controls.Add($lbl)

  $grid = New-Object System.Windows.Forms.DataGridView
  $grid.Location = New-Object System.Drawing.Point(16, 60); $grid.Size = New-Object System.Drawing.Size(568, 240)
  $grid.AllowUserToAddRows = $true; $grid.RowHeadersVisible = $false; $grid.AutoSizeColumnsMode = 'Fill'
  $grid.BackgroundColor = [System.Drawing.Color]::White; $grid.BorderStyle = 'FixedSingle'
  $grid.EnableHeadersVisualStyles = $true; $grid.ColumnHeadersHeightSizeMode = 'DisableResizing'; $grid.AllowUserToResizeRows = $false
  $c1 = New-Object System.Windows.Forms.DataGridViewTextBoxColumn; $c1.HeaderText = 'Task (client / project and what you did)'; $c1.FillWeight = 72
  $c2 = New-Object System.Windows.Forms.DataGridViewTextBoxColumn; $c2.HeaderText = 'Time (1:30 or 45m)'; $c2.FillWeight = 28
  [void]$grid.Columns.Add($c1); [void]$grid.Columns.Add($c2)
  $form.Controls.Add($grid)

  # suggest tasks the employee typed on earlier days
  $hist = New-Object System.Windows.Forms.AutoCompleteStringCollection
  try { if (Test-Path $histFile) { Get-Content $histFile -Encoding UTF8 | ForEach-Object { if ($_.Trim()) { [void]$hist.Add($_.Trim()) } } } } catch {}
  $grid.add_EditingControlShowing({
    param($src, $e)
    if ($grid.CurrentCell -and $grid.CurrentCell.ColumnIndex -eq 0 -and ($e.Control -is [System.Windows.Forms.TextBox])) {
      $e.Control.AutoCompleteMode = 'SuggestAppend'; $e.Control.AutoCompleteSource = 'CustomSource'; $e.Control.AutoCompleteCustomSource = $hist
    }
  })

  $nl = New-Object System.Windows.Forms.Label
  $nl.Text = 'Anything else (blockers, pending work, client feedback):'
  $nl.Location = New-Object System.Drawing.Point(16, 308); $nl.Size = New-Object System.Drawing.Size(568, 20)
  $form.Controls.Add($nl)
  $note = New-Object System.Windows.Forms.TextBox
  $note.Multiline = $true; $note.Location = New-Object System.Drawing.Point(16, 330); $note.Size = New-Object System.Drawing.Size(568, 86)
  $form.Controls.Add($note)

  $totalLbl = New-Object System.Windows.Forms.Label
  $totalLbl.ForeColor = [System.Drawing.Color]::FromArgb(60, 60, 60)
  $totalLbl.Location = New-Object System.Drawing.Point(16, 422); $totalLbl.Size = New-Object System.Drawing.Size(280, 22)
  $form.Controls.Add($totalLbl)

  $err = New-Object System.Windows.Forms.Label
  $err.ForeColor = [System.Drawing.Color]::Firebrick
  $err.Location = New-Object System.Drawing.Point(16, 446); $err.Size = New-Object System.Drawing.Size(280, 46)
  $form.Controls.Add($err)

  $later = New-Object System.Windows.Forms.Button
  $later.Text = 'Remind me in 15 min'; $later.Location = New-Object System.Drawing.Point(302, 468); $later.Size = New-Object System.Drawing.Size(150, 34)
  $later.DialogResult = 'Cancel'; $form.Controls.Add($later)
  $ok = New-Object System.Windows.Forms.Button
  $ok.Text = 'Send report'; $ok.Location = New-Object System.Drawing.Point(464, 468); $ok.Size = New-Object System.Drawing.Size(120, 34)
  $form.Controls.Add($ok); $form.AcceptButton = $null; $form.CancelButton = $later

  # live total of the time entered
  $recalc = {
    $tot = 0
    foreach ($r in $grid.Rows) { if ($r.IsNewRow) { continue }; $tot += (Parse-Min $r.Cells[1].Value) }
    $totalLbl.Text = 'Total entered: ' + (Fmt-Dur $tot)
  }
  $grid.add_CellEndEdit({ & $recalc })
  $grid.add_UserDeletedRow({ & $recalc })

  # bring back an unsent draft from earlier today
  try {
    if (Test-Path $draftFile) {
      $d = Get-Content $draftFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ("$($d.day)" -eq $day) {
        foreach ($it in $d.items) { [void]$grid.Rows.Add("$($it.task)", "$($it.time)") }
        $note.Text = "$($d.note)"
      }
    }
  } catch {}
  & $recalc

  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = 600000
  $timer.Add_Tick({ $timer.Stop(); $form.DialogResult = 'Cancel'; $form.Close() })
  $timer.Start()

  $script:reportItems = $null
  $script:reportNote = ''
  $script:reportSent = $false

  # keep what was typed if the window is closed without sending
  $form.add_FormClosing({
    if (-not $script:reportSent) {
      try {
        $rows = @()
        foreach ($r in $grid.Rows) { if ($r.IsNewRow) { continue }; $task = "$($r.Cells[0].Value)".Trim(); if ($task) { $rows += @{ task = $task; time = "$($r.Cells[1].Value)".Trim() } } }
        (@{ day = $day; items = $rows; note = $note.Text } | ConvertTo-Json -Depth 5 -Compress) | Set-Content $draftFile -Encoding UTF8
      } catch {}
    }
  })

  $ok.Add_Click({
    $items = @(); $newTasks = @()
    foreach ($r in $grid.Rows) {
      if ($r.IsNewRow) { continue }
      $task = "$($r.Cells[0].Value)".Trim(); $min = Parse-Min $r.Cells[1].Value
      if (-not $task) { continue }
      if ($min -le 0) { $err.Text = "Please enter the time for: $task"; return }
      $items += @{ task = $task; minutes = $min }; $newTasks += $task
    }
    if ($items.Count -eq 0) { $err.Text = 'Please add at least one task with its time.'; return }
    $script:reportItems = $items
    $script:reportNote = $note.Text
    try {
      foreach ($h in $newTasks) { if (-not $hist.Contains($h)) { [void]$hist.Add($h) } }
      @($hist) | Select-Object -Last 200 | Set-Content $histFile -Encoding UTF8
    } catch {}
    $script:reportSent = $true
    $form.DialogResult = 'OK'; $form.Close()
  })

  [void]$form.ShowDialog()
  $timer.Stop(); $timer.Dispose()
  $form.Dispose()
  if ($script:reportItems) {
    if (Send-OrQueue @{ op = 'report'; day = $day; items = $script:reportItems; note = $script:reportNote }) {
      try { Remove-Item $draftFile -Force -ErrorAction SilentlyContinue } catch {}
    }
    return $true
  }
  return $false
}

# ---------- local state ----------
$StateFile = Join-Path $DataDir ("state-" + $env:USERNAME + ".json")
$state = @{ last_day = ''; reported = @() }
try { $s = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json; $state.last_day = "$($s.last_day)"; $state.reported = @($s.reported) } catch {}
function Save-State { try { ($state | ConvertTo-Json -Compress) | Set-Content $StateFile -Encoding UTF8 } catch {} }

# ---------- main loop ----------
Log 'agent started'
$name = ''; $workingDay = $true; $reportDone = $false; $tracking = $true; $missingDay = $null; $missingAt = (Get-Date).AddMinutes(2)
$lastHello = [datetime]::MinValue
$nextShot = (Get-Date).AddSeconds(60)
$remindAt = [datetime]::MinValue
$bucket = @{}           # "minuteISO|app|title" -> @{active; idle}
$curMinute = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:00Z')

while ($true) {
  $now = Get-Date

  # the updater replaced this script: restart on the new version
  if (($now - $lastSelfCheck).TotalMinutes -ge 5) {
    $lastSelfCheck = $now
    try {
      if ((Get-FileHash -Path $SelfPath -Algorithm SHA256).Hash -ne $SelfHash) {
        Log 'new version found, restarting'
        $mutex.ReleaseMutex(); $mutex.Dispose()
        Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + (Join-Path (Split-Path -Parent $SelfPath) 'launch.vbs') + '"')
        exit
      }
    } catch {}
  }
  $today = $now.ToString('yyyy-MM-dd')

  if (($now - $lastHello).TotalMinutes -ge 30) {
    try {
      $h = Api @{ op = 'hello'; version = $AgentVersion }
      $name = $h.name; $workingDay = [bool]$h.working_day; $reportDone = [bool]$h.report_done; $tracking = [bool]$h.tracking
      $missingDay = $h.missing_report_day
      if ($h.sample_s) { $SampleS = [int]$h.sample_s }
      if ($h.shot_every_s) { $ShotEvery = [int]$h.shot_every_s }
      if ($h.report_time) { $ReportAt = "$($h.report_time)" }
      if ($reportDone -and -not ($state.reported -contains $today)) { $state.reported += $today; Save-State }
      Queue-Flush
    } catch { Log "hello failed: $($_.Exception.Message)" }
    $lastHello = $now
  }

  if ($tracking) {
    # usage sample
    $fg = Foreground
    $idle = [MlsWin]::IdleMs() / 1000
    $minute = $now.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:00Z')
    if ($minute -ne $curMinute) {
      $rows = @()
      foreach ($k in $bucket.Keys) {
        $p = $k -split '\|', 3
        $rows += @{ minute = $p[0]; app = $p[1]; title = $p[2]; active_s = [math]::Min(60, $bucket[$k].active); idle_s = [math]::Min(60, $bucket[$k].idle) }
      }
      if ($rows.Count) { [void](Send-OrQueue @{ op = 'activity'; rows = $rows }) }
      $bucket = @{}; $curMinute = $minute
      if ($state.last_day -ne $today) { $state.last_day = $today; Save-State }
    }
    $k = "$minute|$($fg.app)|$($fg.title)"
    if (-not $bucket.ContainsKey($k)) { $bucket[$k] = @{ active = 0; idle = 0 } }
    if ($fg.locked -or $idle -ge $IdleAfter) { $bucket[$k].idle += $SampleS } else { $bucket[$k].active += $SampleS }

    # screenshot only while someone is using the PC
    if ($now -ge $nextShot) {
      if (-not $fg.locked -and $idle -lt $IdleAfter) { Take-Shot $fg }
      $nextShot = $now.AddSeconds($ShotEvery)
    }

    # a report missed on an earlier day (PC was switched off before the popup)
    if ($missingDay -and -not ($state.reported -contains $missingDay) -and ($now -ge $missingAt)) {
      if (Show-Report $missingDay $name) { $state.reported += "$missingDay"; Save-State; $missingDay = $null }
      else { $missingAt = (Get-Date).AddMinutes(15) }
    }

    # end-of-day report
    $due = $workingDay -and -not $reportDone -and -not ($state.reported -contains $today) -and ($now.ToString('HH:mm') -ge $ReportAt) -and ($now -ge $remindAt)
    if ($due) {
      if (Show-Report $today $name) { $state.reported += $today; $reportDone = $true; Save-State }
      else { $remindAt = (Get-Date).AddMinutes(15) }
    }
  }

  Start-Sleep -Seconds $SampleS
}
