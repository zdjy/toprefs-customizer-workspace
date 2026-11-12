#!/usr/bin/env bash
# 每个发布副本有自己的脚本。按实际环境实现四个发布阶段后再启用。
set -euo pipefail
log() { printf 'WORKSPACE_LOG %s\n' "$1"; }

case "${1:-}" in
  build)
    # 在 WORKSPACE_SOURCE_DIR 构建指定服务，把产物写入 WORKSPACE_RELEASE_DIR。
    log '请先实现本节点的构建命令。'
    exit 78
    ;;
  scan)
    # 扫描本次构建的产物，按环境约定判断是否允许发布。
    log '请先实现本节点的安全扫描命令。'
    exit 78
    ;;
  deploy)
    # 摘流后原子切换已构建产物，保留上一版本；仅操作 WORKSPACE_SERVICE。
    log '请先实现本节点的发布命令。'
    exit 78
    ;;
  verify)
    # 直查本机实例，验证当前版本和健康状态，成功后恢复流量。
    log '请先实现本节点的验证命令。'
    exit 78
    ;;
  drain|restore)
    # 仅在节点开启流量管理时使用，成功前确认负载均衡器已生效。
    log '请先实现本节点的流量管理命令。'
    exit 78
    ;;
  *) exit 64 ;;
esac
