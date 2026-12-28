<div align="center">
  <img src="docs/logo.png" width="160" alt="Qwerty Learner Logo" />
  <h1>Qwerty Learner VSCode</h1>
  <p>为键盘工作者设计的单词记忆与肌肉记忆锻炼软件 · <strong>VS Code 极简摸🐟版</strong></p>
  <p>
    <a href="https://marketplace.visualstudio.com/items?itemName=kaiyi.qwerty-learner"><img src="https://vsmarketplacebadges.dev/version-short/kaiyi.qwerty-learner.svg?style=flat&amp;label=VS%20Marketplace&amp;color=6366f1" alt="VS Marketplace Version" /></a>
    <a href="https://open-vsx.org/extension/kaiyi/qwerty-learner"><img src="https://img.shields.io/open-vsx/v/kaiyi/qwerty-learner?style=flat&amp;label=Open%20VSX&amp;color=a855f7" alt="Open VSX Version" /></a>
    <a href="https://marketplace.visualstudio.com/items?itemName=kaiyi.qwerty-learner"><img src="https://vsmarketplacebadges.dev/installs-short/kaiyi.qwerty-learner.svg?style=flat&amp;label=Installs&amp;color=22c55e" alt="VS Marketplace Installs" /></a>
    <a href="https://marketplace.visualstudio.com/items?itemName=kaiyi.qwerty-learner"><img src="https://vsmarketplacebadges.dev/rating-short/kaiyi.qwerty-learner.svg?style=flat&amp;label=Rating&amp;color=f59e0b" alt="VS Marketplace Rating" /></a>
    <a href="https://github.com/RealKai42/qwerty-learner-vscode/stargazers"><img src="https://img.shields.io/github/stars/RealKai42/qwerty-learner-vscode?style=flat&amp;label=Stars&amp;color=eab308" alt="GitHub Stars" /></a>
    <a href="https://github.com/RealKai42/qwerty-learner-vscode/blob/master/LICENSE"><img src="https://img.shields.io/github/license/RealKai42/qwerty-learner-vscode?style=flat&amp;label=License&amp;color=64748b" alt="License" /></a>
    <a href="https://qwerty.kaiyi.cool/"><img src="https://img.shields.io/badge/Web-qwerty.kaiyi.cool-0ea5e9?style=flat" alt="Web Version" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/Screenshot.png" alt="Status Bar Preview" />
</div>

## ✨ 为什么用它？

不切窗口、不开网页、不占编辑区——在 VS Code 底部状态栏里随手敲几个单词，按一下快捷键瞬间切回写代码。

- **🎯 极简状态栏摸鱼**：所有练习信息紧凑呈现在左下角状态栏；鼠标悬停单词即可弹出详情卡片，查看**完整词性释义、双语例句（覆盖单词与高频短语）、高频搭配与记忆技巧**（默写模式下自动防剧透）。
- **🫥 无痕按键拦截**：开启练习时动态拦截 `type` 命令——**不修改当前代码文件、不出现未保存小红点、不污染 `Ctrl+Z` 撤销栈**，并完整兼容 `.ipynb` Notebook；检测到 VSCodeVim 等插件时自动降级兼容。日语罗马字练习同时兼容黑本式（`shi`/`tsu`/`chi`）、训令式（`si`/`tu`/`ti`）与 `nn` 混打。
- **📚 同步主站 633 本词库**：内置 CET-4 离线开箱即用，全量目录共 **633 本词典**（含四六级、考研、雅思、托福、高频短语、多邻国、AI/全栈技术词汇、新教材、编程 API、日语/德语等），其余词典按需在线拉取并本地缓存；同时支持加载自己的本地 `.json` 词库。
- **🔊 零崩溃跨平台发音**：无原生 `.node` 二进制依赖，原生支持 Windows / macOS（Apple Silicon & Intel）/ Linux / **Remote SSH / WSL**，支持英/美/日/德等多语种发音与本地音频缓存。
- **🧠 进度持久化 + 错词本复习**：每本词典独立保存进度；自动按错误次数记录错词，可一键打开 Markdown 错词本或直接进入「错词本复习」模式。

<div align="center">
  <img src="docs/typing.gif" alt="Typing Demo" />
</div>

---

## 🚀 3 步快速上手

