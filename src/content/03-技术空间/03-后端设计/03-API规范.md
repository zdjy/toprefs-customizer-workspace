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
updated: '2026-12-19'
tags:
  - 商品定制
  - 技术方案
  - 接口契约
---
## 影响摘要

本规范约束 `apps/api` 对客户页面、管理后台与外部系统提供的 HTTP + JSON 接口，决定前后端怎样表达成功、失败、追踪号与可重试性。它不改变[商品设计平台方案 D1](../01-架构设计/02-商品设计平台方案.md)的业务规则，只把其中已确认的接口语义、错误边界和权限要求落成可执行的工程约定，客户与后台页面、前端请求层、接口测试和运维排查都按这一份执行。

本机“我的设计”支持读取本人用量和私有缩略图。导出重试绑定原保存修订，商品下架后每次取件都要确认。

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

- 二进制流与文件下载（当前 `GET /api/technical/text-output/font` 与 `GET /api/v1/editor-font` 返回 `font/ttf`；`GET /api/v2/designs/{id}/thumbnail` 成功时返回 `image/png`；后续导出下载走受控流，不暴露直链）。实现上用 `StreamableFile`，拦截器显式跳过包装。
- 外部系统规定了自己格式的回调接口，在适配层按对方格式处理，不把外部格式透传进内部。
- 非 JSON 响应，如 `/openapi.json` 本身（当前尚未引入 OpenAPI，见“接口清单与文档”）。

健康检查仍使用信封，只是状态码固定 200，不列入本条。

## 状态码

| 码 | 用于 | 本项目示例 |
| --- | --- | --- |
| 200 / 201 | 成功 / 已创建 | 读取、保存成功、创建成功 |
| 202 | 已接受、结果待生成 | 设计缩略图排队或生成中，稍后用同一修订重读 |
| 400 | 输入校验失败 | 未知文档版本、额外字段、缺少必填字段 |
| 401 | 未登录或会话无效 | 未登录访问需要身份的设计接口 |
| 403 | 已登录但无权限 | 普通管理员调用仅负责人可用的授权接口 |
| 404 | 资源不存在，或无权知道其存在 | 读取他人设计、默认关闭的技术检查入口、未知路由 |
| 409 | 状态或版本冲突 | 保存时预期修订不匹配、唯一性冲突 |
| 422 | 输入合法但业务规则不允许 | 超过编辑上限、份数已满、恢复已过期 |
| 429 | 触发限流 | 登录、上传、导出等敏感接口 |
| 500 | 服务端未预期错误 | 未捕获异常，统一 `internal_error` |
| 503 | 依赖暂不可用 | 缩略图文件读取异常（`ENOENT` 之外的错误） |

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

- 接口默认需要鉴权，匿名接口单独列出并限制范围。当前匿名可访问`GET /api/health`及T03的合成商品、编辑配置与样例字体（下表）；不开放保存、上传或导出；`/api/technical/*` 仅隔离合成数据实例在显式设置 `ENABLE_TECHNICAL_CHECKS=1` 时开启，默认 404，不能作为游客业务导出。
- 客户与后台会话按 D1 使用 HttpOnly Cookie 与受控同站策略（D5 原页平台代验，真实接入待批准）；令牌或会话凭据放请求头或 Cookie，不放 URL，不写日志，不进浏览器长期存储。若后续对第三方开放接口，使用 `Authorization: Bearer` 头。
- 每个接口都检查调用者对该资源的权限，不只检查是否登录；后台请求每次检查当前管理权，撤权后后续请求立即拒绝；账号 A 的设计不得被账号 B 保存、导出或接管。
- 写请求校验请求来源与防跨站请求标记（具体策略依赖正式域名与商城文档）。
- 登录、上传、导出等敏感接口限流；跨域只允许明确的来源。当前本机 API 只监听 `127.0.0.1`，前端经 Vite 代理 `/api` 访问，不放开任意来源。

## 与外部系统对接

**D5 商城登录（方案已确认，未联调）**：2026-12-15 核对项目方提供的 `TMart_API_v1.1.md` A01–A03、§7.2 和 `TMart_API_v1.1.openapi.yaml`。通用会话不是设计平台专用授权。双方批准环境、用途、期限、令牌隔离与撤销方式且具备 TLS 联调条件后才开放代验。

