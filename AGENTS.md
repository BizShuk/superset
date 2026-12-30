# Superset 專案說明 (Project Notes)

Superset 是 VS Code 擴充功能，提供終端機活動偵測與高亮、TODO / 專案 / 網路面板，以及 Markdown `tree` 與 `README.todo` 預覽。對外功能、安裝與使用方式見 [`README.md`](README.md)；本檔只保留維護所需的技術脈絡與入口。

- 進行中、尚未實作的設計放在 [`plans/`](plans/)。
- 已實作的現行設計與仍需維持的問題解法放在 [`docs/specs/`](docs/specs/)。
- Superset 全專案術語、VS Code UI 名稱與各 feature domain 用語以 [`docs/terminology.md`](docs/terminology.md) 為準。
- 每次變更都依 semantic versioning (`major` / `minor` / `patch`) 更新 `package.json` 的 package version。

## 與根 `CLAUDE.md` 的關係

本專案是 `vscode-plugin-experiment` 的 git submodule，位於其 `superset/` 目錄。

- 根 `../CLAUDE.md`：跨專案方向與聚合層指令。
- 本檔：Superset 專屬建置指令、目前架構與不可破壞的契約。

兩者不重複記錄建置細節；業務範圍變更時同步更新 [`README.md`](README.md)，結構或關鍵決策變更時同步更新本檔。

## 常用指令 (Commands)

從 `superset/` 根目錄執行：

| 動作                                                          | 指令                                                              |
| ------------------------------------------------------------- | ----------------------------------------------------------------- |
| 依 lockfile 安裝相依套件                                      | `pnpm install --frozen-lockfile`                                  |
| 清理、編譯、打包並驗證 VSIX                                   | `pnpm run build`                                                   |
| 邊改邊編譯                                                    | `pnpm run dev`                                                     |
| 跑單元測試                                                    | `pnpm test`                                                        |
| 持續跑測試                                                    | `pnpm run test:watch`                                              |
| 單獨打包 `.vsix`                                              | `pnpm run build:vsix`                                              |
| 重新建置並以 `$OVSX_API_TOKEN` 發佈 VSIX 到 Open VSX（`deploy` → `deploy:ovsx`） | `pnpm run deploy`                                                  |
| 下載最新 GitHub Release 的 `superset.vsix` 並安裝到 VS Code | `pnpm run install:remote`                                          |
| 重新建置並把本地 `./superset-*.vsix` 安裝到 VS Code         | `pnpm run install`                                                |
| 安裝終端機預覽工具 `kitten`、`mermaid-ascii`、`mmdc` 到 `~/.local`，缺少 `magick` 時以 Homebrew 安裝 | `npm run install:dependencies` |
| 產生 Sessions 面板假資料                                      | `./scripts/seed-sessions.sh`（`-l` 只列出、`-c` 清除、`-h` 說明） |

執行環境以 `package.json#engines` 為準：VS Code `^1.93.0`、Node.js `>=20.0.0`。現行設計與相容性問題集中於 [`docs/specs/2026-08-06-summary.md`](docs/specs/2026-08-06-summary.md)。

## 架構速覽 (Architecture)

`src/extension.ts` 是 declarative composition root。它建立 active `PluginManager`、Tree View registry、diagnostic channel 與 native terminal capability，透過單一 `PluginContext` 注入所有 plugin；root `deactivate()` 反向停用 plugin 並釋放 root-owned resource。`PluginManager` 負責生命週期、錯誤隔離、disposable、reset handler、runtime diagnostics 與 Markdown extension 組合。Activation 不得主動 focus 或 reveal 任何 View —— 視窗開啟時保留 VS Code 自己恢復的 layout。

| 模組                     | 職責                                                                                                                   | 主要入口                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `src/plugin/`            | Plugin lifecycle、context、TreeView registry、visibility boundary                                                      | `PluginManager`                 |
| `src/diagnostics/`       | Runtime metric keys 與 diagnostics Markdown renderer                                                                   | `renderDiagnosticsMarkdown`     |
| `src/terminals/`         | 終端機面板、高亮、群組、activity 偵測、原生 terminal 開啟                                                              | `terminalsPlugin`               |
| `src/mermaid/`           | Mermaid preview command（detection 已移除）                                                                            | `registerMermaidPreviewCommand` |
| `src/mdns/`              | mDNS 服務發現與細節                                                                                                    | `mdnsPlugin`                    |
| `src/topology/`          | 網路拓撲掃描與 tree 轉換                                                                                               | `topologyPlugin`                |
| `src/sessions/`          | Agent session 清單與 summary markdown(讀 `sessiond` JSONL)                                                             | `sessionsPlugin`                |
| `src/todo/`              | 當前 workspace 遞迴掃描的 `README.todo` 與 plans（含 workspace store / tree provider）                                 | `todoPlugin`                    |
| `src/git/`               | Explorer GitHub URL、內建 Source Control 的 Stage All 按鈕                                                                                                    | `gitPlugin`                     |
| `src/diskUsage/`         | 第一個 workspace volume 的 disk capacity Status Bar 顯示與週期刷新                                                     | `diskUsagePlugin`               |
| `src/cliLauncher/`       | 獨立「CLI」container：`Repo` 掃描與 agent terminals；`Change` 提供 grouped status、staging actions 與 Diff Editor | `cliLauncherPlugin`             |
| `src/installCommands.ts` | Offline License template install command                                                                               | `registerInstallCommands`       |
| `src/treePreview/`       | Markdown `tree` fence 渲染                                                                                             | `treePreviewPlugin`             |
| `src/todoPreview/`       | `README.todo` 預覽重組、CSS 互動與 Secondary Side Bar 唯讀預覽面板                                                    | `todoPreviewPlugin`             |
| `src/htmlPreview/`       | HTML 檔案 Webview 即時預覽、捲動同步、鎖定與 CSP 安全設定                                                              | `htmlPreviewPlugin`             |
| `src/jsonlPreview/`      | `.jsonl` / `.ndjson` 唯讀排版預覽與分頁載入                                                                            | `jsonlPreviewPlugin`            |
| `src/npmScripts/`        | 第一個 workspace folder `package.json` scripts 掃描、editor terminal 執行／停止與狀態追蹤                             | `npmScriptsPlugin`              |
| `src/problems/`          | 複製 Problems panel 的 diagnostics 清單（不含 panel 不顯示的 Hint）                                                    | `problemsPlugin`                |

