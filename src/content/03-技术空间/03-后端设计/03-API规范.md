---
title: API 规范
slug: api-standards
description: 面向客户页面、管理后台与外部系统的 HTTP + JSON 接口约定：路径与版本、统一信封、状态码、错误码、幂等、鉴权与文档要求。
date: '2026-12-15'
status: 现行规范（T01 信封与错误码已落地，业务接口随切片补充）
lifecycle: current
kind: spec
owner: 鼎裁商品设计平台维护者
topic: 接口工程规范
updated: '2026-12-15'
tags:
  - 商品定制
  - 技术方案
  - 接口契约
---
## 影响摘要

本规范约束 `apps/api` 对客户页面、管理后台与外部系统提供的 HTTP + JSON 接口，决定前后端怎样表达成功、失败、追踪号与可重试性。它不改变[商品设计平台方案 D1](../01-架构设计/02-商品设计平台方案.md)的业务规则，只把其中已确认的接口语义、错误边界和权限要求落成可执行的工程约定，客户与后台页面、前端请求层、接口测试和运维排查都按这一份执行。

关键结论：保留真实 HTTP 状态码，响应体统一为 `{ ok, data | error, meta }` 信封；错误码只在 `packages/contracts` 登记一次，前后端按 `code` 分支；业务接口使用 `/api/v1` 前缀，健康检查与隔离技术检查保持现状；写请求用幂等操作号去重，结果不明先查操作状态，不自动重放。

## 适用范围与依据

- 适用于 `apps/api` 的全部 HTTP 接口，以及前端 `apps/web/src/api/` 的调用与错误处理。
- 信封结构、错误码与 `meta` 的类型定义唯一来源是 `packages/contracts/src/index.ts`，改动后先 `npm run build:contracts`。
- 业务实体、状态枚举与错误语义以[项目术语表](../../00-开始阅读/05-项目术语表.md)和[商品设计平台方案 D1](../01-架构设计/02-商品设计平台方案.md)为准；已落地接口的实际行为见[本机运行基线](../01-架构设计/03-本机运行基线.md)与[文字与尺寸技术闭环](../01-架构设计/04-文字与尺寸技术闭环.md)。
- 与通用编码底线、数据安全规则冲突时，安全与业务边界优先，并在同一次任务中修订本页；不保留两套并行规则。

## 路径与方法

- 全局前缀为 `/api`（`main.ts` 的 `setGlobalPrefix('api')`）。业务接口使用 `/api/v1/...`（D1 拟用前缀）；`/api/health` 与 `/api/technical/*` 是已落地入口，不迁入 v1。
- 路径用小写、kebab-case 的复数名词：`/designs`、`/editing-contexts`、`/export-checks`。
- 层级表示从属关系，不超过两层：`/designs/{id}/trash`。路径里不放版本以外的业务数据，过滤、排序、分页用查询参数。
- 动作写成子资源加 `POST`：`/designs/{id}/trash`、`/designs/{id}/restore`、`/designs/{id}/copy-context`、`/exports/{id}/download`。不把动词拼进资源名。

| 方法 | 用途 | 幂等 | 本项目示例 |
| --- | --- | --- | --- |
| `GET` | 读取，不改状态 | 是 | `GET /api/v1/designs`、`GET /api/v1/operations/{id}` |
| `POST` | 创建，或执行动作 | 否，靠幂等操作号去重 | `POST /api/v1/designs`、`POST /api/v1/assets`、`POST /api/v1/exports` |
| `PUT` | 整体替换 | 是 | `PUT /api/v1/designs/{id}`（带预期修订） |
| `PATCH` | 部分修改 | 否 | 仅用于确有部分更新语义的接口，不默认使用 |
| `DELETE` | 删除 | 是 | 设计删除走回收站动作，不直接物理删除 |

## 版本

- 业务接口在路径前缀带主版本：`/api/v1/...`。
- 向后兼容的改动（新增可选字段、新增接口、新增错误码）不升版本；删字段、改字段类型、改字段或错误码含义必须升版本。
- 旧版本保留明确的下线期，并在响应头或契约文档标注；不在同一路径上悄悄改变字段含义。
- 错误码新增、重命名按接口变更处理：先改 `packages/contracts` 与服务端映射，再改调用方与测试，不保留双字段映射垫片。

## 请求

