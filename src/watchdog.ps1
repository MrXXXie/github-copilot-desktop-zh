# GitHub Copilot 汉化看门狗(常驻)——仓库版,自动探测路径
# 作用:无论从哪个入口启动 Copilot,都保证界面是中文
#   - 应用带调试端口在跑、但注入器没跑 -> 自动拉起注入器
#   - 应用没带调试端口(从原图标启动) -> 自动重启为带端口模式再注入
#   - 应用没运行 -> 不主动启动,尊重用户
# 由 zh_start.ps1 拉起
param(
  [int]$Port = 0
)
$ErrorActionPreference = 'SilentlyContinue'
if ($Port -le 0) { $Port = if ($env:COPILOT_PORT) { [int]$env:COPILOT_PORT } else { 9333 } }

$srcDir = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $srcDir
$logDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'watchdog.log'

function Log([string]$msg) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -Path $log -Value $line -Encoding UTF8
}

function Resolve-CopilotExe {
  $cands = @()
  if ($env:COPILOT_APP_EXE) { $cands += $env:COPILOT_APP_EXE }
  $uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
  )
  foreach ($r in $uninstallRoots) {
    if (-not (Test-Path $r)) { continue }
    Get-ChildItem $r -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
      if ($p -and $p.DisplayName -eq 'GitHub Copilot' -and $p.InstallLocation) {
        $cands += (Join-Path ($p.InstallLocation.Trim('"')) 'github.exe')
      }
    }
  }
  $cands += @(
    (Join-Path $env:LOCALAPPDATA 'Programs\GitHub Copilot\github.exe'),
    (Join-Path $env:ProgramFiles 'GitHub Copilot\github.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'GitHub Copilot\github.exe')
  )
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) { return (Resolve-Path -LiteralPath $c).Path }
  }
  return $null
}

function Resolve-NodeExe {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  $cands = @()
  if ($cmd) { $cands += $cmd.Source }
  $cands += @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
  )
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) {
      $ver = (& $c -p 'process.versions.node') 2>$null
      if ($ver -and [int]($ver.Split('.')[0]) -ge 22) { return $c }
    }
  }
  return $null
}

function Test-DebugPort {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 -UseBasicParsing
    return $r.StatusCode -eq 200
  } catch { return $false }
}

function Get-Injector {
  return @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'inject\.mjs' })
}

$appExe = Resolve-CopilotExe
$nodeExe = Resolve-NodeExe
if (-not $appExe -or -not $nodeExe) {
  Log '看门狗:找不到 github.exe 或 Node.js(需要 >=22),退出'
  exit 1
}
Log '看门狗启动'

$lastRestart = Get-Date
$restartCount = 0

while ($true) {
  try {
    $gh = @(Get-Process github -ErrorAction SilentlyContinue)
    $portOn = Test-DebugPort
    $injectors = Get-Injector

    if ($gh.Count -gt 0) {
      if ($portOn) {
        if ($injectors.Count -eq 0) {
          $env:CDP_PORT = "$Port"
          $injectScript = Join-Path $srcDir 'inject.mjs'
          Start-Process -FilePath $nodeExe -ArgumentList @('"' + $injectScript + '"', '--watch') `
            -WorkingDirectory $root -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $logDir 'daemon.out.log') `
            -RedirectStandardError (Join-Path $logDir 'daemon.err.log') | Out-Null
          Log '看门狗:已拉起注入器'
        }
        $restartCount = 0
      } else {
        $elapsed = (Get-Date) - $lastRestart
        if ($elapsed.TotalSeconds -ge 20 -and $restartCount -lt 6) {
          Log '看门狗:检测到应用无调试端口,正在重启为汉化模式'
          $gh | Stop-Process -Force
          Start-Sleep -Seconds 3
          $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port --lang=zh-CN"
          Start-Process -FilePath $appExe | Out-Null
          $lastRestart = Get-Date
          $restartCount++
          Log ("看门狗:已重启(第 " + $restartCount + " 次)")
        } elseif ($restartCount -ge 6 -and $elapsed.TotalMinutes -ge 60) {
          $restartCount = 0
        }
      }
    } else {
      $restartCount = 0
    }
  } catch {
    Log ('看门狗异常: ' + $_.Exception.Message)
  }
  Start-Sleep -Seconds 3
}
