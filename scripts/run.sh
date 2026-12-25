#!/bin/bash
# run:setup — 冪等 (idempotent) 的前置作業，不啟動任何服務。
# 建置與打包是 `pnpm run build`，測試是 `pnpm test`。
set -euo pipefail
cd "$(dirname "$0")/.."

# fresh clone 之後要能直接 build / test 與在編輯器內取得型別，依賴是唯一前置條件。
pnpm install --frozen-lockfile

# 連結共用的 Antigravity IDE User tasks.json
mkdir -p "$HOME/Library/Application Support/Antigravity IDE/User"
ln -sfn "$HOME/projects/env_setup/bin/vscode/tasks.json" "$HOME/Library/Application Support/Antigravity IDE/User/tasks.json"

echo "setup 完成；建置 VSIX 用 pnpm run build"