- 请求体与响应体都是 JSON，`Content-Type: application/json; charset=utf-8`。
- 字段名 camelCase；时间用 ISO 8601 UTC 字符串（如 `2026-12-15T08:00:00.000Z`）；带单位的量把单位写进字段名：`widthMm`、`fontSizeMm`、`rotationDeg`、`latencyMs`、`maxBytes`。当前业务不接交易，若后续出现金额一律用整数最小货币单位。
- 所有外部输入在服务端边界一次性解析并收窄为合法类型。当前依赖未引入 Zod，沿用显式解析函数模式（`parseDesignDocument`、`parseHealthReport`、`readErrorPayload`）；若后续引入 Zod，须先按依赖规则报批，类型从 schema 用 `z.infer` 推出，不手写一份再同步。
- 写请求只解析白名单字段，拒绝未知版本、额外字段、超量与不支持的字符/格式。操作者、归属、权限、模板版本、编辑上限、素材可访问性与商品状态一律由服务端从事实确定，不信客户端传来的价格、权限、状态或自报上限。
- 查询参数：分页用 `cursor` + `limit`（优先）或 `page` + `pageSize`，排序用 `sort=-createdAt`，过滤用字段名；上限写进配置，不写死在代码里。
- 请求体大小设上限；文件上传走单独接口 `POST /api/v1/assets`，不混进 JSON。上传内容在服务端按真实内容判断类型，限制见[后端规范](./02-后端规范.md)与 D1。
- 客户端不缓存敏感响应：本人数据响应带 `Cache-Control: no-store`（当前拦截器与过滤器已对所有响应统一设置），前端请求沿用 `cache: no-store`。

## 响应

### 信封

所有 JSON 响应（成功与失败）使用同一个信封，由 `ApiEnvelopeInterceptor`（成功）与 `ApiExceptionFilter`（失败）统一生成，Controller 只返回数据本身，不自己拼信封。

```json
{
  "ok": true,
  "data": { "status": "ok" },
  "meta": {
    "requestId": "r-2f6a1f0e-6a0b-4b4f-9c2c-5b9d5f4c8a11",
    "serverTime": "2026-12-15T08:00:00.000Z"
  }
}
```

