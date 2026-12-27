# Change Log

All notable changes to the **Qwerty Learner** VS Code extension are documented in this file.

## [0.4.0] - 2026-12-27

### Highlights & Architecture
- **Zero-crash cross-platform audio engine**: Removed 21 MB of legacy native `rodio/*.node` binaries and `node-wav-player`. Replaced with an isolated cross-platform audio player (persistent PowerShell worker on Windows, native `afplay` on macOS, auto-detected system player on Linux) plus LRU local MP3 caching and next-word preloading. Fixes Extension Host crashes (`#38`, `#55`, `#76`), 100% CPU freezes (`#90`, `#51`), Linux GLIBC errors (`#82`, `#41`), Youdao rate limiting (`#60`), and missing audio (`#66`).
- **Remote SSH / WSL / DevContainer support**: Declared `"extensionKind": ["ui"]` so audio and UI always run locally (`#33`).
- **Seamless typing interception**: Dynamically registers VS Code's `type` command only while practicing — zero file modifications, zero dirty state, zero undo stack pollution (`#58`, `#54`), with automatic graceful fallback when coexisting with Vim plugins. Also fixes `.ipynb` Notebook compatibility (`#85`).
- **On-demand 620+ dictionary catalog synced with Qwerty Learner Web**: Reduced VSIX size from ~30 MB to under 1 MB by bundling only default CET-4 offline and downloading all 620+ dictionaries on demand with multi-CDN fallback and offline caching. Includes POS tags (`#91`, `#59`), Duolingo dicts (`#88`), Japanese/German dicts (`#84`), and dictionary typo fixes (`#72`).
- **Custom local dictionaries**: Added `qwerty-learner.customDictPaths` for loading local `.json` files or folders (`#87`, `#49`).

### Features & Bug Fixes
- **Active-only keyboard shortcuts**: Added `←`/`→` prev/next word, `↑` copy word, `↓` replay pronunciation, `Alt+←`/`Alt+→` prev/next chapter, and `Alt+V`/`Alt+T`/`Alt+P` visibility toggles (`#74`, `#86`, `#47`, `#21`).
- **Per-dictionary progress & Wrong Words Book**: Independently persists chapter/word progress per dictionary, records mistakes in `globalStorageUri/wrong-words.json`, supports viewing a formatted Markdown wrong-words sheet, and adds **Practice Wrong Words** mode (`#81`).
- **Japanese notation & status bar rendering**: Renders Japanese kanji/kana `notation` cleanly alongside translations (`#79`) and strips newlines in translations to fix status bar misalignment (`#56`).
- **State & config fixes**: Fixed inverted default translation visibility, resiliently handles non-array/null `trans` entries, honors hot-reload of `chapterLength`/`random`/`chapterCycle`/`phonetic`, and adds `Toggle Random Word Order` command (`#89`).
- **Automation**: Upgraded to TypeScript 5, esbuild, ESLint 9, Vitest, and added GitHub Actions CI + automated release workflows for VS Code Marketplace, Open VSX, and GitHub Releases.

## [0.3.9] - 2023-11-02

- Previous legacy release.
