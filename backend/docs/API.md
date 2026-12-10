# 多平台视频解析器 API 文档

## 概述

视频解析器后端提供 RESTful API，用于解析抖音、Bilibili 普通公开视频链接并下载视频/音频内容。

**基础地址**: `http://localhost:3000`

**内容类型**:

- 普通接口默认返回 `application/json`
- 下载接口成功时返回文件流
- SSE 流式接口返回 `text/event-stream`

---

## 通用说明

### 速率限制

- 普通解析接口：每分钟 20 次请求
- AI 对话接口 `POST /api/ai/chat`、`POST /api/ai/chat/stream`：每分钟 10 次请求
- 健康检查接口 `GET /api/health` 不走普通 `/api` 限流
- 超出限制返回：429 Too Many Requests

### 统一响应格式

普通 JSON 接口统一返回以下结构：

**成功响应**:
```json
{
  "code": 200,
  "message": "success",
  "data": {}
}
```

**失败响应**:
```json
{
  "code": 400,
  "message": "错误描述信息",
  "data": null
}
```

字段说明：

- `code`：数字响应码，成功时为 `200`，失败时尽量与 HTTP 状态语义保持一致。
- `message`：面向调用方的简要说明。
- `data`：业务数据；失败时通常为 `null`。

业务可预期失败返回 HTTP 200，并通过非 `200` 的 `code` 表达失败原因。参数错误、限流、未知系统异常等非业务异常保留对应 HTTP 状态码。

文件下载接口和 SSE 流式接口不强制包装为普通 JSON 响应；其中 `/api/ai/chat/stream` 在 SSE 建立前的参数错误仍返回统一 JSON。

### 错误码

| code | 常量 | HTTP 状态码 | 类型 | 说明 |
| --- | --- | --- | --- | --- |
| `200` | `OK` | 200 | 成功 | 请求成功 |
| `400` | `VALIDATION_ERROR` | 400 | 非业务异常 | 参数错误 |
| `500` | `PARSE_FAILED` | 200 | 业务异常 | 视频解析失败 |
| `500` | `VIDEO_UNAVAILABLE` | 200 | 业务异常 | 视频资源不可用 |
| `500` | `DOWNLOAD_RESOURCE_MISSING` | 200 | 业务异常 | 下载资源缺失 |
| `500` | `AI_CHAT_FAILED` | 200 | 业务异常 | AI 对话业务失败 |
| `429` | `RATE_LIMITED` | 429 | 非业务异常 | 请求过于频繁 |
| `500` | `INTERNAL_ERROR` | 500 | 非业务异常 | 未知系统异常 |
---

## API 接口

### 1. 健康检查

检查服务是否正常运行。

**请求**:
```
GET /api/health
```

**响应示例**:
```json
{
  "code": 200,
  "message": "Service is running",
  "data": {
    "timestamp": "2024-01-01T12:00:00.000Z"
  }
}
```

---

### 2. 解析视频链接

解析视频 URL，获取视频信息（标题、作者、封面、视频链接、音频链接等）。当前支持抖音视频链接和 Bilibili 普通公开视频链接。

**请求**:
```
POST /api/parse
Content-Type: application/json

{
  "url": "https://www.bilibili.com/video/BV1TF8G6oERL/"
}
```

**参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| url | string | 是 | 抖音视频链接（支持短链接）或 Bilibili 普通视频页链接（支持 `b23.tv` 短链接） |

