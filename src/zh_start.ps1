# 以中文界面启动 GitHub Copilot(注入中文翻译层)
#
# 用法:双击仓库根目录的「启动 GitHub Copilot(中文).lnk」,或直接运行本脚本:
#   powershell -ExecutionPolicy Bypass -File src\zh_start.ps1
#
# 可选环境变量:
#   COPILOT_APP_EXE  指定 github.exe 路径(自动探测失败时用)
#   COPILOT_PORT     调试端口(默认 9333)
param(
  [int]$Port = 0
)

$ErrorActionPreference = 'Stop'
if ($Port -le 0) { $Port = if ($env:COPILOT_PORT) { [int]$env:COPILOT_PORT } else { 9333 } }

$srcDir = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $srcDir
$logDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'launcher.log'

function Log([string]$msg) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -Path $log -Value $line -Encoding UTF8
  Write-Host $msg
}

# --- 定位应用 ---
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
        $loc = $p.InstallLocation.Trim('"')
        $cands += (Join-Path $loc 'github.exe')
      }
    }
  }

  # 开始菜单快捷方式
  $startMenus = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
  )
  $ws = $null
  foreach ($sm in $startMenus) {
    if (-not (Test-Path $sm)) { continue }
    Get-ChildItem $sm -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like '*GitHub Copilot*' } | ForEach-Object {
        if (-not $ws) { $ws = New-Object -ComObject WScript.Shell }
        $t = $ws.CreateShortcut($_.FullName).TargetPath
        if ($t) { $cands += $t }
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

# --- 定位 Node ---
function Resolve-NodeExe {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  $cands = @()
  if ($cmd) { $cands += $cmd.Source }
  $cands += @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'),
    (Join-Path $env:LOCALAPPDATA 'nvs\node.exe')
  )
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) {
      $ver = (& $c -p 'process.versions.node') 2>$null
      if ($ver) {
        $major = [int]($ver.Split('.')[0])
        if ($major -ge 22) { return $c }
        Log ('警告: 找到的 Node ' + $ver + ' 版本过低,需要 >= 22(内置 WebSocket 支持)')
      }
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

function Test-Daemon {
  return [bool](Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'inject\.mjs' })
}

function Test-Watchdog {
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match '\-File\s+"?[^\s"]*watchdog\.ps1' })
  return ($procs.Count -gt 0)
}

function Start-Watchdog {
  if (Test-Watchdog) { Log '看门狗已在运行'; return }
  $wd = Join-Path $srcDir 'watchdog.ps1'
  if (Test-Path $wd) {
    Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
      -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File', ('"' + $wd + '"')) `
      -WorkingDirectory $root -WindowStyle Hidden | Out-Null
    Log '已启动看门狗(常驻,自动修正启动方式)'
  }
}
function Start-Daemon([string]$nodeExe) {
  if (Test-Daemon) { Log '注入守护进程已在运行'; return }
  $env:CDP_PORT = "$Port"
  $injectScript = Join-Path $srcDir 'inject.mjs'
  Start-Process -FilePath $nodeExe `
    -ArgumentList @('"' + $injectScript + '"', '--watch') `
    -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logDir 'daemon.out.log') `
    -RedirectStandardError (Join-Path $logDir 'daemon.err.log') | Out-Null
  Log '已启动注入守护进程(隐藏窗口)'
}

$appExe = Resolve-CopilotExe
if (-not $appExe) {
  Log '找不到 github.exe。请安装 GitHub Copilot 桌面版,或用环境变量 COPILOT_APP_EXE 指定路径。'
  exit 1
}
$nodeExe = Resolve-NodeExe
if (-not $nodeExe) {
  Log '找不到 Node.js(需要 >= 22)。请安装:https://nodejs.org/'
  exit 1
}
Log ("应用: " + $appExe)
Log ("Node: " + $nodeExe)

if (Get-Process github -ErrorAction SilentlyContinue) {
  if (Test-DebugPort) {
    Log '应用已在运行且带调试端口'
  } else {
    Add-Type -AssemblyName System.Windows.Forms
    $ans = [System.Windows.Forms.MessageBox]::Show(
      "GitHub Copilot 正在运行,但没有开启中文注入所需的调试端口。`n`n需要重启它才能显示中文界面,是否现在重启?",
      '汉化 GitHub Copilot', 'YesNo', 'Question')
    if ($ans -ne 'Yes') { Log '已取消'; exit 0 }
    Get-Process github | Stop-Process -Force
    Start-Sleep -Seconds 3
    Log '已重启应用'
  }
}

if (-not (Get-Process github -ErrorAction SilentlyContinue)) {
  # --lang=zh-CN 让 WebView2 原生右键菜单(复制/粘贴/检查元素等)也显示中文
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port --lang=zh-CN"
  Start-Process -FilePath $appExe | Out-Null
  Log ("已用调试端口 " + $Port + " 启动应用")
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-DebugPort) { break }
  }
  if (-not (Test-DebugPort)) { Log '警告: 调试端口未就绪,守护进程会继续重试' }
}

Start-Daemon $nodeExe
Start-Watchdog
Start-Sleep -Seconds 2
if (Test-DebugPort) { Log '完成:中文界面已生效' } else { Log '调试端口不可用,请查看 logs\daemon.err.log' }