- 仅认证服务按需短暂处理用户主动提交的登录输入，不留存密码。A01 成功后用 A02 核实统一 `user.id` 一致，按商城来源与该标识确定归属。登录不携带设计文件，不自动重发。
- 商城令牌只供受控认证服务使用。`GET /api/v1/session` 只返回平台安全投影，敏感响应使用 `Cache-Control: no-store`。错误不透传商城原文。核验失败或身份不明时不续办。
- A02 返回 401 时使平台会话失效；退出使平台会话失效并经 A03 撤销当前商城令牌。撤销结果未知时如实提示，不承诺其他设备退出。

- 现有商城的对外接口名称与能力尚未全部核实，不虚构其端点；外部字段名和格式只出现在适配代码里，翻译成内部类型后再向内传。
- 对外部请求设超时，记录请求标识便于对账；可重试操作必须幂等。
- 回调和事件都要验签，并校验时间戳防重放；D5 平台代验不使用登录回跳。
- 定期对账：双方各自列出状态不一致的记录，由人工或脚本处理。
- 不修改现有商城代码；商城账号资料与平台会话材料不进入业务日志和浏览器长期存储。

## 接口清单与文档

每个接口必须写明：路径、方法、鉴权、请求 schema、响应 schema、错误 `code` 列表、是否可重试。当前未引入 OpenAPI/Orval，接口契约由 `packages/contracts` 类型、本规范与 D1 共同构成，不手写第二套与代码不一致的文档；若后续引入 OpenAPI，应由代码生成，前端再按生成物接入，避免两份契约漂移。

当前已落地接口：

