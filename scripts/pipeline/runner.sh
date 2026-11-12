# Sent through SSH stdin. Arguments are quoted by the Workspace SSH transport.
exec bash -s -- "$@" <<'WORKSPACE_RUNNER'
set -euo pipefail
umask 077
job=$1 action=$2 script=$3 repo=$4 commit=$5 service=$6 machine=$7 environment=$8
state=/var/lib/workspace-deploy
work=
result() {
  local code=$?
  trap - EXIT
  if [[ -n "$work" ]]; then rm -rf -- "$work" || true; fi
  printf 'WORKSPACE_RESULT %s %s\n' "$job" "$code"
  exit "$code"
}
trap result EXIT
trap 'exit 130' HUP INT TERM
stage() { printf 'WORKSPACE_STAGE %s %s\n' "$job" "$1"; }
log() { printf 'WORKSPACE_LOG %s\n' "$1"; }
stop() { log "$1"; exit 1; }

stage connect
[[ -d "$state" && ! -L "$state" && -O "$state" ]] || stop '发布账号必须拥有专用状态目录 /var/lib/workspace-deploy。'
[[ -f "$script" && -r "$script" && ! -L "$script" ]] || stop '节点脚本不存在、不可读或是符号链接。'
for cmd in git flock timeout; do command -v "$cmd" >/dev/null || stop "缺少命令：$cmd"; done
exec 9>>"$state/release.lock"
flock -n 9 || stop '目标主机已有发布操作。'
work=$(mktemp -d "$state/work.XXXXXXXX")
cp -- "$script" "$work/node.sh"
bash -n "$work/node.sh" || stop '节点脚本的 Bash 语法检查失败。'
log 'SSH 主机已验证，节点脚本和工具可用。'
[[ "$action" != check ]] || exit 0

export WORKSPACE_JOB_ID="$job" WORKSPACE_SERVICE="$service" WORKSPACE_MACHINE="$machine" WORKSPACE_ENVIRONMENT="$environment"
export WORKSPACE_COMMIT="$commit" WORKSPACE_RELEASE_DIR="$work" WORKSPACE_SOURCE_DIR="$work/source" WORKSPACE_SCRIPT_DIR
WORKSPACE_SCRIPT_DIR=$(dirname -- "$script")
run_node() (
  local phase=$1 duration=$2
  timeout --kill-after=15 "$duration" bash "$work/node.sh" "$phase" </dev/null 2>&1 |
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ "$line" == 'WORKSPACE_LOG '* ]]; then printf '%s\n' "${line:0:800}"; fi
    done
)
if [[ "$action" == drain || "$action" == restore ]]; then
  stage deploy
  run_node "$action" 600 || stop '节点流量操作失败，请核对远程状态。'
  log '节点脚本已确认流量操作结果。'
  exit 0
fi
stage source
export GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no'
format=sha1
[[ ${#commit} -ne 64 ]] || format=sha256
if ! (
  git init --quiet --object-format="$format" "$WORKSPACE_SOURCE_DIR" &&
  timeout 300 git -C "$WORKSPACE_SOURCE_DIR" fetch --quiet --depth=1 --no-tags -- "$repo" "$commit" &&
  git -C "$WORKSPACE_SOURCE_DIR" checkout --quiet --detach FETCH_HEAD &&
  [[ "$(git -C "$WORKSPACE_SOURCE_DIR" rev-parse HEAD)" == "$commit" ]]
) >"$work/git.log" 2>&1; then
  stop 'Git 拉取或版本校验失败，请核对提交和节点的仓库读取权限。'
fi
log "已检出并核验提交 $commit。"
cd "$WORKSPACE_SOURCE_DIR"
for phase in build scan deploy verify; do
  stage "$phase"
  run_node "$phase" 600 || stop "节点脚本阶段 $phase 失败或超时，已停止后续步骤。"
done
log '节点脚本的健康验证已通过。'
WORKSPACE_RUNNER
