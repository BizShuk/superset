# Media Preview 設計 (Media Preview) - 2026-12-26

狀態: `規劃中`. [package.json](../package.json) 已於 `0.94.2` 註冊 `onCustomEditor:superset.mediaPreview` 與 `customEditors` (`*.mp4`, `*.mov`, `*.mp3`, `*.heic`, `priority: "option"`), 尚未實作 `src/mediaPreview/` provider.

## 目標 (Goal)

讓使用者在 VS Code 內以唯讀方式預覽 `mp4`, `mov`, `mp3`, `heic` 四種本地媒體檔:

1. 右鍵 `Open With...` 選擇 `Superset Media Preview` 開啟檔案.
2. `mp3` 直接原生播放, 零轉檔延遲.
3. `mp4` / `mov` 若含 Webview 不支援的編碼 (例如 AAC 音軌或 HEVC 影像), 自動轉檔成可播放的暫存檔後顯示畫面與聲音.
4. `heic` 自動轉為 JPEG 暫存圖並於 Webview 顯示.
5. 缺少外部工具或單檔過大時 fail-soft, 在 Webview 顯示明確原因與替代方案, 不留空白頁或報錯視窗.

非目標: 不編輯或覆寫原始檔, 不內嵌 ffmpeg/heic WASM binary, 不搶佔 `priority: "default"`, 不支援串流或遠端 URL, 不提供轉檔進度條 UI 以外的剪輯/輸出功能, 不跨機器同步快取.

## 已定案決策 (Decisions)

| 決策 | 選擇 | 理由 |
| --- | --- | --- |
| Editor 介面 | `CustomReadonlyEditorProvider` (`superset.mediaPreview`, `priority: "option"`) | 二進位檔專用唯讀 API, 沿用 `superset.htmlPreview` 既有 `customEditors` 模式; 不覆寫系統或他牌擴充功能的預設行為 |
| 解碼策略 | `本機系統工具優先`: `sips` (macOS HEIC) + `ffprobe`/`ffmpeg` (影音檢測與轉檔), `排除 WASM` | 本機已具備 `/usr/bin/sips`, `/opt/homebrew/bin/ffmpeg`, `/opt/homebrew/bin/ffprobe`; 維持目前 `out/extension.js` (~525 KB) 與零 `node_modules` 的 VSIX 打包契約 |
| 目標轉檔格式 | 影片統一輸出 `.mp4` (`H.264` + `MP3` + `+faststart`); 圖片輸出 `.jpg` | H.264 + MP3 編碼速度遠快於 VP9, 且避開 Chromium 預設不支援 AAC 音軌的靜音問題 |
| 暫存位置 | `path.join(os.tmpdir(), "superset-media-preview")` | 不污染使用者 workspace, 無須擴大 `PluginContext` 契約新增 `globalStorageUri`, 且 OS 重開機也會協助回收 |
| Webview 安全 | `enableScripts: false`, CSP 限縮 `img-src`/`media-src` 為 `cspSource`, `localResourceRoots` 僅含原始檔目錄與暫存目錄 | 純 `<audio>` / `<video>` / `<img>` 不需執行 JS, 最小化攻擊面 |
| 子程序呼叫 | `child_process.execFile` 陣列參數 (不經 shell) | 避免檔名含空格, 引號或特殊字元導致 command injection |
| 快取鍵 | `sha256(absPath + "\0" + sizeBytes + "\0" + mtimeMs + "\0" + profile)` 前 16 hex + 副檔名 | 內容尺寸或修改時間改變即自動換 key; 同檔重複開啟零轉檔 |
| 併發與原子寫入 | 同 key 共用 in-flight Promise; 先寫 `<key>.tmp.<pid>` 再 `rename` | 防止多視窗同時轉檔或 Webview 讀到半成品 |

### 已排除的方案 (Rejected)

