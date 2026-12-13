# 安装「以中文界面启动 GitHub Copilot」的快捷方式
#
# 做两件事:
#   1. 在仓库根目录生成「启动 GitHub Copilot(中文).lnk」
#   2. 在 Windows 启动文件夹登记开机自启(可随时删除)
$ErrorActionPreference = 'Stop'

$srcDir = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $srcDir
$target = Join-Path $srcDir 'zh_start.ps1'
if (-not (Test-Path $target)) { throw "找不到 $target" }

# 探测应用图标
$icon = $null
foreach ($r in @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {
  if (-not (Test-Path $r)) { continue }
  Get-ChildItem $r -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if (-not $icon -and $p -and $p.DisplayName -eq 'GitHub Copilot' -and $p.InstallLocation) {
      $exe = Join-Path ($p.InstallLocation.Trim('"')) 'github.exe'
      if (Test-Path -LiteralPath $exe) { $icon = $exe + ',0' }
    }
  }
}

$ws = New-Object -ComObject WScript.Shell

function New-Launcher([string]$path) {
  $sc = $ws.CreateShortcut($path)
  $sc.TargetPath = 'powershell.exe'
  $sc.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $target + '"'
  $sc.WorkingDirectory = $root
  $sc.WindowStyle = 7
  if ($icon) { $sc.IconLocation = $icon }
  $sc.Description = '以中文界面启动 GitHub Copilot'
  $sc.Save()
  Write-Host ('已创建: ' + $path)
}

New-Launcher (Join-Path $root '启动 GitHub Copilot(中文).lnk')
New-Launcher (Join-Path ([Environment]::GetFolderPath('Startup')) 'GitHub Copilot 中文.lnk')

Write-Host ''
Write-Host '提示:如果 GitHub Copilot 自带的「开机启动」是开启的,它会先以英文启动,'
Write-Host '      与这里的启动项冲突。建议在应用设置里关掉它,改用本启动项。'
