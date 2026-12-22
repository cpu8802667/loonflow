param([ValidateSet('start', 'status', 'stop')][string]$Action = 'status')
$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $PSScriptRoot
$backendPath = Join-Path $projectPath 'backend'
$pythonPath = Join-Path $backendPath 'venv\Scripts\python.exe'
$statePath = Join-Path $projectPath '.local-dev\timing-services'
New-Item -ItemType Directory -Path $statePath -Force | Out-Null
foreach ($serviceName in @('worker', 'sla', 'beat')) {
    $pidPath = Join-Path $statePath "$serviceName.pid"
    $processInfo = $null
    if (Test-Path -LiteralPath $pidPath) {
        $savedId = [int](Get-Content -LiteralPath $pidPath)
        $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$savedId" -ErrorAction SilentlyContinue
        if ($processInfo -and ($processInfo.CommandLine -notlike '*timing_celery*')) { throw '进程标识已被其他程序使用，停止操作。' }
    }
    if ($Action -eq 'status') { Write-Output "$serviceName : $(if ($processInfo) { 'running' } else { 'stopped' })"; continue }
    if ($Action -eq 'stop') {
        if ($processInfo) { Stop-Process -Id $processInfo.ProcessId; Wait-Process -Id $processInfo.ProcessId -ErrorAction SilentlyContinue }
        Write-Output "$serviceName : stopped"
        continue
    }
    if ($processInfo) { Write-Output "$serviceName : already running"; continue }
    $arguments = @('-m', 'celery', '-A', 'timing_celery.app')
    if ($serviceName -eq 'worker') { $arguments += @('worker', '--pool=solo', '--concurrency=1', '-Q', 'loonflow_statistics', '-n', 'timing@%h', '--loglevel=INFO') }
    elseif ($serviceName -eq 'sla') { $arguments += @('worker', '--pool=solo', '--concurrency=1', '-Q', 'loonflow_sla', '-n', 'sla@%h', '--loglevel=INFO') }
    else { $arguments += @('beat', '--loglevel=INFO', '--schedule', (Join-Path $statePath 'schedule')) }
    $started = Start-Process -FilePath $pythonPath -ArgumentList $arguments -WorkingDirectory $backendPath -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $statePath "$serviceName.stdout.log") -RedirectStandardError (Join-Path $statePath "$serviceName.stderr.log")
    Set-Content -LiteralPath $pidPath -Value $started.Id
    Write-Output "$serviceName : started"
}