**响应示例**:
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "source": "puppeteer",
    "platform": "douyin",
    "title": "视频标题",
    "author": "作者昵称",
    "cover": "https://.../cover.jpg",
    "duration": 15000,
    "videoUrl": "https://.../video.mp4",
    "videoBackupUrls": ["https://.../video.mp4"],
    "videoCodec": "h264",
    "videoFormat": "mp4",
    "videoWidth": 1080,
    "videoHeight": 1920,
    "videoBitRate": 1944887,
    "videoSource": "play_addr_h264",
    "videoExpiresAt": 1786082767,
    "video265Url": "https://.../video-h265.mp4",
    "audioUrl": "https://.../audio.mp3",
    "audioBackupUrls": ["https://.../audio.mp3"],
    "audioType": "music",
    "audioReady": true
  }
}
```

**响应字段说明**:
| 字段 | 类型 | 说明 |
|------|------|------|
| platform | string | 平台标识：`douyin` 或 `bilibili` |
| source | string | 数据来源：`http_detail`、`puppeteer`、`bilibili_playurl` 或第三方 API（如 `xinyew`、`jxcxin`、`devtool`） |
| shareUrl | string | 规范化后的平台页面 URL（可选） |
| referer | string | 下载媒体资源时需要使用的 Referer（可选） |
| userAgent | string | 下载媒体资源时建议使用的 User-Agent（可选） |
| title | string | 视频标题 |
| author | string | 作者昵称 |
| cover | string | 封面图片 URL |
| duration | number | 视频时长（毫秒） |
| videoUrl | string | 默认兼容的视频下载链接，优先 H.264 MP4 |
| videoBackupUrls | string[] | 视频备用下载链接（可选） |
| videoCodec | string | 视频编码，例如 `h264`、`h265`（可选） |
| videoFormat | string | 视频格式，例如 `mp4`（可选） |
| videoWidth | number | 视频宽度（可选） |
| videoHeight | number | 视频高度（可选） |
| videoBitRate | number | 视频码率（可选） |
| videoSource | string | 视频来源字段，例如 `play_addr_h264`、`play_addr`、`bit_rate`（可选） |
| videoExpiresAt | number | 视频 CDN URL 过期时间，Unix 秒（可选） |
| videoWatermarkRisk | boolean | 视频来源可能带水印时返回 `true`（可选） |
| videoMimeType | string | 视频流 MIME 类型；Bilibili 常见为 `video/mp4`（可选） |
| video265Url | string | H.265 候选视频链接；默认不作为 `videoUrl`，调用方确认支持 H.265 后再使用（可选） |
| video265BackupUrls | string[] | H.265 备用链接（可选） |
| video265Codec | string | H.265 候选编码，通常为 `h265`（可选） |
| audioUrl | string | 音乐/BGM 音频链接（可选） |
| audioBackupUrls | string[] | 音乐/BGM 备用链接（可选） |
| audioType | string | 音频语义类型，当前为 `music` 表示作品音乐/BGM（可选） |
| audioTitle | string | 音乐/BGM 标题（可选） |
| audioAuthor | string | 音乐/BGM 作者（可选） |
| audioReady | boolean | 是否有可用的音乐/BGM 音频 |
| audioMimeType | string | 音频流 MIME 类型；Bilibili 常见为 `audio/mp4`（可选） |
| audioFormat | string | 音频下载扩展名；Bilibili 常见为 `m4a`（可选） |
| requiresMuxing | boolean | 是否需要服务端合并音视频流；Bilibili DASH 视频通常为 `true` |
| bilibili | object | Bilibili 专属元数据（可选） |
| bilibili.bvid | string | Bilibili 视频 BV 号（可选） |
| bilibili.aid | number | Bilibili 视频 aid（可选） |
| bilibili.cid | number | 当前解析分 P 的 cid（可选） |
| bilibili.page | number | 当前解析分 P 的页码，默认第 1 P（可选） |
| bilibili.part | string | 当前分 P 标题（可选） |
| bilibili.quality | number | 播放接口返回的清晰度标识（可选） |
| puppeteerDiagnostics | object | 抖音 Puppeteer 解析诊断信息（可选） |
| puppeteerDiagnostics.detailResponseEmpty | boolean | 详情接口是否返回过空响应；后续收到有效详情时清零 |
| puppeteerDiagnostics.detailFailureReason | string | 详情失败原因，取值见下方抖音说明 |
| puppeteerDiagnostics.pageVerificationRequired | boolean | 页面是否出现要求安全验证的验证码 iframe |
| puppeteerDiagnostics.sessionConfigured | boolean | 是否配置 Cookie 或持久会话目录，仅返回布尔值 |
| puppeteerDiagnostics.persistentSession | boolean | 是否启用专用持久会话目录 |
| fallbackReason | string | Puppeteer 失败后进入第三方 API 兜底的原因（可选） |

**抖音说明**:

- DOM 加载完成后默认继续等待详情最多 8 秒，可通过 `POST_LOAD_DETAIL_WAIT_MS` 调整。导航失败时，如果主文档尚未返回最终响应且未观察到详情请求或响应，直接进入第三方兜底。页面已有响应或详情请求时，仍保留等待窗口，收到有效详情立即返回。
- Puppeteer 和 HTTP detail 路径只有取得视频或音频地址才算成功，不会将仅含页面标题 / 封面的页面壳当作可下载结果。
- `detailFailureReason` 可能为 `empty_response`、`login_required`、`access_denied`、`invalid_json`、`status_error` 或 `detail_missing`；详情成功时为空字符串。
- HTTP 200 + 空正文可能是平台访问限制，不等同于视频解析成功。安全验证 / 登录要求需要在平台允许的浏览器环境中处理，服务不自动完成验证码。
- 可在本地 `backend/.env` 设置 `DOUYIN_COOKIE`。HTTP 详情请求优先使用专用浏览器会话中的 Cookie，读不到时使用该配置，两者皆空时匿名请求。详情请求只向固定的抖音 HTTPS 地址发送 Cookie，Puppeteer 将手动配置注入 `.douyin.com` 域。会话过期或浏览环境变化时，抖音仍可能拒绝直连。
- `DOUYIN_BROWSER_USER_DATA_DIR` 用于专用持久会话目录，服务在任务结束时保留浏览器存储。不要使用日常 Chrome 的用户目录，也不要将会话目录放入仓库。
- 桌面环境可将 `DOUYIN_BROWSER_HEADLESS=false`，让服务使用可视浏览器；无显示器的服务器保持 `true`，否则 Chromium 可能无法启动。
- 第三方兜底也失败时，`message` 和 `data.fallbackReason` 保留主链路识别的受限或超时原因，第三方错误保存在 `data.thirdPartyError`。

**初始化专用抖音会话（桌面环境）**:

1. 停止后端服务，在 `backend/.env` 设置专用目录，例如 `DOUYIN_BROWSER_USER_DATA_DIR=/home/用户名/.douyin-parser/browser-session`；Windows 可使用 `C:/Users/用户名/.douyin-parser/browser-session`。
2. 设置 `DOUYIN_BROWSER_HEADLESS=false`，使服务与初始化时都使用可视浏览器；使用专用目录时将 `DOUYIN_COOKIE` 留空，避免旧 Cookie 覆盖已验证的会话。可通过 `DOUYIN_BROWSER_EXECUTABLE_PATH` 指定本机 Chrome / Chromium，初始化和服务应使用相同的浏览器和目录。
3. 在 `backend/` 运行 `pnpm douyin:session https://www.douyin.com/video/作品ID`，在打开的窗口中手动登录。命令检测到登录会话后会自动关闭浏览器并退出。
4. 终端提示会话已保存后，运行 `pnpm start`。平台是否允许解析该作品，以实际解析结果为准。