1. **安装插件**：
   - **VS Code**：在扩展商店搜索 `Qwerty Learner` 安装，或访问 [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=kaiyi.qwerty-learner)；
   - **Cursor / Windsurf / Trae / Antigravity / VSCodium 等**：在扩展商店搜索 `Qwerty Learner` 安装，或访问 [Open VSX Registry](https://open-vsx.org/extension/kaiyi/qwerty-learner)。
2. **一键启动**：在任意编辑器窗口按 **`Ctrl + Shift + Q`（macOS）** 或 **`Shift + Alt + Q`（Windows/Linux）** 启动/暂停练习（建议切换至英文输入法）。
3. **切换词典 / 章节**：按 `Cmd/Ctrl + Shift + P` 打开命令面板，输入 `Qwerty` 即可选择词典（支持中文名、英文名及「红宝书」「多邻国」「雅思」等别名搜索）。

> 💡 想要文章练习、完整统计面板或移动端支持？欢迎访问网页完整版：**[qwerty.kaiyi.cool](https://qwerty.kaiyi.cool/)**

---

## 🖱️ 状态栏交互一览

状态栏从左到右依次为：

| 区域 | 点击操作 | 悬停 / 显示说明 |
| :--- | :--- | :--- |
| `CET-4 chp.1 1/20` | 隐藏 / 显示词典名称 | 展示当前词典进度与模式图标；悬停查看词典名称与简介 |
| `explosive` | 复制当前单词到剪贴板 | 悬停查看**完整音标、词性释义、双语例句、常用搭配、记忆技巧与错词次数**（默写模式下隐藏拼写防剧透） |
| 输入区（默写模式下显示 `---`） | 仅作展示（无点击操作） | 实时回显已输入字符；输错时高亮变色并延迟清空 |
| `🔊 /ɪk'splosɪv/` | 重新播放单词发音 | 悬停显示发音与音标显隐快捷键提示 |
| `adj. 爆炸的...` | 隐藏 / 显示中文释义 | 悬停显示显隐释义快捷键提示 |
| `<` / `>` | 切换上一个 / 下一个单词 | 悬停显示切词快捷键提示 |

---

## ⌨️ 快捷键速查

除启停快捷键外，其余快捷键**仅在已开启练习时生效**；暂停后全部释放。进入只读模式后，文字输入与方向键（`←` / `→` / `↑` / `↓`）会立即交还给编辑器，方便边看单词边写代码（全部命令均可在 VS Code 快捷键面板自定义）：

| 功能 | Windows / Linux | macOS | 生效条件 |
| :--- | :--- | :--- | :--- |
| 启动 / 暂停练习 | `Shift + Alt + Q` | `Ctrl + Shift + Q` | 编辑器聚焦 |
| 上一个 / 下一个单词 | `←` / `→` | `←` / `→` | 练习中且非只读 |
| 复制当前单词 | `↑` | `↑` | 练习中且非只读 |
| 重新播放发音 | `↓` | `↓` | 练习中且非只读 |
| 上一章 / 下一章 | `Alt + ←` / `Alt + →` | `Ctrl + Alt + ←` / `Ctrl + Alt + →` | 练习中 |
| 显隐单词（默写模式） | `Alt + V` | `Ctrl + Alt + V` | 练习中 |
| 显隐中文释义 | `Alt + T` | `Ctrl + Alt + T` | 练习中 |
| 显隐音标 | `Alt + P` | `Ctrl + Alt + P` | 练习中 |
| 章节循环模式 | `Shift + Alt + C` | `Ctrl + Shift + C` | 练习中 |

---

## 🎛️ 常用命令（命令面板搜索 `Qwerty Learner`）

- **切换与导航**：`Change Dictionary`、`Change Chapter`、`Previous/Next Chapter`、`Previous/Next Word`
- **学习模式**：`Toggle Word Visibility`（默写）、`Toggle Read-Only Mode`（只读自动换词）、`Toggle Random Word Order`（章节内随机）、`Toggle Chapter Cycle Mode`（章节循环）
- **错词本**：`Open Wrong Words Book`（打开 Markdown 错词本）、`Practice Wrong Words`（开启错词复习）、`Clear Wrong Words Book`（清空错词本）
- **缓存管理**：`Refresh Current Dictionary Cache`（强制拉取最新词典）、`Clear Cache`（清空词典/例句/音频缓存）

---

## ⚙️ 配置说明（设置面板搜索 `qwerty-learner`）

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `qwerty-learner.inputMode` | `"auto"` | 输入拦截模式：`auto`（优先无痕 `type`，遇 Vim 冲突自动降级）/ `typeCommand` / `documentEdit` |
| `qwerty-learner.keySound` | `true` | 是否开启打字按键音效 |
| `qwerty-learner.voiceType` | `"us"` | 英语发音口音（`us` / `uk` / `close`；日语/德语等词典自动匹配对应语种） |
| `qwerty-learner.phonetic` | `"us"` | 状态栏音标显示（`us` / `uk` / `close`） |
| `qwerty-learner.showTranslation` | `true` | 是否默认显示中文释义 |
| `qwerty-learner.showExampleInTooltip` | `true` | 鼠标悬停状态栏单词时，是否加载并显示例句、常用搭配与记忆技巧 |
| `qwerty-learner.chapterLength` | `20` | 每章包含的单词数量（1–200） |
| `qwerty-learner.wordExerciseTime` | `1` | 每个单词的重复练习次数 |
| `qwerty-learner.highlightWrongColor` | `"#EE3D11"` | 输入错误时状态栏输入区域的高亮颜色 |
| `qwerty-learner.highlightWrongDelay` | `400` | 输入错误后清空输入的延迟时间（毫秒） |
| `qwerty-learner.readOnlyInterval` | `5000` | 只读模式下单词自动切换间隔（毫秒） |
| `qwerty-learner.random` | `false` | 是否章节内随机顺序给词 |
| `qwerty-learner.chapterCycle` | `false` | 是否默认开启章节循环 |
| `qwerty-learner.ignoreCase` | `false` | 比对输入时是否忽略大小写 |
| `qwerty-learner.placeholder` | `"-"` | 默写模式下未输入字符的占位符（`_` / `*` / `-` / 空） |
| `qwerty-learner.customDictPaths` | `[]` | 本地自定义 `.json` 词典文件或文件夹路径列表 |
| `qwerty-learner.dictSources` | 三级官方源 | 在线拉取词典的基础 URL 列表（按顺序自动兜底） |
| `qwerty-learner.exampleSources` | jsDelivr + GitHub Raw | 在线拉取例句与记忆搭配的基础 URL 列表（按顺序自动兜底） |
| `qwerty-learner.audioCacheLimitMB` | `50` | 本地发音 MP3 缓存上限（MB） |

### 导入本地自定义词库

在设置 `qwerty-learner.customDictPaths` 中填入 `.json` 文件或文件夹的绝对路径（支持 `~/` 缩写），即可在 `Change Dictionary` 中看到自己的词库。JSON 词条格式与网页版兼容（当前默认按英语发音）：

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

---

## ❓ 常见问题（FAQ）

- **装了 VSCodeVim / Neovim 插件能用吗？**  
  可以。`inputMode` 默认为 `auto`，检测到 `type` 命令被占用时会自动降级为文档编辑兼容模式（`documentEdit`）。需要注意：在 Vim 插件下需处于 **Insert 模式** 输入，且降级模式会短暂写入并删除字符，可能影响当前文件的修改标记与撤销栈。
- **在 Remote SSH / WSL / Dev Container 里有声音吗？**  
  有。插件声明为 UI 扩展（`extensionKind: ["ui"]`），发音与按键音都在本地电脑直接播放。
- **断网/离线环境能用吗？**  
  默认 CET-4 已内置离线可用；其他词典、例句及听过的发音一旦拉取过就会缓存在本地，后续断网也能正常练习与播放。
- **如何彻底重置或释放缓存？**  
  命令面板执行 `Qwerty Learner: Clear Cache` 即可一键清空下载的词典、例句与音频缓存（不会删除你的学习进度和错词本）。

---

## ❤️ 支持与开源

本项目是 [Qwerty Learner](https://github.com/RealKai42/qwerty-learner) 生态的官方 VS Code 插件。如果它帮你在日常开发中顺手记住了更多单词，欢迎给仓库点个 Star（查看 [Star History](https://star-history.com/#RealKai42/qwerty-learner-vscode&Date)），或前往 [qwerty.kaiyi.cool](https://qwerty.kaiyi.cool/) 支持开源持续维护。