```json
{
  "ok": false,
  "error": {
    "code": "not_found",
    "message": "请求的资源不存在",
    "details": { "reason": "resource_missing" }
  },
  "meta": {
    "requestId": "r-2f6a1f0e-6a0b-4b4f-9c2c-5b9d5f4c8a11",
    "serverTime": "2026-12-15T08:00:00.000Z"
  }
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `ok` | boolean | 成功 `true`，失败 `false`；与 HTTP 状态码方向一致 |
| `data` | 任意或 `null` | 仅成功时出现，是业务数据；无内容时为 `null` |
| `error` | object | 仅失败时出现：`code` 为稳定的英文蛇形标识，`message` 为中文安全提示，`details` 可选 |
| `meta.requestId` | string | 本次请求追踪号，当前由 `buildResponseMeta()` 生成 `r-` + UUID v4；与服务端日志和响应头一致 |
| `meta.serverTime` | string | 服务端处理完成时间，ISO 8601 UTC |

- **HTTP 状态码如实返回**，不用“一律 200”。代理、监控、缓存和重试都依赖状态码。唯一例外是健康检查：`GET /api/health` 固定返回 200，数据库不可用时由 `data.status = "degraded"` 表达，让页面能读取并展示真实状态。
- `meta.requestId` 同时写入响应头 `x-request-id`，未解析 body 时也能取到；当前实现始终生成新值，若后续沿用上游 `x-request-id`，必须先校验它是合法 UUID，否则重新生成，避免客户端传入任意字符串污染日志。
- 无内容的操作返回 200、`data` 为 `null`；信封存在时不使用 204。创建成功返回 201，`data` 是新资源。
- 不返回数据库内部字段、磁盘路径、连接信息、堆栈或未脱敏敏感原文。

### `data` 的形状

- `data` 是 JSON 对象，不是裸数组或裸字符串，便于以后加字段；无内容时为 `null`。
- 同一接口的 `data` 字段集合固定，没有值写 `null`，不省略。
- 列表分页信息放在 `data` 里：`{ "items": [], "nextCursor": null, "total": 0 }`；`total` 仅在确有必要时返回，避免每页都做昂贵计数。
- 文件生成、导出等任务的状态字段按 D1 的 `queued` / `running` / `succeeded` / `failed` / `cancelled` 表达，不伪造进度百分比。

### 不套信封的响应

以下响应不使用 JSON 信封，但仍在拦截器中设置 `x-request-id` 与 `Cache-Control: no-store`，并在本页登记：

- 二进制流与文件下载（当前 `GET /api/technical/text-output/font` 返回 `font/ttf`；后续导出下载走受控流，不暴露直链）。实现上用 `StreamableFile`，拦截器显式跳过包装。
- 外部系统规定了自己格式的回调接口，在适配层按对方格式处理，不把外部格式透传进内部。
- 非 JSON 响应，如 `/openapi.json` 本身（当前尚未引入 OpenAPI，见“接口清单与文档”）。

健康检查仍使用信封，只是状态码固定 200，不列入本条。

## 状态码

| 码 | 用于 | 本项目示例 |
| --- | --- | --- |
| 200 / 201 | 成功 / 已创建 | 读取、保存成功、创建成功 |
| 400 | 输入校验失败 | 未知文档版本、额外字段、缺少必填字段 |
| 401 | 未登录或会话无效 | 未登录访问需要身份的设计接口 |
| 403 | 已登录但无权限 | 普通管理员调用仅负责人可用的授权接口 |
| 404 | 资源不存在，或无权知道其存在 | 读取他人设计、默认关闭的技术检查入口、未知路由 |
| 409 | 状态或版本冲突 | 保存时预期修订不匹配、唯一性冲突 |
| 422 | 输入合法但业务规则不允许 | 超过编辑上限、份数已满、恢复已过期 |
| 429 | 触发限流 | 登录、上传、导出等敏感接口 |
| 500 | 服务端未预期错误 | 未捕获异常，统一 `internal_error` |

当前 `error-response.ts` 把 422 暂映射为 `invalid_request`；引入业务错误码时同步在 `packages/contracts` 与服务端映射中登记，让 422 返回对应的业务 `code`，不新增未登记的错误码。

## 错误格式

- 失败响应与成功响应共用同一信封，`data` 不出现，`error` 必填，可带 `details`。
- `code` 是稳定的英文蛇形标识，客户端按它分支；新增、重命名按接口变更处理。`ok` 保留给成功语义，不作为错误码。
- 已登记的通用错误码：`invalid_request`、`unauthorized`、`forbidden`、`not_found`、`conflict`、`internal_error`。
- D1 中的业务错误（`AUTH_REQUIRED`、`ACCOUNT_MISMATCH`、`REVISION_CONFLICT`、`PRODUCT_UNAVAILABLE`、`DESIGN_LIMIT_REACHED`、`EDITING_LIMIT_EXCEEDED`、`RESTORE_EXPIRED`、`RESOURCE_MISSING`、`EXPORT_FAILED`）落地时按现有小写蛇形约定登记，例如 `auth_required`、`revision_conflict`；D1 的大写名称只作语义占位。新增错误码必须同时改 `packages/contracts`、`apps/api/src/http/error-response.ts`、前端分支与测试，不允许前后端各自新增。
- `message` 写中文，带具体数值和下一步，不含堆栈、SQL、内部路径、凭据或其他账号信息；界面直接展示它并附 `requestId` 供排查。
- `details` 可选，只放界面可安全展示的上下文：校验失败时为字段路径到信息的映射；业务拒绝时放稳定原因码（如 `details.reason`）。不放原始请求、原始响应或数据库错误。
- 500 响应的 `code` 固定为 `internal_error`，`message` 为通用文案，细节通过 `requestId` 查日志。
- 未被业务代码捕获的异常和框架异常（未知路由、请求体解析失败等）由 `ApiExceptionFilter` 转换成信封，不返回框架默认格式。
- 未授权对象统一处理，不通过差异响应枚举他人的设计、素材或导出任务；无权知道其存在时返回 404。

## 幂等与重试

- 会产生副作用的写请求（首次保存、继续保存、删除、恢复、复制、导出创建、发布、交接等）支持 `Idempotency-Key` 请求头携带幂等操作号。服务端按请求人、动作、操作号与内容摘要去重：同号同内容返回第一次的结果，同号不同内容拒绝。去重结果保留期与客户端重试窗口匹配，不能回收后把同次首次保存变成第二份设计。
- 结果不明（超时、连接中断）时，客户端只查询 `GET /api/v1/operations/{id}` 核实待定、成功或失败及关联稳定编号，不自动重放写入；明确失败后由用户手动重试。
- 事件、回调类接口必须用幂等键去重，重复事件返回成功但不重复处理。
- `GET`、`PUT` 与状态动作按上表语义可安全重试；`POST` 创建类接口只有携带幂等操作号才可安全重试。接口文档逐项写明是否可重试。

## 鉴权与限流

- 接口默认需要鉴权，匿名接口单独列出并限制范围。当前匿名可访问的只有 `GET /api/health`；`/api/technical/*` 仅隔离合成数据实例在显式设置 `ENABLE_TECHNICAL_CHECKS=1` 时开启，默认 404，不能作为游客业务导出。
- 客户与后台会话按 D1 使用 HttpOnly Cookie 与受控同站策略（登录方式待商城资料修订确认）；令牌或会话凭据放请求头或 Cookie，不放 URL，不写日志，不进浏览器长期存储。若后续对第三方开放接口，使用 `Authorization: Bearer` 头。
- 每个接口都检查调用者对该资源的权限，不只检查是否登录；后台请求每次检查当前管理权，撤权后后续请求立即拒绝；账号 A 的设计不得被账号 B 保存、导出或接管。
- 写请求校验请求来源与防跨站请求标记（具体策略依赖正式域名与商城文档）。
- 登录、上传、导出等敏感接口限流；跨域只允许明确的来源。当前本机 API 只监听 `127.0.0.1`，前端经 Vite 代理 `/api` 访问，不放开任意来源。

## 与外部系统对接

- 现有商城的对外接口名称与能力尚未全部核实，不虚构其端点；外部字段名和格式只出现在适配代码里，翻译成内部类型后再向内传。
- 对外部请求设超时，记录请求标识便于对账；可重试操作必须幂等。
- 回调和事件都要验签，并校验时间戳防重放；登录关联状态与回跳来源在服务端复核。
- 定期对账：双方各自列出状态不一致的记录，由人工或脚本处理。
- 不修改现有商城代码；商城账号资料与平台会话材料不进入业务日志和浏览器长期存储。

## 接口清单与文档

每个接口必须写明：路径、方法、鉴权、请求 schema、响应 schema、错误 `code` 列表、是否可重试。当前未引入 OpenAPI/Orval，接口契约由 `packages/contracts` 类型、本规范与 D1 共同构成，不手写第二套与代码不一致的文档；若后续引入 OpenAPI，应由代码生成，前端再按生成物接入，避免两份契约漂移。

当前已落地接口：

| 接口 | 鉴权与开关 | 响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/health` | 匿名，始终可用 | 200 + 信封 | `data.status` 为 `ok` / `degraded`，数据库不可用时返回 `degraded`，不返回口令、连接目标或原始错误 |
| `GET /api/technical/text-output/font` | 仅 `ENABLE_TECHNICAL_CHECKS=1`，默认 404 | 二进制 `font/ttf`，不套信封 | 受控样例字体，校验摘要后返回 |
| `POST /api/technical/text-output` | 仅 `ENABLE_TECHNICAL_CHECKS=1`，默认 404 | 200 + 信封 | 合成数据技术检查，返回 `TextOutputResult`；不是客户导出链路 |

业务接口（会话、商品、编辑上下文、素材、设计、导出、操作核实、后台管理与记录）的路径与必需约束以 D1“接口与错误边界”为准，随对应切片落地并在本页或对应正文登记；接口变更在交付说明里标注是否向后兼容。

## 验收清单

1. 路径符合复数名词、层级不超过两层，业务接口带 `/api/v1`，动作是子资源加 `POST`。
2. 成功与失败都走信封，HTTP 状态码如实；Controller 没有手拼信封。
3. `meta.requestId` 与响应头 `x-request-id` 一致，日志可对应。
4. 输入在边界完成白名单解析，拒绝未知字段、未知版本和超量输入。
5. 错误 `code` 已在 `packages/contracts` 登记，`message` 为含数值与动作的中文安全提示，`details` 不含内部信息。
6. 有副作用的写请求支持幂等操作号，结果不明可经 `GET /api/v1/operations/{id}` 核实。
7. 每个接口校验调用者对具体资源的权限；未授权对象不泄露存在性；敏感响应 `Cache-Control: no-store`。
8. 新增或变更接口已同步契约类型、服务端映射、前端调用与测试，并说明是否向后兼容。