| 方案 | 排除原因 |
| --- | --- |
| `ffmpeg.wasm` / `heic-decode` WASM | 會讓 VSIX 暴增數十 MB, 且需處理 Webview worker / `SharedArrayBuffer` / COOP/COEP 限制, 違反輕量打包原則 |
| 打包原生 `ffmpeg` binary 進 VSIX | 導入 per-platform binary, executable bit 與簽章問題 (與排除 `node-pty` 的理由一致) |
| 在原始檔旁產生 `.jpg` / `.mp4` sidecar | 污染使用者 repo 與 `git status` |
| 設為 `priority: "default"` | 未經使用者確認不應搶佔既有編輯器預設關聯 |
| 常駐背景轉檔 daemon | 額外生命週期負擔, 改由開啟 editor 時按需啟動與 teardown 時 abort |

## 格式處理規則 (Format Matrix)

| 副檔名 | 檢測 | 原生直出條件 | 轉檔命令 (execFile 參數) |
| --- | --- | --- | --- |
| `.mp3` | 不需探測 | 一律直出 | 無 (`<audio controls>`) |
| `.mp4` | `ffprobe` 取 video/audio codec | 影像 `h264` 且 (無音軌 或 音軌 `mp3`/`opus`/`vorbis`/`flac`) | 影像已是 `h264` 時: `-c:v copy -c:a libmp3lame -q:a 4 -movflags +faststart`; 否則 `-c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a libmp3lame -q:a 4 -movflags +faststart` |
| `.mov` | `ffprobe` 取 video/audio codec | 不直出 (QuickTime container 預設轉封裝為 `.mp4`) | 影像 `h264` 且音軌相容/無音軌: `-c copy -movflags +faststart`; 僅音軌不相容: `-c:v copy -c:a libmp3lame -q:a 4 -movflags +faststart`; 影像不相容: 同 `.mp4` 重編 |
| `.heic` | 無 | 不直出 | macOS 優先 `/usr/bin/sips -s format jpeg -s formatOptions 85 <src> --out <tmp>`; 失敗或非 macOS 且有 `ffmpeg` 時改用 `ffmpeg -i <src> -frames:v 1 -q:v 2 <tmp>` |

註:

- 沒有 `ffprobe` 時, `.mp4` 直接交給 `<video controls>` 嘗試播放; `.mov` 若有 `ffmpeg` 則直接走重編, 無 `ffmpeg` 則提示安裝.
- `ffmpeg` 轉檔加 `-y -loglevel error -nostdin`, 輸出後須確認檔案存在且 size > 0 才 `rename`.

## 暫存清理上限與生命週期 (Cache Limits & Lifecycle)

| 限制項目 | 數值 | 行為 |
| --- | --- | --- |
| 單一來源檔上限 | `500 MB` | 超過即跳過自動轉檔; Webview 顯示檔案大小, 超限說明與「改由系統預設程式開啟」提示 (或命令) |
| 快取總容量上限 | `512 MB` | LRU 依 `mtimeMs` 由舊到新刪除, 直到低於上限; cache hit 時更新 `utimes` |
| 最長保留時間 (TTL) | `7 天` | 超過 `7 * 24 * 60 * 60 * 1000` ms 未存取的檔案直接刪除 |
| `ffprobe` 逾時 | `5 秒` | 逾時 `SIGKILL`, 視為無探測資訊並 fail-soft |
| `sips` 逾時 | `15 秒` | 逾時 `SIGKILL`, 清除 `.tmp.<pid>` |
| `ffmpeg` 逾時 | `120 秒` | 逾時 `SIGKILL`, 清除 `.tmp.<pid>`, Webview 顯示逾時提示 |
| 併發轉檔上限 | `2` | 超過時排隊 (in-memory queue), 避免同時開多部影片打滿 CPU |
| 清理觸發時機 | Plugin `activate` 與每次寫入新快取後 | 非同步執行 (不阻塞預覽回傳), 單檔 `unlink` 失敗忽略 |
| `Superset: Reset Caches` | 全數清空 | 透過 `PluginContext.registerResetHandler()` 刪除整個 `superset-media-preview` 暫存目錄 |
| Plugin `deactivate` | 中止進行中子程序 | 對所有 active `AbortController` 發送中止並清除 `.tmp.*` 未完成檔; 已完成快取保留至 TTL/容量上限 |

