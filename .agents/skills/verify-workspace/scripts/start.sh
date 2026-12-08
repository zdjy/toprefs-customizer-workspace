#!/bin/sh
# Start a disposable copy of the committed workspace runtime, with one synthetic document.
set -eu
if [ "$#" -eq 1 ] && { [ "$1" = "--help" ] || [ "$1" = "-h" ]; }; then
  printf '用法：[VERIFY_PORT=5197] sh .agents/skills/verify-workspace/scripts/start.sh\n'
  exit 0
fi
if [ "$#" -gt 0 ]; then
  printf '不支持的参数：%s；端口请通过环境变量 VERIFY_PORT 指定\n用法：[VERIFY_PORT=5197] sh .agents/skills/verify-workspace/scripts/start.sh\n' "$*" >&2
  exit 1
fi
cd "$(git rev-parse --show-toplevel)"
revision=$(git rev-parse HEAD)
run=$(mktemp -d "${TMPDIR:-/tmp}/verify-workspace.XXXXXXXX")
run=$(cd "$run" && pwd -P)
printf '被测提交：%s\n临时空间：%s\n' "$revision" "$run"
git archive --output="$run/runtime.tar" "$revision" -- AGENTS.md index.html package.json package-lock.json tsconfig.json vite.config.ts src scripts harness/config.mjs harness/README.md harness/roles.json harness/rules .agents/skills public/brand public/fonts code/projects.example.json ':(exclude)src/content'
cd "$run"
tar -xf runtime.tar && rm runtime.tar
mkdir -p src/content/01-验收 public/media
cat > src/content/01-验收/probe.md <<'DOC'
---
title: 保存冲突验收
slug: verify-save-conflict
description: 一次性验收文档
date: '2026-01-01'
updated: '2026-01-01'
status: 草稿
lifecycle: current
kind: guide
owner: QA
topic: verify-save-conflict
tags: []
---
## 初始内容

BASE
DOC
npm ci --prefer-offline --no-audit --no-fund
npm run media:manifest
exec npm run dev -- --host 127.0.0.1 --port "${VERIFY_PORT:-5197}" --strictPort
