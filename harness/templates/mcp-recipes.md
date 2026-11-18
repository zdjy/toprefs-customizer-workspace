# 外部业务工具接入模板（CLI 与 MCP 配方）

本空间支持将代码之外的研发链路（Gitee / GitHub Issue 与 PR、飞书文档、内部工单或告警）串联进同一会话。接入前遵循两条原则：

1. **轻量 CLI 优先，常驻 MCP 按需启用**：若本机已有现成 CLI（如 `gh issue view`、`gh pr view` 或只读 API 脚本），优先让 Agent 按需调用 CLI——零常驻开销、不占工具上下文、兼容性最稳。仅在跨团队高频使用固定外部连接器时，再写入根 `.mcp.json`。
2. **零明文共享，先沉淀再改码**：根 `.mcp.json` 严禁写入真实 Token 或 `${VAR:-default}` 默认值，敏感字段一律填同名 `${ENV_VAR}` 占位符并在 `.env.example` 登记变量名；经外部工具读取的需求、工单或讨论结论，须先提炼写入 `src/content/` 权威文档，再进入业务代码仓实施。

---

## 常用 `.mcp.json` 填空模板

按需将对应服务条目合入空间根 `.mcp.json` 的 `mcpServers` 对象（不用的连接器勿拷入）：

### 1. Gitee（仓库 / Issue / PR，stdio 模式）

环境变量：`GITEE_ACCESS_TOKEN`（建议仅勾选最小仓库与 Issue 只读权限）

```json
{
  "mcpServers": {
    "gitee": {
      "command": "npx",
      "args": ["-y", "@gitee/mcp-gitee@latest"],
      "env": {
        "GITEE_ACCESS_TOKEN": "${GITEE_ACCESS_TOKEN}"
      }
    }
  }
}
```

### 2. GitHub（仓库 / Issue / PR，stdio 模式）

环境变量：`GITHUB_PERSONAL_ACCESS_TOKEN`（Fine-grained PAT，按目标仓授予只读权限；本机已登录 `gh` CLI 时也可直接用 `gh` 替代）

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "${GITHUB_PERSONAL_ACCESS_TOKEN}"
      }
    }
  }
}
```

### 3. 飞书 / 内部 HTTP 网关（Streamable HTTP + Bearer 请求头模式）

环境变量：`FEISHU_MCP_TOKEN`（将 `url` 替换为团队实际 Streamable HTTP 地址；注意旧式 `sse` 类型不会桥接至 Codex，优先选用 `http` 或 `stdio`）

```json
{
  "mcpServers": {
    "feishu": {
      "type": "http",
      "url": "https://mcp.feishu.cn/mcp",
      "headers": {
        "Authorization": "Bearer ${FEISHU_MCP_TOKEN}"
      }
    }
  }
}
```

---

## 三步生效与只读验收

1. **注入本机环境变量**：确保**启动 Agent 的终端或宿主进程**能读到上述变量（注意：仅复制 `.env` 文件不会自动注入桌面端进程环境，切勿让 Agent 打印密钥验证）。
2. **同步多端配置并体检**：在空间根目录执行 `npm run workspace:init && npm run workspace:check`（自动校验 `.mcp.json` 零明文规范并同步至本机 `.codex/config.toml` 受管块）。
3. **最小只读验收**：新开会话，指定一条已知 Issue 编号或文档链接让 Agent 只读提取标题做连通确认；实际读取成功前不视为已打通，创建 PR / 改单据等写操作须单次明确授权。