会话失效后可停止后端并重新初始化。无显示环境时无法运行手工初始化命令；Cookie / 专用目录仍可能受到 IP、会话及平台策略限制。本功能不自动完成验证码。

**Bilibili 说明**:
- 第一版支持未登录即可访问的普通公开视频，默认解析第 1 P。
- 支持 `b23.tv` 短链接跳转解析，短链跳转结果会按配置短期缓存。
- Bilibili 播放流来自 DASH，`videoUrl` 和 `audioUrl` 通常是分离的临时 CDN URL。
- Bilibili 视频下载会在服务端使用 FFmpeg 合并视频流和音频流，返回带声音的 `.mp4` 文件。
- 若接口没有返回可用音频流，Bilibili 解析/视频下载会失败，不会返回无声 video-only 文件。

**错误响应**:
```json
{
  "code": 400,
  "message": "URL is required",
  "data": null
}
```

---

### 3. 下载视频/音频

下载视频或提取音频。直接传入平台视频页链接，接口会自动解析并下载。已解析过的视频会从缓存获取，无需重复解析。

**请求**:
```
GET /api/download?type=video&url=https://v.douyin.com/xxxxx/
GET /api/download?type=audio&url=https://v.douyin.com/xxxxx/
GET /api/download?type=video&url=https://www.bilibili.com/video/BV1TF8G6oERL/
GET /api/download?type=audio&url=https://www.bilibili.com/video/BV1TF8G6oERL/
```