目前 module 行為、資料流與已遇到的問題集中於 [`docs/specs/2026-08-06-summary.md`](docs/specs/2026-08-06-summary.md)。

## 維護契約 (Invariants)

- Feature 直接放在 `src/<feature>/`；domain types 留在 feature 內，共用 framework contracts 放在 `src/plugin/`。
- `treePreview`、`todoPreview` 是 Markdown contributor，不是 TreeView `register()` feature；hook 順序由 `src/extension.ts` 決定。
- 所有 feature 一律直接接受 `PluginContext`；不得重建 `FeatureContext`、legacy adapter 或 module-level cross-feature getter/setter。Disposable、reset handler、Tree View registration 與 diagnostics provider 都由 `PluginManager` 依 plugin owner 管理。
- 根 `deactivate()` 必須 await `PluginManager.deactivateAll()`，再 dispose diagnostic channel。`PluginContext.registerDisposable()` 寫入的是 manager-owned pool，不是 VS Code 的 `ExtensionContext.subscriptions`，不得假設 host 會自動釋放；啟用失敗也必須立即清掉該 plugin 已註冊的部分資源與 diagnostics provider。長週期 maintenance timer 仍須 `unref()`，但 `unref()` 只是防線，不能取代 teardown。
- `Superset: Reset Caches` 清除 workspace cache 後必須 await `PluginContext.resetAll()`；feature reset 只能透過 `registerResetHandler()` 註冊。`Superset: Show Diagnostics` 只讀 live provider，不得使用 placeholder count；單一 provider 失敗必須 fail-soft 並保留其他 plugin snapshot。
- TODO link parsing 與 copy formatting 的唯一 source of truth 是 `src/todoEngine/linkUtils.ts`，TODO 面板與 Markdown 預覽不另建副本。
- Terminal 一律由 VS Code 擁有。Superset 不持有 pseudoterminal、不 wrap、不替換、不重建既有 terminal；唯一開 terminal 的地方是 `src/terminals/nativeTerminal.ts#createNativeTerminal`（`vscode.window.createTerminal`），composition root 將它注入 `PluginContext.createTerminal`，面板命令、install/Git/mDNS actions 與 CLI Launcher 都走此 capability，不得在其他 call site 直接呼叫 `vscode.window.createTerminal`。`createNativeTerminal` 的選用 `options.location` 只服務 CLI Launcher 的 editor-area 分頁需求；不傳時產生的 creation options 必須與原本的 panel 預設完全一致。
- `TerminalRegistry` 是終端機狀態來源；`markUnseen` 必須保持 idempotent。`onDidOpenTerminal` 只做 `registry.add`，唯一排除條件是 `terminalFilter.ts#shouldTrackTerminal`（agent-owned 名稱），不得再依 creation options 分流。
- Tree View visibility 一律由 `src/plugin/viewVisibility.ts#registerViewVisibility` 接線並解構 event 的 `visible` boolean。UI-only polling / watcher 必須隨 View visibility 啟停；terminal activity source `A` / `B` 與 registry subscriptions 不屬於 UI-only work，不得因面板隱藏而停止。
- Activity 偵測的預設路徑是`零位元組`的來源 `A`（`processActivitySource`，進程樹輪詢）與 `B`（`shellIntegrationActivitySource`，execution start/end edge）。來源 `B` 不得呼叫 `execution.read()`；讀取位元組的 `OutputWatcher` 只在 `superset.terminals.legacyOutputWatcher` 開啟時建立。抑制政策（不在 registry / 正在 focus / 最近 focus / 已是 unseen）只能存在於 `ActivityCoordinator` 一處，不得再複製回各來源。
- 診斷日誌只在 `seen → unseen` 真的翻轉時輸出。被抑制的路徑是熱路徑，逐事件記錄會讓 OutputChannel 自己變成 EH 主執行緒的效能問題；Shell Integration reason 與 legacy `OutputWatcher` 日誌不得包含 command text 或 output payload，只能保留 lifecycle edge、exit code 與 byte count。
- 來源 `A` 每個 poll 只跑`一次` `ps`（供所有 terminal 共用），下一 tick 只在當前 tick settle 後排程，且 timer 必須 `unref()`。判定用累積 CPU 時間（`ps -o time=`）的 delta 而非 `%cpu`，並排除 shell 自身的 CPU —— 互動式 shell 光是重繪 prompt 就會累積，計入會讓每個閒置 terminal 看起來都在忙。
- 來源 `A` 的輪詢間隔固定 `30` 秒（`DEFAULT_POLL_INTERVAL_MS`）。這是 extension 唯一與使用行為無關、永遠在跑的成本：每 tick 一次掃全機 process table 的 `ps`，每個視窗各付一份，1 Hz 等於一天八萬多次 fork，足以讓 CPU 進不了 idle。不得為了「即時感」調回秒級 —— 一般命令的 edge 由來源 `B` 即時回報，只有全螢幕 TUI 的持續工作需要等下一 tick。CPU 判定門檻必須跟著間隔等比例縮放（`cpuThresholdFor`，輪詢視窗的 `1%`，下限為 `ps` 的 `10ms` 解析度）；沿用固定值會讓只是重繪的閒置 TUI 每輪都越過門檻。
- Extension 不得引入 native pseudoterminal binding（`node-pty`、`@homebridge/node-pty-prebuilt-multiarch` 或任何 fork）。`scripts/verify-vsix.sh` 必須拒絕含有這些套件的 VSIX —— 它們會把 per-platform prebuild、executable bit 與 rebuild 失敗模式帶回打包流程。
- 套件管理器固定為 pnpm（`package.json#packageManager`，唯一 lockfile 是 `pnpm-lock.yaml`）。`pnpm run clean` 必須先移除 generated `out/`，避免已刪 source 的 stale JavaScript 進入 VSIX。`pnpm run build` 必須以 `pnpm install --frozen-lockfile --ignore-scripts` 依 lockfile 重建 dependency tree，`tsc --noEmit` 只做型別檢查，再由 esbuild 把所有 runtime dependency bundle 進單一 `out/extension.js`（`vscode` 為 external），最後以 manifest 中 exact-pinned 的 `@vscode/vsce` 執行 `vsce package --no-dependencies`，不得以未固定版本的 `npx` 下載打包器 —— vsce 的相依偵測只懂 npm 的 `list --production`，在 pnpm 的 symlink layout 下會漏掉 runtime dependency，VSIX 啟用時報 `Cannot find module`。`install` script 是 `pnpm run install` 的本機安裝入口（build 後裝進 VS Code）；pnpm 會在 `pnpm install` 時把它當 root lifecycle hook 執行，因此 `build` 內的安裝步驟必須保留 `--ignore-scripts` 斷開遞迴，CI 只跑 `pnpm run build`、不跑裸 `pnpm install`。`.vscodeignore` 排除整個 `node_modules` 與 workspace metadata，但必須保留 `pkg/resources/`；`scripts/verify-vsix.sh` 必須拒絕含有 `extension/node_modules/` 或 bundle 內缺少 `multicast-dns` 的 VSIX，並拒絕沒有對應 `src/*.ts` 的 packaged `out/*.js`。
- `spawnRunTerminal` 送出的是 `sendText(cmdline)`，不得補 `\r`：那是舊 PTY `handleInput` 的原始按鍵位元組語意，原生 terminal 會讀成第二次 Enter。
- CLI Launcher 的唯一資料來源是 `superset.cliLauncher.*` settings（`scope: application`、寫入 Global），不得引入 `globalState` 副本；掃描深度固定兩層且 root 本身不是節點。掃描讀取失敗一律回空陣列，一個打錯的 root 不得讓面板變成錯誤畫面。`entries` 與 `hidden` 的 Regex 一律使用 `{regex, flags?}`，同時比對 normalized absolute 與 `~/...` path；invalid pattern fail-soft 忽略。`entries` Regex 只展開兩層 scan candidates，不得引入無界 traversal；explicit literal entry 優先，`hidden` 則優先於 scan-derived Dynamic Entry。預設 repository 與 explicit entry 都必須能移除：literal 釘選列走 `entries`，掃描列與 Dynamic Entry 寫進 `superset.cliLauncher.hidden`（命中自己或任一祖先都不列出，且 `Restore Hidden Paths` 必須同時能還原 literal 與 Regex rule）。移除只改 settings，不得碰磁碟上的資料夾。
- CLI Launcher 送進 terminal 的每一行都自帶 `cd '<path>'`，路徑一律以 POSIX single quote 包裝；terminal 重用以 `(path, agent)` 為 key，不比對顯示名稱（label 取 basename 會撞名）。一個 key 可以同時擁有多個 live terminal：非空命令在 delivery 前標記 `pending`，只有配對的 `onDidStartTerminalShellExecution` → `onDidEndTerminalShellExecution` 才解除 busy；busy 期間一律開新 terminal，且不得 overwrite 舊 tracking record 或把命令送進正在跑的 agent TUI stdin。
- CLI Launcher 的 `Filter Paths` 必須先 focus `superset.cliLauncher.paths`，再開啟 VS Code native Tree/List Find Control；不得恢復 extension-owned input box、query state、`Clear Filter` command 或 provider-side path filtering。每個 Extension Host runtime 第一次開啟時預設為 `Filter` + `Fuzzy Match`，之後保留使用者在 native control 內的 toggles；不得為此修改全域 `workbench.list.*` settings。`Cmd+F` 仍只在 CLI View focused 且沒有 input focus 時啟動。Native query 由 VS Code 擁有且無 API 可讀，因此 `Copy All Paths` 不受它影響，只依 `Scope` 與 `Sync Filter` 複製自身符合條件的 paths（`tree.ts#listFilteredEntries`），不含只為導覽保留的 ancestor。
- CLI Launcher 每一列的 description 是該路徑的 git 摘要 `<branch><↑ahead><↓behind>(+<新增行>,-<刪除行>)`，不是路徑。tooltip 只承載兩件事：完整 git 摘要與 `CLI terminals: <count>`，不再重複 label、路徑或操作提示。行數取 `git diff HEAD --numstat --ignore-submodules=all` 的加總（staged + unstaged，未追蹤不計，二進位略過，submodule gitlink 指標更新不計 —— parent repo 沒有任何檔案內容改變，計入會讓只是 pin 前進的 workspace 看起來有一堆待處理編輯，submodule 自己的改動由它自己那一列顯示）；分支取 `git branch --show-current`，detached 時退回短 hash。領先／落後取 `git rev-list --count --left-right @{upstream}...HEAD`（左是 upstream 獨有＝behind，右是 HEAD 獨有＝ahead），沒有 upstream 或解析失敗標記為 `hasUpstream: false`。領先／落後只要有 upstream 就`一律顯示兩邊`（同步時為 `↑0↓0`）—— 與 VS Code Source Control 一致，「已同步」是要確認的事實，省略後與「還沒查」無法區分；沒有 upstream 時整段省略。這個查詢讀的是`本地既有的` remote-tracking refs，必須保持純本地、每次刷新都能算，不得為了取得數字而在讀 status 的路徑上連網。執行 git 前必須先確認`資料夾自己`有 `.git`（目錄或 submodule 的檔案）—— git 預設會沿父層往上找 repository，少了這個 gate，`~/projects/platform` 會顯示 `~/projects` 的狀態。行數增減相反：`(+0,-0)` 一律省略，只有不為零時才附在後面。description 與 tooltip 共用同一份字串，由 `gitStatus.ts#formatGitFolderStatus` 單點決定；不得再引入 description 專用的隱藏規則（例如以預設分支為由整列留空）。非 repo 與讀取失敗兩者 description 與 tooltip 的 git 段落都空白；任何失敗（沒有 git、逾時、輸出過大）都當成沒有資訊，不得變成錯誤畫面。兩層路徑要一次批次查詢（併發上限 8，分支、diff 與 ahead/behind 併發發出），第二層列直接取用同一批結果；資料夾預設展開，不得逐列 await 或讓每個資料夾各自再 spawn 一批 git。
- CLI Launcher 只追蹤目前 Extension Host runtime 由自己建立的 terminals，不掃 `vscode.window.terminals` 或猜測其他 terminal 的 cwd。path 有 live terminal 時，description 在 git 摘要前顯示 `<mark> <count> ·`，且這個 count `含子孫路徑`（以路徑字首彙總，不是加總已建立的子列 —— 尚未展開的第二層一樣要算）。description 只放`一個`數字，來源改用顏色表示：自己有 terminal 是 `🟡`，自己沒開、數字全來自子資料夾是 `🔵`；不得改回 `(here: N)` 之類的文字補述 —— 同一列還要塞 git 分支與行數增減，橫向空間有限，tooltip 維持只有完整 git 摘要與 `CLI terminals: <total>`；`collapsibleState` 與展開後列出的 terminal rows 仍只看 path `自己`的 terminals，排在 folder rows 前，`pending` / `running` 顯示 `running`、`idle` 顯示 `idle`，點擊走既有 `superset.focus`。terminal lifecycle event 只能刷新受影響的 path row `與其祖先列`（祖先的 count 含子孫，不跟著更新就會停在舊數字），不得重掃 roots 或重跑 git；Extension Host reload 後不接管舊 terminal。
- CLI Launcher 的 provider 必須實作 `getParent`，否則 VS Code 的 `TreeView.reveal()` 會直接拋錯。`Unfold All` 只展開 `getRootItems()` 回傳的現有 top level 列，不得為此呼叫 `getChildren()` 重掃。
- CLI Launcher 的面板可見時每 `5` 分鐘（`tree.ts#AUTO_REFRESH_INTERVAL_MS`）自動全樹重刷一次：git 分支與行數增減沒有可訂閱的事件來源，只能定期重讀。timer 由 `registerViewVisibility` → `setVisible` 啟停（隱藏即 `clearInterval`），必須 `unref()`，且 `dispose()` 要先停 timer 再放其他資源。不得改成不看 visibility 的常駐 timer —— 掃描沒有快取，隱藏的面板每輪都是白費的 `readdir` + `git`。
- 連遠端只由使用者按下 `Refresh`（`superset.cliLauncherRefresh` → `tree.ts#refreshWithPull`）觸發，不得掛在自動刷新的 timer 上 —— 那等於替每個開著面板的人固定對所有遠端發流量與認證。`refreshWithPull` 先立刻重畫一次（路徑清單與本地 git 狀態不等網路），只處理`已材料化`的列（top level 加上展開的第二層，預設即為全部顯示中的列），完成後再重畫一次；併發上限 4（低於本地查詢的 8）、fetch 逾時 20 秒，且同一時間只允許一輪。`gitStatus.ts#pullGitFolders` 的整合方式固定是 `git fetch --no-tags` 後接 `git merge --ff-only @{upstream}`，等同 `git pull --ff-only`：不得產生 merge commit、不得 rebase、不得改寫既有本地 commit。刻意拆成兩個命令而非單一 `git pull --ff-only` —— `pull` 在沒有 upstream 時會連 refs 都不更新，落後數字就會停在舊值。任何失敗（沒有 remote、離線、認證、逾時、分岔而無法快轉、工作區會被覆蓋）一律安靜略過並保留上一次已知的數字，不得變成錯誤畫面或阻擋面板更新。
- CLI Launcher 的 raw scan candidates 仍只看「是不是可列出的目錄」，讓 `entries` literal / Regex 能在固定兩層內明確加入 non-repository；catalog 先解析 explicit entries 與 `hidden`，其餘預設 rows 才只保留`資料夾自己`帶 `.git` directory 或 file 的 Git repositories。第一層非 repo 只有在含有第二層 repo 時作為 category container 保留，第二層非 repo 一律省略；repository probe 失敗視為非 repo，併發上限 8，不得沿 parent repository 往上判定。Tree View、Quick Pick 與 Copy All Paths 必須共用這個 default projection。
- CLI Launcher 的 Focus list 只使用 `superset.cliLauncher.focused` exact literal paths，`superset.cliLauncher.focusedOnly` 是 application-scoped persistent toggle；不得加入 Regex、`globalState` 副本或另一套 discovery。Focus projection 必須在 explicit/hidden resolution 與 Git-only default projection 之後套用：保留 exact Focused paths，第二層命中時只額外保留必要的第一層 ancestor category，聚焦 ancestor 本身不得隱含聚焦 descendants。Tree View、Quick Pick 與 Copy All Paths 必須共用這個 projection；native Find query 仍只由 VS Code 擁有。Focused row 的 context value 只加 `.focused` suffix，讓 path edit menu 的 `Add to Focus List` / `Remove from Focus List` 互斥顯示，不得破壞既有 row actions。
- CLI Launcher 的命令參數以 duck typing（`toCLIEntry`）解析，不得改用 `instanceof`：命令參數跨過 VS Code menu 層後型別不保證同源，`instanceof` 會靜默失敗成「按了沒反應」。命令一律以 `resolveEntries` 解析成`一組` entries（`targets` → `target` → `view.selection` → quick pick），啟動、`Open in New Window`、Focus list mutation 與 `Remove from Panel` 共用同一條路徑：多選幾列，動作就套用到那幾列。`Open in New Window` 只委派 VS Code 開啟各 path，不建立 terminal 或改 settings；移除的確認對話只跳`一次`（多選只報數量），釘選列與掃描列可混在同一份選取，各自走 `entries` / `hidden`。只有 inline 按鈕維持單列語意（VS Code 不帶 `targets`）。
- CLI Launcher 的 path hotkeys 固定為 `Cmd+N` 開新視窗、`Ctrl+1` / `Ctrl+2` 執行 `Git Pull` / `Git Push`、`Ctrl+3` 開 Agy、`Ctrl+4` 開 Claude。五者只在 CLI View focused、沒有 Input focus 且至少有一個 path selection 時啟用；只有 keyboard focus 不算 selection。`superset.cliLauncher.hasPathSelection` 只能由 Tree View selection event 維護，View activation 與 teardown 都必須清為 false；Command Palette、Context Menu 與 Inline Actions 不受此 hotkey gate 限制。每列右側 inline actions 固定提供 `Open in New Window`、`Agy`、`Git Sync (Pull & Push)`；`Git Sync` 與既有 `Git Pull` / `Git Push` 命令先以 `hasOwnGitMarker` 守住資料夾自身的 `.git` 邊界，在背景直接執行 `git pull` / `git push` 並刷新 `Repo` 與 `Change` 面板。
- CLI Launcher 的 `Create Subfolder` 同樣走 `resolveEntries`，多選只問一次名稱並在每個 path 建立同名 direct child。名稱 trim 後不得為空、`.`、`..`，也不得含 path separator 或 NUL；建立必須是 non-recursive，成功後只刷新 provider，不改 settings、不自動 pin、不建立 terminal。這是明確的 filesystem mutation，失敗必須走 diagnostic log 與可見 error boundary，不得與只改面板狀態的 `Remove from Panel` 混為同一種動作。
- CLI View Container 固定包含 `superset.cliLauncher.paths` 的 native `Repo` Tree View 與 `superset.cliLauncher.changes` 的 native `Change` Tree View。`Change` 只接受一個 normalized path selection；零選取與多選都不得猜 repository。explicit non-repository 仍可留在 `Repo`，但 `Change` 必須先以 path 自身 `.git` marker 守住 Git boundary。
- `Change` status 的唯一輸入是 NUL-delimited `git status --porcelain=v1 -z --untracked-files=all --ignore-submodules=dirty`（submodule 只列 pin 變動；其內部改動由它自己那一列顯示，且一個損壞的 submodule 不得讓 parent 的清單讀取失敗）；marker 固定為 `U` update、`A` newly added、`!` conflict、`D` deleted。Parser 不得以 newline 切 record，rename / copy 必須保留 original path；同一 path 同時存在 index 與 working-tree delta 時，必須分別投影到 staged 與 unstaged groups。
- `Change` 可見時同時監看 `.git` 與 selected repository 的 working tree 新增／刪除事件（untracked file 不會動到 `.git`），隱藏即釋放；`.git` 與 `node_modules` 內的 worktree 事件不觸發讀取。事件驅動的刷新先比對清單，相同時不得清空或重建 tree。
- `Change` 只顯示非空的 `Staged Changes`、`Unstaged Changes`、`Untracked Changes` top-level Tree Items，下一層依 repository-relative path 建立 compact folder/file hierarchy。Group、folder 與 file 都有 `Discard` 及對應的 `Stage` / `Unstage`，使用 native `view/item/context` 與 SCM-style `discard` / `add` / `remove` Codicons。Mutation 只接受目前 Extension Host 保存的 opaque node id，不接受 command argument 傳入 repository/path。`Discard` 先顯示單一 modal confirmation，untracked 與 newly staged files 使用 VS Code Trash。
- HTML Preview 是 `priority: "option"` 的 Custom Text Editor（`superset.htmlPreview`，`*.html` / `*.htm`）：出現在 `Open With`，但不取代預設 Text Editor；panel 的開啟、分割與 reload 還原由 VS Code 擁有，命令只委派 `vscode.openWith`；`superset.htmlTogglePreview`（`Cmd+Shift+V` 與 editor title 同一顆按鈕）以 active tab 是否為 `TabInputCustom` + `superset.htmlPreview` 判斷方向，在同一個 column 於 preview 與 `default` Text Editor 之間切換，不得恢復 `createWebviewPanel` + serializer 或「跟隨 active editor / Lock」模式 —— 一個 custom editor 固定對應一份 document。HTML Preview 的 command 一律用 `superset.html*` 前綴、viewType 固定為 `superset.htmlPreview`：沿用上游 `html.*` ID 會與同樣 fork 自上游的 HTML preview extension（例如 `tht13.html-preview-vscode`）撞名，`registerCommand` 拋出 already exists 後整個 plugin 被 `PluginManager` 回收。設定 key `html.preview.*` / `html.styles` 不受此限。
- HTML Preview 的 `Checklist` 是 Secondary Side Bar 的 `HTML` View Container（`viewsContainers.secondarySidebar`，VS Code 1.107+）內的 native Tree View（`superset.htmlChecklist`，`when: activeCustomEditorId == superset.htmlPreview`），內容跟著最後 focus 的 preview（focus 移到 side bar 時不清除）。清單以`原始碼`為準：`src/htmlPreview/checklist.ts#scanCheckboxes` 依序列出 source 中的 `<input type="checkbox">`（略過註解、`script`、`style`、`template`、`textarea`、`noscript`），每次文件變更都重讀 source。只有 native checkbox（`manageCheckboxStateManually`）會寫回：host 重新掃描後以 `WorkspaceEdit` 只改寫該 tag 的 `checked` 屬性，寫入依序排隊、`disabled` 不寫（列上不給 checkbox，以 description 標示），寫入後一律重讀 source 讓被拒或過期的勾選回復。點列文字只送 `revealCheckbox` 讓 webview 依 index 捲到第 N 個 rendered checkbox 並閃框，不寫檔。不得改成從 rendered DOM 反推 source，也不得讓預覽內原生 checkbox 直接寫檔；webview 內不再有 overlay。
- HTML Preview 的 `Done` 是文件的已讀標記，以`原始檔`內的 `<meta name="superset-done">` 為唯一事實來源（`src/htmlPreview/doneMark.ts`，註解內的不算），讓標記跟著檔案走；標記時插在 `<head>` 之後（沒有 `<head>` 則在 doctype 之後或檔首），取消時移除該 tag，獨佔一行時連同整行移除，與 checkbox 寫入共用同一個依序寫入佇列。不得另存 `globalState` 副本。切換按鈕只在 Checklist View 標題列：`superset.htmlMarkDone` / `superset.htmlMarkNotDone` 依 context key `superset.htmlChecklist.done` 互斥顯示。已讀時預覽右上角以 `position: fixed` 顯示唯讀 `✅ Done`（不可點擊，切換只走 View 標題列）。
- JSONL Preview 是 `priority: "option"` 的唯讀 Custom Text Editor（`superset.jsonlPreview`，`*.jsonl` / `*.ndjson`），`superset.jsonlTogglePreview` 與 HTML Preview 共用 `Cmd+Shift+V`，以 `editorLangId == jsonl` 區分。`src/jsonlPreview/render.ts` 必須依`原始 token` 排版，不得改成 `JSON.stringify(JSON.parse(line), null, 2)` —— 那會改掉超過 2^53 的整數、數字寫法與重複 key。無效行顯示錯誤與原文，不得中斷其他行。縮排寬度取 `editor.tabSize`（含 language override），設定變更時重新渲染。巢狀非空 object / array 各自可摺疊，root 由 record 本身摺疊；摺疊狀態由 webview state 持有：`foldAll` 是預設值，`toggled` 只記與預設不同的 `行號` 或 `行號:node 序號`，後續載入的分頁才會跟著套用。editor title 的全部收合／展開（`superset.jsonlFoldAll` / `superset.jsonlUnfoldAll`）只作用於 active preview，依 context key `superset.jsonlPreview.foldAll` 互斥顯示。webview 每次只向 host 要 200 行，捲動時再載入，不得一次渲染整份檔案；單一字串超過 10,000 字元時截斷並標示隱藏字數。
- Mermaid link 的偵測由 `cc-plugin` 的 `MessageDisplay` hook（`plugins/default/hooks/mermaid-link.sh`）擁有，Superset 不解析 terminal output。兩邊的唯一契約是檔名 `superset-mermaid-*.md`：`package.json#contributes.configurationDefaults` 以它關聯 Markdown Preview，改名必須兩邊同步，且 pattern 不得放寬到一般 `.md`。
- `Change` 的 View title `Stage All Changes` 等同 `git add -A`，不帶 path 參數；只在目前 selection 的 change list 已成功載入且含有非 staged 項目時執行，避免對非 repository 資料夾執行而動到 parent repository。
- 內建 Source Control 的 `Stage All`（`superset.gitStageAll`，`scm/title`）只透過 `vscode.git` API 的 `repository.add([])` 執行，不自行 spawn git；目標以 `SourceControl.rootUri` 完全相符比對，不得沿 parent 往上找。`mergeChanges` 非空時必須先 modal 確認。
- `Change` 不提供 commit-related title action。Commit input、message generation 與 Commit button 一律由 VS Code native Source Control 擁有；不得恢復 Superset-owned Input Box、commit draft、provider handoff、message-generation invocation 或 direct `git commit` path。
- Change Item 點擊開啟 group-aware Diff Editor：staged 是 `HEAD → index`、unstaged 是 `index → working tree`、untracked 是 `empty → working tree`。Virtual side 由 read-only content provider 供應，working side 使用 file URI；任何 relative path 必須先確認沒有逃出 selected repository。
- `TODO Preview` 是 Secondary Side Bar 的 Webview View（`superset.todoPreview`，`src/todoPreview/panel.ts`），以內建 `markdown.api.render` 產生與 editor 預覽相同的內容，不得另建 Markdown renderer。它唯讀，寫入一律留在 `TODO` Tree View；一次只顯示一份 `README.todo`（預設 workspace root），掃描共用 `scanWorkspaceTodoDirs`。VS Code 以圖片的真實路徑檢查 `localResourceRoots`，workspace 內 symlink 指向外部的圖片由 `src/todoPreview/imageRoots.ts` 只補授權該圖片的真實資料夾；書寫路徑在既有 roots 之外的圖片不得因此放行。內建 Markdown Preview 的 roots 無法由 extension 擴大，同類圖片改由 `src/todoPreview/symlinkedImages.ts` 內嵌為 `data:` URI。Preview 內的 `.md` 連結一律以 `superset.todoPreviewEditor` 開啟，不得改回內建 `markdown.showPreview`。watcher 只在 View visible 時存在。過濾與全部摺疊的按鈕只在 View Title，狀態由 host 持有並以 context key `superset.todoPreview.hideDone` / `.foldAll` 切換圖示，webview 內不顯示 filter bar。`Ctrl+Shift+T` 綁定 `superset.todoPreviewToggle`：未顯示時 focus View，已顯示時關閉整個 Secondary Side Bar（VS Code 沒有隱藏單一 View 的命令）。
- Superset 的 View Container 只有 `SuperSet`、`CLI`、`HTML` 與 `TODO Preview`。`NPM Scripts` 是 `SuperSet` container 內的 View。TODO domain 只有一個可編輯面板、一組 `superset.todo*` 命令與一組 `todo*` context values，不得引入第二個 command prefix 或跨 `~/projects` 掃描。
- `TODO` 只認大小寫完全相符的 `README.todo`，掃描邊界固定是 current workspace root：root 為 depth 0，預設最大 depth 5（設定 `superset.todo.maxDepth`，範圍 1–10），命中後仍繼續掃描子孫。掃描不得越過 workspace root（不再有 `~/projects` 一覽）。
- `superset.openProject` 由 `src/todo/` 註冊，只服務 `todoProject` / `todoPlan` 兩種 row，`projectPath` 為空時必須早返 —— 合成的 wrapper row 帶空字串，直接開會落到 process cwd。
- 每列 mutation 一律走 `src/todo/storeDispatch.ts#invokeTodoStoreMutation`：`TodoStore` 的方法讀 `this.repository`，把方法取出來當裸函式呼叫會讓 receiver 消失。
- Plan item 是 read-only domain kind，不納入 pending task 計數。Overview 不再有 top-level merged Plans row；plans 只出現在對應 local/per-project scope。
- `src/sessions/` 不得改寫 ingest session content，唯一 content writer 是 `sample-*.jsonl` 假資料指令；`Clear Sample Sessions` 仍只清除該 prefix，不得批次影響 ingest sessions。`Delete Session` 則直接刪除所選 sample 或 ingest JSONL，不顯示 confirmation；`deleteSession` 必須在內部限制為 configured Sessions store 內的 `.jsonl`，不得只依賴 UI 傳入的 path。
- Sessions 的 Tree View 與 summary renderer 必須共用單一 `SessionStore`。cache 只存 `SessionSummary`（meta + turnCount + size + lastActive + malformedLines），`不得`保留 turns —— 進行中的 session 會一直 append，留住 transcript 等於讓佔用跟著 agent 一起長。listing 走 `readSessionSummary`（`sizeBytes + mtimeMs` 相符即重用），`readSession` 只服務 Markdown renderer 且一律重讀不留內容；directory scan 必須淘汰已刪除檔案；recursive Store Watcher 只在 `Sessions View` visible 時存在。
- Summary markdown 的 heading 契約固定為 `#` session /`##` round /`###` tool，由 `markdown.ts` 單點決定。`##` 層級保留給「Round」序列使用；其他段落（含 Resume、Summary、Overview 等）一律降到 `###` 或更深，確保 VS Code outline 將 round 顯示為同一連續序列，不被同層插入的 heading 打斷。
- `PluginManager` activation 失敗時必須立即 dispose 該 plugin 已註冊的 partial disposables 並移除 reset/diagnostics registration；root `deactivate()` 必須 await reverse teardown，再釋放 diagnostic channel。
- mDNS 的 multicast socket 只能由 `superset.mdnsRefresh` → `MdnsRegistry.refresh()` 開啟，並在 `DISCOVERY_WINDOW_MS`（`5` 秒）後自動關閉；activation 不得呼叫 `start()`，`reset()` 不得重開。常駐的 socket 會把整個區網的 Bonjour 廣播搬到 extension host 主執行緒解析，而那是面板沒人看時也要付的成本。連按 `Refresh` 只能重設同一個關閉期限，不得疊出多個 timer。
- mDNS service、network-key secondary index 與 expiration cleanup 必須同步更新，避免 stale index 或錯誤合併。mDNS transport input 一律不可信：單包最多 `256` records、pending/store 各最多 `512` services、DNS name 最多 `255` UTF-8 bytes、alias/address/subtype 各最多 `32`、TXT 最多 `64` entries（key `128` bytes、value `1024` bytes），TTL 最高 `4500` 秒。
- `Connect Action` 必須先驗證 service type、DNS/IP target、port 與 SSH user。HTTP(S)/IPP(S) 只能走 `vscode.env.openExternal`；SSH 只能以 `cmd + args` plan 經 `joinShellCommand` 引用後進 terminal。mDNS payload 不得直接串接 shell command。
- Git hooks 由 `platform/inf` 的 `inf hooks install` 擁有；本 repo 的 `.githooks/` 是它的產物，不在此修改。
- Extension 靜態資源統一放在 `pkg/resources/`。
- 純 domain logic 優先抽成無 `vscode` import 的函式或 store；VS Code-bound provider 以 pure renderer、contract test 或 activation test 覆蓋。

