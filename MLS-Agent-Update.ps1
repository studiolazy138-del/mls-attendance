# MLS Agent updater. Runs as SYSTEM every hour and at start-up (scheduled task "MLS Agent Updater").
# Downloads a newer MLS Agent from the MLS Attendance site, checks each file's SHA-256 against the
# published manifest, and replaces the installed files. The running agent restarts itself on the new version.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Base    = 'https://studiolazy138-del.github.io/mls-attendance/'
$AppDir  = Join-Path $env:ProgramFiles 'MLS Agent'
$DataDir = Join-Path $env:ProgramData 'MLS Agent'
$LogFile = Join-Path $DataDir 'update.log'
$Allowed = @('MLS-Agent.ps1', 'launch.vbs', 'MLS-Agent-Update.ps1')

function Log($m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 512KB) { Move-Item $LogFile "$LogFile.old" -Force }
    Add-Content -Path $LogFile -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) -Encoding UTF8
  } catch {}
}
function Sha($path) { return (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToLower() }

try {
  $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $man = Invoke-RestMethod -Uri ($Base + 'mls-agent.json?t=' + $stamp) -UseBasicParsing -TimeoutSec 60
  $verFile = Join-Path $DataDir 'agent-version.txt'
  $current = ''; if (Test-Path $verFile) { $current = (Get-Content $verFile -Raw).Trim() }

  $changed = @()
  foreach ($f in $man.files) {
    $name = "$($f.name)"; $want = "$($f.sha256)".ToLower()
    if ($Allowed -notcontains $name -or $want -notmatch '^[0-9a-f]{64}$') { throw "manifest has an unexpected entry: $name" }
    $dest = Join-Path $AppDir $name
    if ((Test-Path $dest) -and (Sha $dest) -eq $want) { continue }
    $tmp = Join-Path $env:TEMP ("mls-" + $name + ".new")
    Invoke-WebRequest -Uri ($Base + $f.path + '?t=' + $stamp) -OutFile $tmp -UseBasicParsing -TimeoutSec 120
    if ((Sha $tmp) -ne $want) { Remove-Item $tmp -Force; throw "checksum mismatch for $name, update skipped" }
    $changed += @{ tmp = $tmp; dest = $dest; name = $name }
  }
  # replace only after every file downloaded and verified
  foreach ($c in $changed) { Move-Item -Path $c.tmp -Destination $c.dest -Force }
  if ($changed.Count) { Log ("updated to {0}: {1}" -f $man.version, (($changed | ForEach-Object { $_.name }) -join ', ')) }
  # Keep the install readable and runnable by the logged-in user. A file moved in from %TEMP%
  # keeps SYSTEM-only permissions, which stops the agent (and the logon task) from launching it.
  # Re-granting every cycle self-heals any permission strip within the hour. (Users = *S-1-5-32-545)
  try { & icacls "$AppDir" /grant "*S-1-5-32-545:(OI)(CI)(RX)" /T 2>$null | Out-Null } catch {}
  if ($current -ne "$($man.version)") { Set-Content $verFile "$($man.version)" -Encoding UTF8 }
} catch { Log "update check failed: $($_.Exception.Message)" }