**查询参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| type | string | 是 | 下载类型：`video` 或 `audio` |
| url | string | 是 | 抖音视频分享链接（支持短链接）或 Bilibili 普通视频页链接（支持 `b23.tv` 短链接） |
| title | string | 否 | 文件名（不含扩展名），默认使用视频标题 |

**注意**: 接口只接受平台页面 URL，不接受直接的媒体文件链接（如 .mp3、.mp4、.m4a 等）。Bilibili `type=video` 会合并 DASH 视频流和音频流后返回 `.mp4`；`type=audio` 优先返回 DASH 音频流对应的 `.m4a`。

#### 缓存机制

- 解析结果基于**平台 + 视频 ID** 进行缓存
- 缓存有效期：默认 1 小时（可配置），且不会超过视频 CDN URL 过期时间；过近过期的结果不写入缓存
- 相同视频重复下载时，直接从缓存获取解析结果，无需重新解析

#### 响应

- 成功：返回文件流。视频为 `video/mp4`；抖音音频通常为 `audio/mpeg`；Bilibili DASH 音频为 `audio/mp4`（`.m4a`）
- 失败：返回 JSON 错误信息

**错误响应示例**:
```json
{
  "code": 400,
  "message": "type and url are required",
  "data": null
}
```

**其他常见错误**:

```json
{
  "code": 400,
  "message": "Invalid URL type. Please provide a supported platform video page URL, not a direct media file URL.",
  "data": null
}
```

```json
{
  "code": 400,
  "message": "Invalid type. Must be \"audio\" or \"video\"",
  "data": null
}
```

---

### 4. AI 对话解析

通过自然语言与 AI 交互，自动识别消息中的抖音链接或分享文案，并调用解析能力返回结果。

**请求**:
```http
POST /api/ai/chat
Content-Type: application/json

{
  "message": "帮我解析这个抖音链接 https://v.douyin.com/xxxxx/",
  "sessionId": "optional-session-id"
}
```

**参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| message | string | 是 | 用户输入的自然语言消息，可包含抖音链接或分享文案 |
| sessionId | string | 否 | 会话 ID，不传时由后端生成 |

**响应示例**:
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "thinking": "用户提供了有效抖音链接，我先基于工具结果整理结构化信息，再给出简短说明。",
    "reply": "解析成功，这个视频的标题是示例标题，作者是示例作者。",
    "sessionId": "f4df1d0b-cb2b-49ca-bfe3-7262d5e9ec67",
    "toolStatus": {
      "status": "resolved",
      "warnings": []
    },
    "parsedData": {
      "source": "puppeteer",
      "title": "示例标题",
      "author": "示例作者",
      "cover": "https://.../cover.jpg",
      "duration": 15000,
      "videoUrl": "https://.../video.mp4",
      "audioUrl": "https://.../audio.mp3",
      "audioReady": true,
      "shareUrl": "https://v.douyin.com/xxxxx/"
    }
  }
}
```

**响应字段说明**:
| 字段 | 类型 | 说明 |
|------|------|------|
| thinking | string | 模型思考过程；无思考内容时返回空字符串 |
| reply | string | AI 的最终自然语言回复，已剥离 `<think>...</think>` 思考内容 |
| sessionId | string | 会话 ID，用于连续对话 |
| toolStatus | object \| null | 解析工具结果的确定性状态；未触发解析时返回 `null` |
| toolStatus.status | string | 当前支持 `resolved`、`suspect` |
| toolStatus.warnings | string[] | 状态告警码列表，例如 `placeholder_share_url` |
| parsedData | object \| null | 当消息触发了解析时返回结构化解析结果 |
| parsedData.shareUrl | string | 原始分享链接，便于前端复用下载接口 |

**行为说明**:
- 默认走 OpenAI 兼容 `chat.completions`
- 当模型未稳定触发工具调用时，后端会尝试从消息中提取抖音链接并直接执行解析
- AI 不会臆造视频内容，只会基于工具结果回复
- `toolStatus` 表示工具结果的可信度判断，不等价于模型最终业务结论

**错误响应示例**:
```json
{
  "code": 500,
  "message": "LLM API key is not configured",
  "data": null
}
```

---

### 5. AI 流式对话解析

通过 SSE 按事件流返回 AI 对话过程，适合前端渐进展示思考过程、解析进度和最终回答。

**请求**:
```http
POST /api/ai/chat/stream
Accept: text/event-stream
Content-Type: application/json