## 計劃與規格 (Plans vs Specs)

| 目錄          | 狀態                | 規則                                                            |
| ------------- | ------------------- | --------------------------------------------------------------- |
| `plans/`      | 未解問題 / 驗收中   | 目前集中於單一 dated `Refresh`；完成後刪除對應問題              |
| `docs/specs/` | 現行設計 / 問題解法 | 目前集中於單一 dated `Summary`；被取代內容只由 Git history 追溯 |

## 測試 (Testing)

- `pnpm test` 跑完整 Vitest suite。
- `pnpm run build` 會 clean、`pnpm install --frozen-lockfile`、TypeScript 型別檢查、esbuild bundle、以 lockfile 內的 `@vscode/vsce` 打包 VSIX，最後執行 `scripts/verify-vsix.sh`。
- 修改 manifest、activation order、TreeView registration 或 VSIX 打包內容時，除 unit tests 外必須跑完整 build。
- 不在本檔維護易漂移的測試檔與 case 數；測試行為以 `test/` 與相關 specs 為準。

## GitHub Actions 發布 (Release)

- [`.github/workflows/release.yml`](.github/workflows/release.yml) 只在推送 `v<major>.<minor>.<patch>` tag 時執行。
- Tag 必須與 `package.json` 的版本完全相符；workflow 會執行 build、測試與 VSIX 驗證。
- Workflow 預設與 build job 只有 `contents: read`；checkout 不持久化 credentials。只有依賴 verified one-day artifact 的 release job 取得 `contents: write`，所有第三方 Actions 必須固定到完整 commit SHA。
- GitHub Release 只上傳單一固定檔名 `superset.vsix` asset，不上傳其他 build 產物。

## 設計與問題索引 (Design and Problem Index)

- 現行設計與已遇到的問題：[`docs/specs/2026-08-06-summary.md`](docs/specs/2026-08-06-summary.md)
- Session JSONL 格式與 hook 事件：隨 `sessiond` 專案移至 [BizShuk/sessiond](https://github.com/BizShuk/sessiond)（[本地 `~/projects/tools/sessiond/docs/session/`](../../tools/sessiond/docs/session/)）

外部 API：

- [VS Code Terminal Shell Integration](https://code.visualstudio.com/docs/terminal/shell-integration)
- [VS Code Terminal API](https://code.visualstudio.com/api/references/vscode-api#window.createTerminal)
