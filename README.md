# GitHub Copilot 桌面版 · 简体中文补丁

> GitHub Copilot 的 Windows 桌面版**没有中文界面**(v1.7.0 的 `github.exe` 里 0 处 `zh-CN` 字串)。
> 这个项目用 **运行时注入** 把界面文案换成简体中文:不修改任何程序文件,不碰你的聊天内容和代码。

![汉化后的设置页](docs/screenshots/after-settings.png)

## 效果

| 汉化前 | 汉化后 |
| --- | --- |
| ![before](docs/screenshots/before-home.png) | ![after](docs/screenshots/after-customize.png) |

- **624 条**界面文案 + 中文日期格式
- 覆盖:侧边栏、首页输入区、会话视图、设置全部子页、自定义/插件市场、自动化、拉取请求、命令面板、各类对话框、空态提示
- 保留英文:插件市场长描述、主题名(Tokyo Night…)、模型名(Copilot Fusion…)、仓库/技能标识

## 快速开始

**要求**:Windows 10/11 · 已安装 GitHub Copilot 桌面版 · Node.js ≥ 22

```powershell
git clone https://github.com/<你的用户名>/github-copilot-desktop-zh.git
cd github-copilot-desktop-zh

# 生成快捷方式(仓库根目录 + 开机启动)
powershell -NoProfile -ExecutionPolicy Bypass -File .\src\install_autostart.ps1

# 之后双击仓库根目录的「启动 GitHub Copilot(中文).lnk」即可
```

不想用快捷方式,也可以手动启动:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\src\zh_start.ps1
```

启动器会自动:找到 `github.exe` → 带调试端口拉起应用 → 后台常驻注入进程 → 校验是否生效。

> **关于从原图标启动**:直接点 Copilot 原来的图标启动,因为没有开放调试端口,界面会先显示英文。
> 启动器会拉起一个**看门狗**常驻后台,检测到这种情况会**自动重启为汉化模式**(约 20~30 秒后界面变中文),
> 无需你手动干预。想立即生效,也可以再运行一次启动器。

## 工作原理

```
zh_start.ps1
  └─ 以 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 启动 github.exe
        └─ WebView2 内核开放 CDP(仅监听 127.0.0.1)
        ├─ watchdog.ps1 常驻看门狗:发现应用无调试端口就自动重启为汉化模式
              ▲
              │  CDP (WebSocket)
        inject.mjs --watch  ── 注入 translator.js
              │                     ├─ 词典精确匹配:DOM 文本 / placeholder / aria-label / title
              │                     ├─ MutationObserver 同步翻译 React 新渲染的节点
              │                     └─ Intl / Date 本地化:中文日期、数字格式
              └─ 每 1.2s 轮询补扫(窗口藏在托盘时 rAF 会被停、定时器会被限流)
```

几个关键取舍:

- **只替换完全匹配的界面字串**,聊天内容、代码块、输入框正文一律不碰;
- 页面重载、应用重启、词典文件变化时守护进程会自动重装(构建指纹不一致就整页重载);
- 使用 `127.0.0.1` 回环端口,不对外暴露。

## 目录结构

```
src/
  translator.js          页面内翻译层(词典匹配 / 属性翻译 / 日期本地化 / 观察器)
  inject.mjs             CDP 注入 + 守护(--watch)
  zh_start.ps1           启动器:探测应用与 Node、拉起应用与守护进程
  watchdog.ps1           常驻看门狗:任何方式启动都自动接管为汉化模式
  zh_start.cmd           无窗口调用 zh_start.ps1
  install_autostart.ps1  生成快捷方式 + 开机自启
dict/
  zh_dict.json           中文词典(656 条)
  extra.zh.json          你的补充词条(优先级更高,重新启动即生效)
tools/
  cdp.mjs                轻量 CDP 客户端(targets / eval / shot / scripts)
  walk.mjs               按步骤点界面并截图,便于巡检
  probe.js / probe_leftover.js  采集页面文案 / 找残留英文
docs/
  使用说明.md            详细说明(含卸载、限制)
  screenshots/
logs/                    运行时日志(git 忽略)
```

## 扩充词条

应用升级后新增的英文文案,自己补一下就行:

1. 编辑 `dict/extra.zh.json`,写 `"English": "中文"`(精确匹配,大小写敏感);
2. 重新运行启动器(或等守护进程检测到词典变化,约 1.2s~2s 自动重载页面);
3. 想找哪些没翻到,可以跑:

```powershell
# 需要应用已带调试端口启动
$env:CDP_PORT = '9333'
node tools/cdp.mjs shot preview/current.png
node tools/cdp.mjs evalfile tools/probe_leftover.js
```

## 常见问题

**Q:双击原图标后还是英文?**
A:汉化依赖调试端口。启动器拉起的看门狗会在约 20~30 秒内检测到并自动重启为汉化模式;
   想立刻生效就再跑一次启动器。

**Q:应用升级后变回英文?**
A:老词条仍生效,升级新增的文案需要补词条;启动器会自动整页重载让新词典生效。

**Q:会不会影响登录、账号、Copilot 用量?**
A:不会。只替换 WebView2 页面里的显示文字,不拦截请求,不改程序文件。

**Q:为什么第一次打开某个页面会闪一下英文?**
A:文字是渲染后即时替换的,通常 < 300ms。

**Q:支持 macOS / Linux?**
A:不支持。脚本和路径探测都是按 Windows + WebView2 写的。

## 卸载 / 还原

1. 删除 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\GitHub Copilot 中文.lnk`
2. 结束命令行中包含 `watchdog.ps1` 的 `powershell.exe` 进程(**先关这个**)
3. 结束命令行中包含 `inject.mjs` 的 `node.exe` 进程
4. 之后用原图标启动即为英文原版

本项目**没有修改 GitHub Copilot 的任何文件**,不需要"卸载"。

## 已知限制

- 极少处长句在源码里被拆成多个节点(例如"在系统托盘显示图标"),中文读起来略生硬;
- 翻译发生在渲染之后,理论上存在极短时间的英文闪现;
- 应用大版本更新可能改变前端结构,需要更新词典。

## 免责声明

本项目是非官方、非营利的个人汉化工具,**与 GitHub / Microsoft 无关**,也未获得其认可。
它只在本地运行时替换 WebView2 页面中已渲染的文字,不修改、不重新分发 GitHub Copilot 的任何二进制文件或源码。
使用前请自行确认不违反你所在地区的法律与 GitHub 服务条款;如官方提供中文界面或明确不允许此类做法,请停止使用本项目。

## License

[MIT](LICENSE)