| 接口 | 鉴权与开关 | 响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/health` | 匿名，始终可用 | 200 + 信封 | `data.status` 为 `ok` / `degraded`，数据库不可用时返回 `degraded`，不返回口令、连接目标或原始错误 |
| `GET /api/v1/session` | T05-A 匿名，无参数，禁止缓存 | 200 + `SessionResult` 信封 | `data.status` 仅 `unavailable`；不创建会话。额外查询参数 400 `invalid_request`，异常 500 `internal_error`。只读可手动重查，不自动重试 |
| `GET /api/v1/practice/products` | 匿名，仅合成模板 | 200 + `ProductListResult`信封 | `items`仅id/name/synthetic，不冒充真实商品 |
| `POST /api/v1/practice/editing-contexts` | 匿名，仅合成模板 | 200 + `EditingContextResult`信封 | 请求仅productId，返回商品版本和上限；额外字段400/未知商品404；纯配置读取可重取，无持久副作用，不签发可保存凭据 |
| `GET /api/v1/editor-font` | 匿名 | 二进制font/ttf | 固定摘要OFL样例字体，无生成能力 |
| `GET /api/technical/text-output/font` | 仅 `ENABLE_TECHNICAL_CHECKS=1`，默认 404 | 二进制 `font/ttf`，不套信封 | 受控样例字体，校验摘要后返回 |
| `POST /api/technical/text-output` | 仅 `ENABLE_TECHNICAL_CHECKS=1`，默认 404 | 200 + 信封 | 合成数据技术检查，返回 `TextOutputResult`；不是客户导出链路 |

T03已登记的合成编辑接口详见[游客平面编辑](../01-架构设计/05-游客平面编辑.md)，保持T02契约兼容。其余业务接口（真实登录、真实商品、可信保存上下文、素材、设计、导出、操作核实、后台管理与记录）的路径与必需约束以 D1“接口与错误边界”为准，随对应切片落地并在本页或对应正文登记；接口变更在交付说明里标注是否向后兼容。

### T04 控制操作技术检查

仅限单一合成主体的本机测试实例：NODE_ENV=test、ENABLE_TECHNICAL_CHECKS=1、回环地址的 customizer_test 库及预先建立的 CONTROL_CHECK_DIR 缺一不可，接口默认 404。真实账号、管理授权和业务操作查询尚未接入。业务工程运行 `npm run test:integration -- control-records` 和 `npm run test:e2e -- operation-status` 可用临时目录及隔离库复验。

- POST /api/v1/technical/control-records：只接收 operationId、targetId（小写 UUID）、action（grant 或 revoke）和 expectedVersion（0 至 2147483646 的整数）。同号同内容可由测试程序显式续办，同号异参返回 409 conflict。
- GET /api/v1/technical/control-records/:id：仅查询原操作号，绝不补写。未找到返回 404 not_found。两接口参数错误为 400 invalid_request，服务异常为 500 internal_error。超时或响应不可信时保留操作号，禁止自动重放。
- 200 信封 data 为 { operationId, status }。pending 表示正在处理，failed 表示版本不符或目标已有待办，unknown 表示尚不能核实，succeeded 要求数据库已完成且两份外部记录均匹配。技术页 /technical/operation-status 只创建新的模拟授权或按号读取，历史成功回执不代表当前权限。

### 商品与设计绑定（D6 本机复验）

以下路径以 /api/v1 为前缀。当前 T03 合成接口与 M2 练习入口只用于原场景，不能签发用于保存的上下文。v1 基线见 [平台方案](../01-架构设计/02-商品设计平台方案.md#d6-商品与设计绑定)。

| 方法与路径 | 服务端约束 |
| --- | --- |
| GET /catalog-mode、GET /product-images/{name} | 查询目录开关；按内容摘要和扩展名读取商品展示图，与客户原件分开 |
| GET /products、GET /products/{id} | 目录和详情均从平台已上架版本投影选品字段。支持名称搜索和原商品号直达，不随身份模拟开关切换数据源 |
| POST /editing-contexts | 只接收 productId 和 variantId。校验归属、状态和映射，绑定款式、规格、模板及上限版本。没有合法规格或映射时拒绝，不创建已保存设计 |
| POST /design-assets/{local}、GET /design-assets/{local} | 本人上传私有原件，上传不计为保存。相同编号、相同摘要重传会核验并修复原件、刷新暂存时间；摘要不同拒绝。仅已关联的原件可按归属读取 |
| GET /design-operations/{operation} | 写入结果不明时按本人操作号查询。仅查询返回 404 时提示用户手动重试原快照，沿用同一操作号；查询失败则保留操作号继续核对 |
| POST /designs、PUT /designs/{id} | 首次保存从有效上下文取得商品组合；覆盖时校验归属和预期修订，禁止替换组合。写入事务中复核上架状态，成功返回设计编号与修订 |
| GET /designs、GET /designs/{id} | 仅本人可读，按固定版本取商品、规格、展示图与最后保存的内容，资源缺失不回退到新版。列表、详情、素材及操作回执逐次校验归属，私有响应禁止缓存 |

写入设计返回 404 表示保存所需资源不可用。解除旧快照绑定，用户下次点击保存时按当前画布重新上传图片并使用新操作号。写入返回 410 时保留原画布并转为只读。用户可点“检查上架状态”，通过 `GET /products/{id}` 确认重新上架后继续编辑，保留原上下文和版本，提交时仍在事务内复核。

目录模式下，API 启动时和每小时回收超过 24 小时的未引用暂存原件。清理与上传、保存使用同一账号锁，取得锁后复核时效和全部修订引用，不依赖用户再次上传。

### D8 商品与账号接口

**T7 已在本机实现，真实商城未联调。** 使用 `tools/import-catalog.cjs --offline` 读取 `fixtures/mock/mall/tmart/offline.json` 中的 `catalog`、按商品号索引的 `details` 和指向已核验快照文件的 `images` 映射。已有开发目录需要显式 `--refresh` 才会重新导入。商品级练习模板按本批次 `--product-template=编号` 配置，刷新时需再次指定。导入仅处理明确提供的条目；图片 404 映射为空，商品详情 404 且标记 not_found 时下架，503 或未登记的资源引用使本批失败。在线退避重试待真实联调。

 依据项目方提供的 TMart API v1.0 §3–5、v1.1 §1–4 与 §7（2026-12-16 核对）。[模板绑定与兼容规则](../01-架构设计/02-商品设计平台方案.md#d8-商品与账号契约)适用于 v2；v1 和 M2 保持原规格要求。

商品、编辑上下文及受影响的设计接口使用 /api/v2 前缀，沿用平台信封、分页、幂等与归属校验。上游整数 ID 无损转为规范十进制字符串，精度丢失则拒绝。主商品及规格各自保留 sku，空串归 null，均不作为键。

- GET /products、GET /products/{id}：匿名读取上架版本，支持名称、编号与分类筛选。P01 的 `categories[].id/name` 支持分类筛选，商品保留 `categoryId`（可空）、`category`、`brand`、`summary`，P02 补 `description` 与主商品 `sku`。无分类仍可在全部商品中找到，缺描述隐藏对应区域，详情以文本展示。仅目录提供的 `featured` 不因详情缺字段而清空。
- `POST /api/v2/editing-contexts` 仅收 `productId` 与必须显式提交的 `variantId`（字符串或 null），如 `{"productId":"6","variantId":null}`。缺键、伪造规格、跨款或有规格传 null 返回 400；模板不可用 409，下架 410。响应含 `contextId`、商品、`variantId`、`context`。目录返回商品及各规格的 `designable`，服务端仍复核，售罄和空价格不单独限制设计。
- POST /designs、PUT /designs/{id}：首次保存按有效上下文固定组合，覆盖校验预期修订与原绑定，写入时复核归属及上架状态。
- GET /designs、GET /designs/{id}：仅本人、禁止缓存。按保存版本投影商品、可空 variantId、展示图与修订；缺旧资源不补用新版。

| 来源字段 | 平台契约与展示 |
| --- | --- |
| `variants[].name / color / optionType / accessory / sku` | 保留结构化属性，未设置维度归 null；`label` 仅展示，优先名称，其次有效维度，重名用编号区分。旧快照 `size / model` 分别保留，不推断商城规格含义 |
| `originalPrice / salePrice`、变体 `price` | 人民币十进制字符串或 null；快照商品 `price` 对应 `salePrice`。选中变体后显示其价格，空价显示“价格待定”，不代填主价或零；真实零价与空价分开 |
| 商品、变体 `stock` | 分开保留非负整数；快照缺失为未知，不汇总猜测。当前层库存为 0 才显示售罄，未知不显示可购承诺 |
| `imageUrl`、快照 `image` | 相对地址按批准的商城服务地址解析，转换为平台可用图片引用。变体无图回退主图，再缺用占位图；不持久化临时签名地址。商品展示图不自动用作画布或生产底图 |

商品 404 从新建设计入口移除，图片 404 回退。上游 503 保留上次完整版本、退避重试，未取全不覆盖已发布数据。明确为空的图片与已登记文件损坏分开处理，后者沿用导入失败回滚。无真实接入条件时只用本机样例验证适配。

**v1 兼容边界。** 旧版无法表示的商品或设计（如空价格、商品级设计）返回 HTTP 409，`error.code` 为 `conflict`，`error.details.reason` 为 `client_upgrade_required`，提示“请升级客户端后再打开商品或设计”。不返回不兼容数据，禁止缓存。客户端应优先识别该原因，不应提示重试或缺少模板。普通模板冲突不带此标记。

**本人会话。** 沿用 D5 身份核验，服务端将 `user.id` 映射为 `externalUserId`，用户名称优先有效 `displayName`，其次 `username`，疑似私人联系方式用安全称呼替代。本人会话保留 `id/name`，可增加 `membership: { label, active, expiresOn } | null`。仅展示商城声明的会籍状态、等级名称和可选北京时间到期日期；`active` 以商城为准，`tier` 不推算权益。空会籍隐藏，失效不展示有效标记，切换账号或退出时清除旧资料。不复制邮箱、会员编号、完整用户报文到设计或浏览器；本人响应禁缓存。会籍不授予管理权限，不改变保存份数、导出资格或价格。未获商城权益规则与价格接口前不计算折扣。真实联调仍受 T05-B 限制。

### D10 本机商城认证（本机复验通过）

依据 TMart API v1.1 与配套 OpenAPI A01–A03。平台 POST /api/v1/session 只接收 identifier（用户名、邮箱、已验证大陆手机号，最长 180）和 password（最长 512），GET、DELETE 和同源、取消约束沿用 M2。开发/测试显式开启后，只由平台服务端请求回环商城 /api/mobile/v1/refone 下的 POST /sessions（token、expiresIn 秒、user）、GET /me（user）与 POST /logout（ok: true）。后两者使用 Bearer。校验两次整数 user.id 一致后才建立平台会话。旧练习账号按固定编号映射，来源隔离。商城错误为 error.code、error.message，429 等待 15 分钟；平台仅返回安全信封，凭据不下发。正式联调仍受 D5 限制。

### 本机商城模拟契约（M2）

以下约定仅在显式启用的本机开发、测试实例适用。默认关闭，仍按 T05-A 返回 unavailable。

| 路径（相对 /api/v1） | 行为 |
| --- | --- |
| GET /session | guest、expired 或 authenticated；已登录附模拟 id、name 和可选安全会籍 membership。响应 no-store |
| POST /session、DELETE /session | 同源且带 X-Mall-Action: same-origin；提交虚构 identifier、password 或退出。页面为登录生成随机 X-Mall-Attempt；取消时 DELETE 携带同一标识，仅撤销匹配的当前会话。普通退出不携带该标识。HttpOnly、SameSite=Strict，换号更新会话。失败 401，模拟超时 504 |
| GET /mall/products、GET /mall/products/:id | 匿名。目录按 q 搜索名称，纯数字精确匹配商品 ID。快照返回 id、name、image、price、summary、variants；规格含 id、label、price、soldOut 和可选 image。空数组只展示，售罄仍可练习。合成回归样品仅编号直达，沿用示意图和规格标签 |
| GET /mall/images/:name | 匿名，仅返回快照登记的 PNG 或 WebP 文件流。未知名称 404，不重试。关闭模拟后不注册 |
| POST /mall/editing-contexts | 仅接受 productId、variantId；无公开规格或归属不符返回 400；校验归属和上架状态后返回 product、variantId、context。模拟期间原模板直达接口不可绕过此检查 |

商品不存在 404、下架 410、无映射样品 409、查询超时 504、非法规格 400。模拟异常按 HTTP 状态区分，不作为真实商城接口承诺。

### T07 本机设计管理契约（实施中）

设计列表和详情 v2 增加设计名 designName，未命名时以商品名展示。以预期修订保存，改名与内容在同一事务中写入。冲突 409 必须保留本地内容，明确放弃后重开，或在新上下文另存。复制、另存均由本人发起，继承原商品版本和规格，首次手动保存时计入当前账号份数；满额不阻止更新。相同操作编号与相同内容重试只返回原回执。

## 本机制版检查与下载

预检响应的 `listed` 为当前商品上架状态，随检查号绑定。下架不撤销已保存修订的导出权限。商品下架或存在低清风险时，创建和下载均须提交 `confirmed: true`，否则返回 400。两项并存时，前端须先后取得已保存版本确认和低清风险确认。

创建或下载时，服务端发现当前上下架状态与绑定值不符，立即作废该检查号并返回 409。即使随后恢复原状态，也须重新预检。新任务事务提交成功后才绑定检查号；仅事务回滚时可用同一有效检查号和操作号重试。

**D11 方案 A 本机已签收。** 下表路径沿用 `/api/v1`。检查、创建、查询和下载均按服务端当前身份、对象归属及商品状态授权。检查号与风险确认通过请求体提交，响应使用 `Cache-Control: no-store`。 预检提交 `purpose`、`revision`，重下时附 `jobId`。创建和下载均传 `checkId` 和布尔值 `confirmed`，下载键为 `production`。

| 接口 | 客户侧练习包约定 |
| --- | --- |
| `POST /designs/{id}/export-checks` | 对保存修订生成检查号、到期时间及低清清单。绑定身份来源、账号、设计、修订、用途和风险摘要。10 分钟到期或失效后回收。重下时按目标任务固定修订重查 |
| `POST /exports` | 制版用途为 `production`。提交操作号、设计、修订、有效检查号，有低清项时须确认。重复操作同参返回原任务，异参返回 409。检查号绑定该任务 |
| `GET /exports/{id}` | 成功后提供单个 ZIP 文件项。效果图用途沿用逐图清单 |
| `POST /exports/{id}/download` | 校验任务有效期、固定版本、整包摘要及本次检查和风险确认。首次连续下载可用创建时的有效检查号，发送前原子核销。再次请求须重新检查，低清项重新确认。仅通过受控流交付 |

日志及文件清单排除检查号、凭据、联系方式和内部路径。参见[D11 流程](../01-架构设计/02-商品设计平台方案.md#d11-本机制版练习包)。

## 本机平面效果图（D9 / T8）

仅限本机目录与模拟账号。沿用保存的预期账号头、同源写入校验、禁缓存和错误信封。采用异步任务，便于核实中断和重复请求。

- `POST /api/v1/exports` 传入 `{operationId, designId, revision, purpose: 'effect'}`。同一账号按原操作号和参数重放时优先返回原任务，即使另窗已保存新版。新建仅接受本人当前修订。操作号参数冲突、修订过期或已有任务生成中时返回 409。创建冲突后清除旧请求，下次手动重试重新核对所选修订。
- GET /api/v1/exports/{id}：与创建均返回 {jobId, revision, status, files}。状态使用术语表。仅整套成功后返回文件清单（每项含 key, name, width, height）。
- `POST /api/v1/exports/{id}/download` 传入 `{key, confirmed}`。`confirmed` 可省略，提供时必须是布尔值。上架时兼容仅传 `{key}`。服务端在读文件前和返回前核对商品状态，下架时须传 `confirmed: true`，否则返回 400。逐次核对身份、归属、有效期与整套文件完整性，成功返回单张 PNG。文件键只匹配任务清单。过期或非本人任务返回 404。

## 本人设计用量

`GET /api/v2/design-usage` 返回 `{ used, limit }`。服务端逐次校验本人身份和预期账号，响应禁止缓存。筛选和排序不改变 `used`。

| 情况 | HTTP | 响应 |
| --- | --- | --- |
| 本人有效会话 | 200 | `{ ok: true, data: { used, limit }, meta }` |
| 未登录或会话过期 | 401 | 标准错误信封 |
| 预期账号不符 | 403 | 标准错误信封 |

本机 `limit` 固定为 100 份。全站默认值和账号例外配置仍待后台功能实施。

## 本机设计缩略图

仅限本机目录与模拟账号，沿用预期账号头、禁缓存和错误信封。列表契约未变：`GET /designs` 仍只返回 `designId`、`revision`、`updated`、`listed`、`product`、`variantId` 与 v2 的 `designName`，不内嵌缩略图地址；客户端按 `designId` 与当前 `revision` 拼接读取路径。

- 路径：`GET /api/v2/designs/{id}/thumbnail?revision=N`（控制器同时注册 `v1` 与 `v2`）。`{id}` 须为小写 UUID，否则 400；未配置 `catalogDir` 时 404。
- 参数：必须且只能有查询参数 `revision`，值为无前导零的正整数十进制字符串（`^[1-9][0-9]*$`）且不超过 `2147483647`；重复参数、额外参数、`0`、负数、小数或超上限均返回 400 `invalid_request`。
- 身份：未登录或会话过期返回 401；已登录但 `X-Expected-Account` 与当前会话账号不一致返回 403；其他账号的设计、不存在的设计与无权知道的资源统一 404。

| 条件 | HTTP | 响应 |
| --- | --- | --- |
| 归属本人且 `revision` 等于设计当前修订，缩略图排队或生成中 | 202 | 信封 `{ ok: true, data: { status: 'pending' }, meta }` |
| 同上，当前修订的 PNG 已发布 | 200 | `image/png` 二进制流，不套信封，带 `Cache-Control: no-store` 与 `x-request-id` |
| 非归属账号、设计不存在、`revision` 不是当前修订（含更早的历史修订），或当前修订 PNG 缺失（含生成失败后） | 404 | 错误信封 |
| 当前修订 PNG 读取出现 `ENOENT` 之外的错误 | 503 | 错误信封 |

- 202 只在归属与当前修订校验通过、且该修订仍在进程内待处理表时返回；待处理表按设计只保留最新请求修订，新保存替换旧排队任务。
- 生成失败后任务移出待处理表且不产出文件，读取返回 404，保存本身仍成功且详情可读；GET 不触发重新生成。
- 所有状态响应（含 202、400、401、403、404、503）由拦截器与异常过滤器统一带 `Cache-Control: no-store`；保存成功后的异步入队与幂等重放不重复入队，缩略图不创建导出任务记录。
- `POST /api/v2/designs/{id}/thumbnail?revision=N`。用户在缺图、超时或解码失败后手动触发，携带同源写操作头与预期账号。复用 GET 的修订参数和归属校验，只接受本人当前修订，返回 202 和 `pending` 数据。相同设计和修订仍在排队时合并请求，不创建保存修订、导出任务或新设计。客户端再次 GET 查看结果。
- 私有目录、修订绑定与保守清理规则见[商品设计平台方案](../01-架构设计/02-商品设计平台方案.md#设计卡片缩略图)。

## 验收清单

1. 路径符合复数名词、层级不超过两层，业务接口带 `/api/v1`，动作是子资源加 `POST`。
2. 成功与失败都走信封，HTTP 状态码如实；Controller 没有手拼信封。
3. `meta.requestId` 与响应头 `x-request-id` 一致，日志可对应。
4. 输入在边界完成白名单解析，拒绝未知字段、未知版本和超量输入。
5. 错误 `code` 已在 `packages/contracts` 登记，`message` 为含数值与动作的中文安全提示，`details` 不含内部信息。
6. 有副作用的写请求支持幂等操作号，结果不明可经 `GET /api/v1/operations/{id}` 核实。
7. 每个接口校验调用者对具体资源的权限；未授权对象不泄露存在性；敏感响应 `Cache-Control: no-store`。
8. 新增或变更接口已同步契约类型、服务端映射、前端调用与测试，并说明是否向后兼容。