## 模組規劃 (`src/mediaPreview/`)

| 檔案 | 單一職責 |
| --- | --- |
| `plugin.ts` | `mediaPreviewPlugin`: 註冊 `CustomReadonlyEditorProvider`, reset handler, diagnostics metrics (`mediaCacheBytes` / `mediaCacheFiles`) 與 teardown |
| `provider.ts` | `MediaPreviewProvider`: 協調 `openCustomDocument` / `resolveCustomEditor`, 處理 panel close 時中止該檔尚未完成的轉檔 |
| `probe.ts` | `ffprobe` 呼叫與輸出解析 (回傳 video/audio codec 與 `hasAudio`, 失敗回 `undefined`) |
| `transcode.ts` | `sips` / `ffmpeg` 執行, `AbortSignal` / 逾時 / 併發上限 `2` / 原子寫入 |
| `cache.ts` | 暫存目錄路徑, cache key 計算, LRU + TTL 清理, `utimes` 刷新與整目錄清空 |
| `html.ts` | 產生 `<audio>` / `<video>` / `<img>` / loading / error 降級狀態的純靜態 HTML 與 CSP |

## 錯誤與降級矩陣 (Error / Fallback)

| 情境 | Webview 顯示 |
| --- | --- |
| 缺 `sips` 與 `ffmpeg` (開啟 `.heic`) | 顯示缺少解碼工具訊息, macOS 提示確認系統 `sips`, 其他平台提示安裝 `ffmpeg` |
| 缺 `ffmpeg` (開啟 `.mov` 或 AAC `.mp4`) | 顯示缺少 `ffmpeg` 與安裝建議 (`brew install ffmpeg`), `.mp4` 仍提供原生 `<video>` 嘗試區域 |
| 來源檔 > `500 MB` | 不自動轉檔; 顯示實際大小與上限 (`500 MB`) |
| 轉檔逾時或 exit 非 `0` | 清除 `.tmp.*`, 顯示錯誤摘要 (只取 stderr 最後幾行, 不含完整環境變數), 不跳系統錯誤 popup |
| 檔案不存在或無讀取權限 | 顯示無法讀取該路徑 |

## 驗收條件 (Acceptance)

- 右鍵 `.mp3` -> `Open With...` -> `Superset Media Preview` -> 立即可播放聲音且暫存目錄不產生新檔.
- 右鍵 H.264 + AAC `.mp4` -> 先顯示轉檔中畫面, 完成後 `<video>` 可正常播放影像與聲音, 且第二次開啟命中快取不重跑 `ffmpeg`.
- 右鍵 `.mov` -> 轉封裝或轉碼為暫存 `.mp4` 後正常播放影像與聲音.
- 右鍵 `.heic` -> 呼叫 `sips` 轉 `.jpg` 並於 Webview 正常顯示圖片.
- 修改來源檔內容或執行 `Superset: Reset Caches` -> 舊快取不再被命中 / 暫存目錄被清空.
- 模擬總快取超過 `512 MB` 或 `mtimeMs` 超過 `7 天` -> 最舊檔案被淘汰, 最新檔案保留.
- 開啟 `> 500 MB` 檔案 -> 不呼叫 `ffmpeg`, 直接顯示超限提示.
- 執行 `pnpm test` 與 `pnpm run build` -> 單元測試涵蓋 `cache.ts`, `probe.ts`, `transcode.ts` (mock execFile), `html.ts`, 且 `verify-vsix.sh` 通過 (不新增 `node_modules/`).
