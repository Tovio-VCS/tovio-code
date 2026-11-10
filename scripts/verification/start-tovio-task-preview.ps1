param(
    [Parameter(Mandatory = $true)][string]$CliPath,
    [string]$NodePath = (Join-Path $env:LOCALAPPDATA 'T3Code-TOVIO/runtime/node-26.12.1/node.exe'),
    [string]$CodexDirectory,
    [int]$Port = 3792
)

$ErrorActionPreference = 'Stop'
$sourceRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$serverRoot = Join-Path $sourceRoot 'apps/server'
$previewBase = Join-Path $env:LOCALAPPDATA 'T3Code-TOVIO/task-preview'
$cli = (Resolve-Path -LiteralPath $CliPath).Path
$node = (Resolve-Path -LiteralPath $NodePath).Path
$origin = "http://127.0.0.1:$Port"
$env:Path = (@((Split-Path -Parent $cli), $CodexDirectory, (Split-Path -Parent $node), $env:Path) | Where-Object { $_ }) -join ';'
$env:T3CODE_ENABLE_TOVIO = '1'
$env:T3CODE_ENABLE_TOVIO_TASKS = '1'
$env:T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD = 'false'
$env:T3CODE_TAILSCALE_SERVE = 'false'
$env:T3CODE_LAN = 'false'
$env:T3CODE_DEV_SEED = '0'

$probe = & $cli --json integration capabilities | ConvertFrom-Json
if ($probe.result.task_workflow -ne 1) { throw 'The selected CLI does not support task workflow version 1.' }
if (-not (Test-Path -LiteralPath (Join-Path $sourceRoot 'apps/web/dist/index.html'))) {
    throw 'Build apps/web before starting the local preview.'
}

$listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    $metadataFile = Join-Path $previewBase 'userdata/server-runtime.json'
    if (-not (Test-Path -LiteralPath $metadataFile)) { throw "Port $Port belongs to another process." }
    $metadata = Get-Content -LiteralPath $metadataFile -Raw | ConvertFrom-Json
    if ($metadata.pid -ne $listener.OwningProcess -or $metadata.origin -ne $origin) {
        throw "Port $Port belongs to another process. Choose a free port."
    }
} else {
    New-Item -ItemType Directory -Path $previewBase -Force | Out-Null
    $serverProcess = Start-Process -FilePath $node -ArgumentList @(
        'src/bin.ts', '--base-dir', ('"' + $previewBase + '"'), '--host', '127.0.0.1',
        '--port', $Port, '--no-browser'
    ) -WorkingDirectory $serverRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $previewBase 'preview-out.log') `
        -RedirectStandardError (Join-Path $previewBase 'preview-error.log')
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    $ready = $false
    while ([DateTime]::UtcNow -lt $deadline) {
        if ($serverProcess.HasExited) { throw "Preview exited. Read the logs in $previewBase." }
        try { $ready = (Invoke-WebRequest -Uri $origin -TimeoutSec 2).StatusCode -eq 200 } catch {}
        if ($ready) { break }
        Start-Sleep -Milliseconds 300
    }
    if (-not $ready) { throw "Preview did not become ready. Read the logs in $previewBase." }
}

Push-Location -LiteralPath $serverRoot
try {
    $pairing = & $node src/bin.ts auth pairing create --base-dir $previewBase --base-url $origin --ttl 5m --json | ConvertFrom-Json
    if (([uri]$pairing.pairUrl).GetLeftPart([System.UriPartial]::Authority) -ne $origin) {
        throw 'The preview did not return a local pairing URL.'
    }
    Start-Process -FilePath $pairing.pairUrl
} finally {
    Pop-Location
}
Write-Output "Tovio task preview is running at $origin"