{
  "message": "帮我解析这个抖音链接 https://v.douyin.com/xxxxx/",
  "sessionId": "optional-session-id"
}
```

**参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| message | string | 是 | 用户输入的自然语言消息，可包含抖音链接或分享文案 |
| sessionId | string | 否 | 会话 ID，不传时由后端生成 |

**响应头**:
```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
```

**事件顺序**:
- `session`：返回本次会话 ID
- `progress`：返回当前处理阶段文案
- `thinking_delta`：返回思考内容增量
- `reply_delta`：返回最终回答增量
- `tool_result`：返回完整解析结果对象与状态元信息
- `done`：返回最终完整结果，结构与 `/api/ai/chat` 的 `data` 一致
- `error`：流式过程中出现错误时返回

**事件示例**:
```text
event: session
data: {"sessionId":"f4df1d0b-cb2b-49ca-bfe3-7262d5e9ec67"}

event: progress
data: {"stage":"model_start","message":"AI 正在分析输入"}

event: tool_result
data: {"toolStatus":{"status":"resolved","warnings":[]},"parsedData":{"title":"示例标题","author":"示例作者","shareUrl":"https://v.douyin.com/xxxxx/","audioReady":true}}

event: reply_delta
data: {"delta":"解析成功，标题是示例标题。"}

event: done
data: {"thinking":"...","reply":"解析成功，标题是示例标题。","sessionId":"f4df1d0b-cb2b-49ca-bfe3-7262d5e9ec67","toolStatus":{"status":"resolved","warnings":[]},"parsedData":{"title":"示例标题","author":"示例作者","shareUrl":"https://v.douyin.com/xxxxx/","audioReady":true}}
```

**兼容说明**:
- 保留原有 `POST /api/ai/chat` 非流式接口，便于旧调用方继续使用
- 推荐浏览器端使用 `fetch + ReadableStream` 消费流式响应，因为原生 `EventSource` 不支持 `POST` 请求体
- 若模型侧暂未返回稳定的 token 流，服务端仍会保证 `session`、`progress`、`done` 等关键事件存在
- `tool_result` 代表工具已经返回结构化对象，不直接等价于“链接业务有效”；请结合 `toolStatus` 判断是否需要提示用户二次确认

---


## 使用示例

### cURL 示例

**健康检查**:
```bash
curl http://localhost:3000/api/health
```

**解析视频**:
```bash
curl -X POST http://localhost:3000/api/parse \
  -H "Content-Type: application/json" \
  -d '{"url": "https://v.douyin.com/xxxxx/"}'
```

**AI 对话解析**:
```bash
curl -X POST http://localhost:3000/api/ai/chat \
  -H "Content-Type: application/json" \
  -d '{"message":"帮我解析这个抖音链接 https://v.douyin.com/xxxxx/"}'
