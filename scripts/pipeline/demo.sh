set -eu
job=$1
for phase in connect source build scan deploy verify; do
  printf 'WORKSPACE_STAGE %s %s\n' "$job" "$phase"
  case "$phase" in
    connect) message='本机演练已启动，不连接远程机器。' ;;
    source) message='使用内置演练输入，不访问 Git 仓库。' ;;
    build) message='本地 Shell 创建演练产物。'; printf 'workspace-demo\n' > "$2/release" ;;
    scan) message='本机演练检查产物内容。'; grep -qx workspace-demo "$2/release" ;;
    deploy) message='在本机临时目录切换演练产物。'; mv "$2/release" "$2/current" ;;
    verify) message='已读回并验证演练产物。'; grep -qx workspace-demo "$2/current" ;;
  esac
  printf 'WORKSPACE_LOG %s\n' "$message"
  sleep 0.6
done
printf 'WORKSPACE_RESULT %s 0\n' "$job"
