#!/bin/bash
#
# pre-push.d/40-npm-deploy: 推 master 時在背景跑 pnpm run deploy (package.json 有宣告才跑)。
#
# 細節見 scripts/npm-run.sh; 在 30-npm-install 之後依序執行。

exec "$(dirname "$0")/../scripts/npm-run.sh" deploy