```

**AI 流式对话解析**:
```bash
curl -N -X POST http://localhost:3000/api/ai/chat/stream \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -d '{"message":"帮我解析这个抖音链接 https://v.douyin.com/xxxxx/"}'
```

**下载视频（简化调用）**:
```bash
curl -o video.mp4 "http://localhost:3000/api/download?type=video&url=https://v.douyin.com/xxxxx/"
```

**下载音频（简化调用）**:
```bash
curl -o audio.mp3 "http://localhost:3000/api/download?type=audio&url=https://v.douyin.com/xxxxx/"
```

### JavaScript 示例

```javascript
// 解析视频
async function parseVideo(url) {
  const response = await fetch('http://localhost:3000/api/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  });
  return await response.json();
}

// 下载视频
function downloadVideo(shareUrl, title) {
  const url = `http://localhost:3000/api/download?type=video&url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(title || 'video')}`;
  window.location.href = url;
}

// 下载音频
function downloadAudio(shareUrl, title) {
  const url = `http://localhost:3000/api/download?type=audio&url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(title || 'audio')}`;
  window.location.href = url;
}

// 完整流程：解析后下载（适合需要展示视频信息的场景）
async function parseAndDownload(shareUrl) {
  // 1. 解析获取视频信息
  const result = await parseVideo(shareUrl);
  if (result.code !== 200) {
    console.error('解析失败:', result.message, result.code);
    return;
  }

  // 2. 展示视频信息
  console.log('标题:', result.data.title);
  console.log('作者:', result.data.author);

  // 3. 下载视频（接口会自动使用缓存，无需重新解析）
  downloadVideo(shareUrl, result.data.title);
}
```

---

## 配置说明

服务配置文件位于 `config/index.js`，主要配置项：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| port | 3000 | 服务端口 |
| rateLimit.windowMs | 60000 | 速率限制窗口（毫秒） |
| rateLimit.max | 20 | 窗口内最大请求数 |
| cacheEnabled | true | 是否启用解析结果缓存 |
| cacheTTL | 3600000 | 缓存有效期（毫秒，1小时） |
| shortUrlCacheTTL | 600000 | 短链跳转缓存有效期（毫秒，默认 10 分钟） |
| bilibiliDownload.maxMediaBytes | 524288000 | Bilibili DASH 单个临时媒体流最大下载字节数 |
| bilibiliDownload.maxMuxConcurrency | 1 | Bilibili FFmpeg 合并并发数 |
| httpDetail.enabled | true | 默认优先尝试 HTTP 详情请求，设置 `HTTP_DETAIL_ENABLED=false` 可跳过 |
| httpDetail.timeoutMs | 800 | HTTP detail 快速路径超时（毫秒） |
| browserPool.postLoadDetailWaitMs | 8000 | DOM 加载后等待有效抖音详情的上限（毫秒），由 `POST_LOAD_DETAIL_WAIT_MS` 覆盖 |
| douyin.cookie | 空字符串 | 由 `DOUYIN_COOKIE` 设置，供后台浏览器使用，亦可在专用会话为空时用于 HTTP 详情请求 |
| douyin.userDataDir | 空字符串 | 专用持久会话目录，由 `DOUYIN_BROWSER_USER_DATA_DIR` 设置 |
| douyin.executablePath | 空字符串 | Chrome / Chromium 可执行文件路径，由 `DOUYIN_BROWSER_EXECUTABLE_PATH` 设置 |
| douyin.headless | true | 是否以 headless 模式运行抖音浏览器，由 `DOUYIN_BROWSER_HEADLESS=false` 关闭 |

### AI 相关配置

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| ai.enabled | true | 是否启用 AI 对话能力 |
| ai.provider | openai-compatible | 模型提供方类型 |
| ai.baseURL | https://api.openai.com/v1 | OpenAI 兼容接口地址 |
| ai.model | gpt-4.1-mini | 默认模型名称 |
| ai.sessionLimit | 10 | 每个会话保留的最近消息轮数 |
| ai.requestTimeoutMs | 30000 | 模型请求超时时间 |
| ai.rateLimit.max | 10 | AI 接口窗口内最大请求数 |
