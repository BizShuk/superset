# NPM Scripts 面板設計 (NPM Scripts Panel) — 2026-12-16

狀態: `實作中`, 待 Extension Development Host 驗收.

## 目標 (Goal)

在 `SuperSet` 側欄新增 `NPM Scripts` View, 讓使用者不切到 terminal 就能:

1. 看到第一個 workspace folder 內所有 `package.json` 的 `scripts`.
2. 執行 / 停止 script, 同時支援常駐型 (holding, 例如 `dev`) 與一次性 (single trigger, 例如 `test`) process.
3. 每個 script 在 editor area 有自己的 log 分頁.
4. 滑鼠停在列上時, tooltip 顯示實際執行的 script 內容.
5. 每列有表示目前狀態的 icon.

非目標: 不做 pm2 / daemon 托管, 不掃第二個以後的 workspace folder, 不跨視窗共享狀態, 不在 Extension Host reload 後接管舊 process, 不分類 holding / single.

## 已定案決策 (Decisions)

| 決策 | 選擇 | 理由 |
| --- | --- | --- |
| Process 與 log 載體 | VS Code native terminal, 開在 editor area `ViewColumn.Active` | 符合 `Terminal 一律由 VS Code 擁有` 與 `只經 createNativeTerminal`; terminal 就是 log 分頁, 保留 ANSI 色彩與互動輸入 |
| 狀態來源 | Shell Integration start / end + `onDidCloseTerminal` | 零位元組, 取得 exit code; 與 CLI Launcher 相同模式 |
| 每個 script 的 terminal 數 | `(packageDir, script)` 最多 `1` 個 | 常駐 script 重複啟動會撞 port; log 位置固定 |
| Holding vs single | `不分類`: 兩者同一條路徑. holding process 沒結束就一直是 `running`, 狀態不另外變化 | 最簡實作; 結束才有 exit code, 與 process 種類無關 |
| 掃描範圍 | 只看第一個 workspace folder, 深度 `4`, 略過 `node_modules`, `.` 開頭, `out`, `dist` | 使用者決定; 有界掃描 |
| Package manager | `packageManager` 欄位 -> 從 package 目錄往上到 workspace root 的 lockfile -> `npm` | 支援 monorepo 子 package |

### 已排除的方案 (Rejected)

| 方案 | 排除原因 |
| --- | --- |
| `child_process.spawn` + OutputChannel | 不是 TTY, dev server 失去色彩與互動; extension 要自己持有 process lifecycle |
| Pseudoterminal | 違反 `不持有 pseudoterminal` 契約 |
| `vscode.tasks` | task terminal 固定在 bottom panel, 做不到每個 script 一個 editor 分頁; 內建 `npm` extension 已有同類 explorer |
| pm2 托管 | 一次性 script 失敗會被重啟最多 15 次, 生命週期脫離 IDE |

## UX

```text
NPM SCRIPTS                              [↻] [■ Stop All]
▾ superset  (pnpm)
    ⟳ dev          running · 3m           [■] [≡]
    ✓ test         exit 0 · 12s           [▶] [≡]
    ✗ build        exit 1 · 41s           [▶] [≡]
    ○ clean                               [▶]
```

- Package row: label 為 `name` 欄位 (缺時用資料夾名), description 為相對路徑與 package manager.
- Script row: label 為 script 名稱; description 為狀態摘要; tooltip 為 script 原文與實際送出的命令; click 有 log 時 reveal 分頁, 沒有時不動作.
- Inline actions: `Run` (非 running), `Stop` (running), `Show Log` (有 terminal).

| Phase | 觸發 | Icon | description |
| --- | --- | --- | --- |
| `idle` | 從未執行 | `circle-large-outline` | 空 |
| `starting` | 已送出命令, 尚未收到 execution start | `loading~spin` | `starting` |
| `running` | execution start | `sync~spin` (`charts.blue`) | `running · <t>` |
| `success` | execution end, exit `0` | `pass` (`testing.iconPassed`) | `exit 0 · <t>` |
| `failed` | execution end, exit 非 `0` 或未知 | `error` (`testing.iconFailed`) | `exit <code> · <t>` |
| `stopped` | Stop 後結束, 或執行中關閉分頁 | `debug-stop` (`disabledForeground`) | `stopped · <t>` |
| `unknown` | 送出後 `3` 秒內無 execution start (沒有 Shell Integration) | `question` | `running?` |

經過時間只在狀態變化與 View 重新可見時更新, 不加常駐 timer.

## 行為 (Behavior)

- Run: running / starting / unknown 時只 reveal; 有閒置 terminal 時重用並送 `cd '<dir>' && <pm> run '<script>'`; 否則建立 `npm: <package>/<script>` terminal.
- Stop: 送 `^C`; `5` 秒內未結束就 dispose terminal. `Stop All` 套用到所有執行中 script.
- 關閉 log 分頁: 執行中轉 `stopped`, 已結束保留最後狀態.
- Watcher: `**/package.json` watcher 只在 View visible 時存在, 變更時重掃.

## 驗收 (Acceptance)

- `F5` 開 Extension Development Host -> `NPM Scripts` 列出 `superset` 的 scripts, tooltip 顯示 script 原文.
- Run `test` -> editor area 開出 `npm: superset/test` 分頁, icon 由 `sync~spin` 轉 `pass` 或 `error` 並顯示 exit code.
- Run `dev` (`tsc --watch`) -> 持續 `running`; Stop -> 5 秒內轉 `stopped`, 分頁保留 log.
- running 中再按 Run -> 只 reveal 既有分頁.
- 關閉 `dev` 的 log 分頁 -> 狀態轉 `stopped`.
