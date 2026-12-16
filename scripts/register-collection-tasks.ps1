<#
.SYNOPSIS
  Registers the ForestTwin collectors in the Windows Task Scheduler at fixed times.

.DESCRIPTION
  Alternative to keeping `pnpm collect:schedule` open in a terminal. Each task runs
  `python -m foresttwin_study.schedule run <job>` from this repository, which
  records the result in public/runtime/collection-status.json. Tasks run only
  while you are logged on, with your user account; nothing is sent anywhere.

  Run it yourself, from the repository root, in PowerShell:
      powershell -ExecutionPolicy Bypass -File scripts/register-collection-tasks.ps1
  Remove the tasks with:
      powershell -ExecutionPolicy Bypass -File scripts/register-collection-tasks.ps1 -Remove
#>
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$python = Join-Path $root 'research\.venv\Scripts\python.exe'
$prefix = 'ForestTwin '

if ($Remove) {
  Get-ScheduledTask -TaskName "$prefix*" -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
  Write-Output 'Tarefas ForestTwin removidas.'
  exit 0
}
if (-not (Test-Path $python)) {
  throw "Ambiente Python não encontrado em $python. Rode: uv sync --project research --locked --python 3.13"
}

# Same fixed times as foresttwin_study.schedule.JOBS (local time of this computer;
# set Windows to Campo Grande time, UTC-4, for the daily job to follow midnight there).
$jobs = @(
  @{ Name = 'inpe'; Every = 10; Offset = 0 },
  @{ Name = 'forecast'; Every = 10; Offset = 3 },
  @{ Name = 'point_weather'; Every = 10; Offset = 6 },
  @{ Name = 'cells'; Daily = '00:20' },
  @{ Name = 'year'; Daily = '06:40' },
  @{ Name = 'year_context'; Daily = '07:10' },
  @{ Name = 'viirs'; Every = 30; Offset = 9 }
)
foreach ($job in $jobs) {
  $action = New-ScheduledTaskAction -Execute $python `
    -Argument "-m foresttwin_study.schedule --repo-root `"$root`" run $($job.Name)" `
    -WorkingDirectory (Join-Path $root 'research')
  if ($job.Daily) {
    $trigger = New-ScheduledTaskTrigger -Daily -At $job.Daily
  } else {
    $start = (Get-Date).Date.AddMinutes($job.Offset)
    $trigger = New-ScheduledTaskTrigger -Once -At $start `
      -RepetitionInterval (New-TimeSpan -Minutes $job.Every) -RepetitionDuration (New-TimeSpan -Days 3650)
  }
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1) -StartWhenAvailable
  Register-ScheduledTask -TaskName "$prefix$($job.Name)" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Output "Registrada: $prefix$($job.Name)"
}
Write-Output 'Pronto. Acompanhe com: pnpm collect:status'
