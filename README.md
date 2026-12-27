<div align=center>
<img src="docs/logo.png" width="180px"/>
</div>

<h1 align="center">
  Qwerty Learner VSCode
</h1>

<p align="center">
  为键盘工作者设计的单词记忆与英语肌肉记忆锻炼软件 · VSCode 极简摸🐟版
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=Kaiyi.qwerty-learner"><img src="https://img.shields.io/visual-studio-marketplace/v/Kaiyi.qwerty-learner?label=VS%20Code%20Marketplace" alt="VS Code Marketplace"></a>
  <a href="https://open-vsx.org/extension/Kaiyi/qwerty-learner"><img src="https://img.shields.io/open-vsx/v/Kaiyi/qwerty-learner?label=Open%20VSX" alt="Open VSX"></a>
  <a href="https://github.com/RealKai42/qwerty-learner-vscode/blob/master/LICENSE"><img src="https://img.shields.io/github/license/RealKai42/qwerty-learner-vscode" alt="License"></a>
  <a href="https://qwerty.kaiyi.cool/"><img src="https://img.shields.io/badge/Web%20Version-qwerty.kaiyi.cool-blue" alt="Web Version"></a>
</p>

<div align=center>
<img src="docs/Screenshot.png"/>
</div>

## 💡 演示

<div align=center>
<img src="docs/typing.gif"/>
</div>

## 📸 安装

- **VS Code**：[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=Kaiyi.qwerty-learner)
- **Cursor / Windsurf / Trae / Antigravity / VSCodium**：[Open VSX Registry](https://open-vsx.org/extension/Kaiyi/qwerty-learner)
- **网页完整版**：[qwerty.kaiyi.cool](https://qwerty.kaiyi.cool/)（支持完整例句、文章练习、数据统计与社区赞赏）

## ✨ v0.4 核心特性

- **极简摸鱼状态栏**：全部信息紧凑展示在编辑器底部状态栏，鼠标悬停单词可查看完整释义、音标与错词次数。
- **无痕按键拦截**：默认在启动练习时动态拦截 VS Code `type` 命令——**不修改当前文件、不产生未保存星号、不污染 `Ctrl+Z` 撤销栈**，并完整兼容 `.ipynb` Notebook；若与 VSCodeVim 等插件冲突将自动平滑降级。
- **同步主站 620+ 词库（按需拉取 + 离线缓存）**：涵盖四六级、考研、雅思、托福、多邻国、新课本、编程 API、日语/德语等全量词典，含完整词性标注；按需下载并本地缓存，同时支持导入本地自定义 `.json` 词库。
- **零崩溃跨平台发音与按键音**：彻底移除原生 `.node` 二进制依赖，原生适配 Windows / macOS (Apple Silicon & Intel) / Linux / Remote SSH / WSL，支持英语/日语/德语等多语种发音与本地 MP3 音频缓存。
- **按词典独立记进度 + 错词本复习**：每本词典独立保存进度；自动记录输错单词并支持查看错词本与一键开启「错词复习模式」。

## ⌨️ 快捷键

除启停快捷键外，以下快捷键仅在**已启动 Qwerty Learner 练习时**生效，绝不干扰日常写代码（所有命令均可于 VS Code 快捷键设置中自定义）：

| 功能 | Windows / Linux | macOS |
| :--- | :--- | :--- |
| 启动 / 暂停练习 | `Shift + Alt + Q` | `Ctrl + Shift + Q` |
| 上一个 / 下一个单词 | `←` / `→` | `←` / `→` |
| 复制当前单词 | `↑` | `↑` |
| 重新播放发音 | `↓` | `↓` |
| 上一章 / 下一章 | `Alt + ←` / `Alt + →` | `Ctrl + Alt + ←` / `Ctrl + Alt + →` |
| 显隐单词（默写模式） | `Alt + V` | `Ctrl + Alt + V` |
| 显隐中文释义 | `Alt + T` | `Ctrl + Alt + T` |
| 显隐音标 | `Alt + P` | `Ctrl + Alt + P` |
| 章节循环模式 | `Shift + Alt + C` | `Ctrl + Shift + C` |

## 🎛 常用命令

打开命令面板（Mac `Cmd + Shift + P` / Win `Ctrl + Shift + P`），输入 `Qwerty` 即可看到全部命令：

- `Qwerty Learner: Start / Pause` — 启动或暂停练习
- `Qwerty Learner: Change Dictionary` — 切换词典（支持中文名、英文名与常见别名如「红宝书」「多邻国」「雅思」检索）
- `Qwerty Learner: Change Chapter` — 切换章节
- `Qwerty Learner: Toggle Word Visibility (Dictation Mode)` — 开启/关闭默写模式
- `Qwerty Learner: Toggle Read-Only Mode` — 只读模式（定时自动换词，不影响正常写代码）
- `Qwerty Learner: Toggle Random Word Order` — 章节内随机给词
- `Qwerty Learner: Open Wrong Words Book` — 打开 Markdown 错词本
- `Qwerty Learner: Practice Wrong Words` — 进入错词复习模式
- `Qwerty Learner: Refresh Current Dictionary Cache` / `Clear Downloaded Dictionaries & Audio Cache` — 刷新或清理本地缓存

## ⚙️ 常用配置

在 VS Code 设置中搜索 `qwerty-learner` 即可调整：

- `qwerty-learner.inputMode`：按键拦截模式（`auto` / `typeCommand` / `documentEdit`，默认 `auto`）
- `qwerty-learner.keySound`：是否开启键盘音（默认 `true`）
- `qwerty-learner.voiceType`：英语口音（`us` / `uk` / `close`，非英语词典自动匹配对应语种）
- `qwerty-learner.phonetic`：状态栏音标（`us` / `uk` / `close`）
- `qwerty-learner.showTranslation`：是否默认显示释义（默认 `true`）
- `qwerty-learner.chapterLength`：每章单词数（默认 `20`）
- `qwerty-learner.wordExerciseTime`：每个单词重复练习次数（默认 `1`）
- `qwerty-learner.random`：是否章节内随机给词（默认 `false`）
- `qwerty-learner.chapterCycle`：是否章节循环（默认 `false`）
- `qwerty-learner.ignoreCase`：比对输入时是否忽略大小写（默认 `false`）
- `qwerty-learner.customDictPaths`：本地自定义 `.json` 词典文件或目录路径列表
- `qwerty-learner.dictSources`：在线拉取词典的镜像源列表（按顺序自动兜底）

### 自定义本地词库格式

本地 `.json` 文件遵循与 [Qwerty Learner](https://github.com/RealKai42/qwerty-learner) 一致的格式：

```json
[
  {
    "name": "ephemeral",
    "trans": ["adj. 短暂的；朝生暮死的"],
    "usphone": "ɪ'femərəl",
    "ukphone": "ɪ'femərəl"
  }
]
```

## ❤️ 支持项目

如果 Qwerty Learner 对你的工作和学习有帮助，欢迎给仓库点个 Star，或前往 [qwerty.kaiyi.cool](https://qwerty.kaiyi.cool/) 了解更多与支持开源维护。

## 🌟 Stargazers over time

[![Stargazers over time](https://starchart.cc/RealKai42/qwerty-learner-vscode)](https://starchart.cc/RealKai42/qwerty-learner-vscode)
