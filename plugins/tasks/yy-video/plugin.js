const SEEDANCE = ["480p", "720p"];
const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
const MINI = "seedance-2-0-mini-特惠";
const FLASH = "seedance-2-5-flash-特惠";
const KLING = "kling-4.5-1080p-按条";
const PROFILES = {
  [MINI]: { id: "官网GW-低价-seedance-2.0-mini", min: 4, max: 15, resolutions: SEEDANCE, images: 9, videos: 3, audios: 3 },
  [FLASH]: { id: "官网GW-低价-seedance-2.5-flash", min: 4, max: 30, resolutions: SEEDANCE, images: 10, videos: 5, audios: 5 },
  [KLING]: { id: "SM-kling4.5-1080P满参-按条", min: 10, max: 45, resolutions: ["1080p"], images: 0, videos: 0, audios: 0, frames: true },
};
const MODELS = Object.keys(PROFILES);
const UNIT_PRICE = { en: "Video generation unit price", zh: "视频生成单价" };
const SECONDS_SCHEMA = {
  seconds: { type: "number", unit: "second", description: UNIT_PRICE },
  resolution: { enum: SEEDANCE, description: { en: "Output video resolution", zh: "输出视频分辨率" } },
};

export const meta = {
  apiVersion: 1,
  key: "yy-video",
  name: { en: "YY2 Video", zh: "YY2 视频" },
  description: { en: "Seedance and Kling video generation on the YY2 video site", zh: "YY2 视频站的 Seedance 和可灵视频生成" },
  version: "1.0.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://api.yy2img.ai",
  models: MODELS,
  fetchMode: "per_task",
  upstreams: ["vendor"],
  protocols: ["openai_video"],
  relay: [{ incoming_path: "/v1/models", upstream_path: "/v1/models" }],
  channelConfig: { type: "object", properties: {
    textOnly: { type: "boolean", title: { en: "Limit to text input", zh: "仅开放文生视频" }, default: true },
    klingLong: { type: "boolean", title: { en: "Allow Kling clips longer than 10 seconds", zh: "允许可灵生成超过 10 秒的视频" }, default: false },
  } },
  usageSchema: SECONDS_SCHEMA,
  usageProfiles: [
    { models: [MINI, FLASH], schema: SECONDS_SCHEMA, examples: SEEDANCE.map(resolution => ({ label: resolution + " 4s", facts: { seconds: 4, resolution: resolution } })) },
    {
      models: [KLING],
      schema: {
        calls: { type: "number", unit: "count", unitLabel: { en: "video", zh: "条", "zh-TW": "條" }, description: UNIT_PRICE },
        resolution: { enum: ["1080p"], description: SECONDS_SCHEMA.resolution.description },
      },
      examples: [{ label: "1080p", facts: { calls: 1, resolution: "1080p" } }],
    },
  ],
};

function mediaUrl(item, kind) {
  const url = item && typeof item === "object" ? item.url || item[kind + "_url"] : item;
  if (typeof url !== "string" || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s\\]*)?$/i.test(url)) {
    throw new Error("Media must use a public HTTPS URL");
  }
  return url;
}

function single(req, keys, fallback) {
  const names = keys.filter(key => req[key] !== undefined);
  if (names.length > 1) throw new Error("Specify only one field for " + keys[0]);
  return names.length ? req[names[0]] : fallback;
}

const FIELDS = ["model", "prompt", "resolution", "aspect_ratio", "ratio", "duration", "seconds", "duration_seconds", "user",
  "first_frame_url", "last_frame_url", "reference_images", "image_urls", "images", "image_url", "image", "input_reference",
  "reference_videos", "videos", "video_urls", "video_url", "reference_audios", "audios", "audio_urls", "audio_url",
  "reference_video_durations", "reference_audio_durations", "watermark", "return_last_frame"];

function normalize(ctx, req) {
  if (!req || typeof req !== "object" || Array.isArray(req)) throw new Error("Video request object required");
  // 旧版调试台将这两款 Seedance 的画质与比例放在 metadata 中。
  if (req.metadata !== undefined && (ctx.model === MINI || ctx.model === FLASH)) {
    const { metadata, ...rest } = req;
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
        Object.keys(metadata).some(key => !["resolution", "ratio", "watermark", "camera_fixed"].includes(key)) ||
        metadata.camera_fixed || metadata.watermark || rest.resolution !== undefined || rest.ratio !== undefined || rest.aspect_ratio !== undefined) {
      throw new Error("Conflicting or unsupported video metadata");
    }
    req = { ...rest, resolution: metadata.resolution, ratio: metadata.ratio };
  }
  const model = ctx.model || req.model;
  if (!MODELS.includes(model)) throw new Error("Unsupported video model");
  const profile = PROFILES[model];
  if ((req.model !== undefined && req.model !== model) || (ctx.upstreamModel && ctx.upstreamModel !== model && ctx.upstreamModel !== profile.id)) {
    throw new Error("Conflicting video model mapping");
  }
  // 旧版调试台会显式发送关闭的选项，不能把请求开启的能力静默降级。
  if (Object.keys(req).some(key => !FIELDS.includes(key)) || req.watermark || req.return_last_frame) throw new Error("Unsupported video field");
  if (typeof req.prompt !== "string" || !req.prompt.trim()) throw new Error("prompt is required");
  if (profile.frames && Array.from(req.prompt).length > 20000) throw new Error("prompt exceeds 20000 characters");
  const raw = single(req, ["duration", "seconds", "duration_seconds"], profile.frames ? 10 : 5);
  const duration = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
  if (!Number.isInteger(duration) || duration < profile.min || duration > profile.max) throw new Error("duration must be an integer between " + profile.min + " and " + profile.max);
  const resolution = req.resolution === undefined ? (profile.frames ? "1080p" : "720p") : String(req.resolution).toLowerCase();
  if (!profile.resolutions.includes(resolution)) throw new Error("Unsupported resolution");
  const ratio = single(req, ["aspect_ratio", "ratio"], "16:9");
  if (!RATIOS.includes(ratio)) throw new Error("Unsupported aspect_ratio");
  const body = { model: model, prompt: req.prompt.trim(), duration: duration, resolution: resolution, aspect_ratio: ratio };
  for (const key of ["first_frame_url", "last_frame_url"]) {
    if (req[key] === undefined) continue;
    if (!profile.frames) throw new Error(key + " is not supported");
    body[key] = mediaUrl(req[key], "image");
  }
  if (body.last_frame_url && !body.first_frame_url) throw new Error("last_frame_url requires first_frame_url");
  let hasMedia = Boolean(body.first_frame_url);
  for (const kind of ["image", "video", "audio"]) {
    const key = "reference_" + kind + "s";
    const fields = [key, kind + "s", kind + "_urls", kind + "_url"];
    if (kind === "image") fields.push("image", "input_reference");
    const input = single(req, fields, []);
    const refs = Array.isArray(input) ? input : [input];
    if (refs.length > profile[kind + "s"]) throw new Error(key + " exceeds the model limit");
    if (refs.length) {
      body[key] = refs.map(item => mediaUrl(item, kind));
      hasMedia = true;
    }
    // 素材不单独计价。时长提示不是生成时长，也不是提交给上游的字段。
    const durations = req["reference_" + kind + "_durations"];
    if (durations !== undefined && (!Array.isArray(durations) || durations.length !== refs.length || durations.some(v => !Number.isFinite(v) || v <= 0))) {
      throw new Error("Invalid reference durations");
    }
  }
  return { kind: "submit", model: model, action: hasMedia ? "image_to_video" : "text_to_video", requestBody: body };
}

function decodeRequest(ctx) {
  const body = ctx.body || {};
  if (body.kind === "json") return normalize(ctx, body.value);
  if (body.kind !== "multipart" || (body.files && body.files.length) || (ctx.files && ctx.files.length)) throw new Error("Use JSON or multipart fields with HTTPS URLs");
  const req = Object.create(null);
  for (const key of Object.keys(body.fields || {})) {
    const values = body.fields[key];
    req[key] = values.length === 1 ? values[0] : values;
  }
  return normalize(ctx, req);
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const req = normalize(ctx, ctx.requestBody).requestBody;
  return req.model === KLING ? { calls: 1, resolution: req.resolution } : { seconds: req.duration, resolution: req.resolution };
}

// 以整数秒或单条结算，不用 MP4 容器的尾帧时长覆盖请求量。
export function extractUsageOnComplete() { return null; }

export function buildSubmitRequest(ctx) {
  const intent = normalize(ctx, ctx.requestBody);
  const req = intent.requestBody;
  const config = ctx.config || {};
  if (intent.action !== "text_to_video" && config.textOnly !== false) throw new Error("Only text-to-video is enabled on this route");
  if (req.model === KLING && req.duration > 10 && config.klingLong !== true) throw new Error("Only 10-second clips are enabled on this route");
  const body = { version: "video.v1", model: PROFILES[req.model].id, prompt: req.prompt, duration_seconds: req.duration, resolution: req.resolution, aspect_ratio: req.aspect_ratio };
  const media = [];
  if (req.first_frame_url) media.push({ kind: "image", role: "first_frame", url: req.first_frame_url });
  if (req.last_frame_url) media.push({ kind: "image", role: "last_frame", url: req.last_frame_url });
  for (const kind of ["image", "video", "audio"]) {
    for (const url of req["reference_" + kind + "s"] || []) media.push({ kind: kind, role: kind === "audio" ? "audio_reference" : "reference", url: url });
  }
  if (media.length) body.media_inputs = media;
  return { method: "POST", url: ctx.baseUrl + "/v1/videos", headers: { Authorization: "Bearer " + ctx.apiKey, "Content-Type": "application/json" }, body: body, action: intent.action };
}

function validId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id);
}

function confirmed(ctx, body) {
  const profile = PROFILES[ctx.model];
  return body && validId(body.id) && (!body.task_id || body.task_id === body.id) && profile && (!body.model || body.model === profile.id);
}

function result(body) {
  if (body.status === "queued") return { status: "QUEUED" };
  if (body.status === "in_progress") return { status: "IN_PROGRESS", progress: Number.isFinite(body.progress) && body.progress > 0 && body.progress < 100 ? Math.floor(body.progress) + "%" : "0%" };
  if (body.status === "failed" || body.status === "cancelled" || body.status === "canceled") return { status: "FAILURE", reason: "Video generation failed" };
  const url = body.video_url || body.result_url || body.url || body.download_url;
  // 查询返回的是同源鉴权下载地址，不把不匹配的外部地址标为可交付。
  if (body.status !== "completed" || url !== meta.baseUrl + "/v1/videos/" + body.id + "/content") return { status: "UNKNOWN" };
  return { status: "SUCCESS", progress: "100%", url: url };
}

export function parseSubmitResponse(ctx, response) {
  const body = response.body;
  if (!confirmed(ctx, body)) throw new Error("Invalid video task ID or model");
  const out = { taskId: body.id, taskData: { id: body.id, status: body.status } };
  const status = result(body);
  if (status.status === "SUCCESS" || status.status === "FAILURE") out.immediate = { taskId: body.id, ...status };
  return out;
}

export function buildQueryRequest(ctx) {
  if (!validId(ctx.taskId)) throw new Error("Invalid video task ID");
  return { method: "GET", url: ctx.baseUrl + "/v1/videos/" + ctx.taskId, headers: { Authorization: "Bearer " + ctx.apiKey } };
}

export function parseTaskResult(ctx, body, response) {
  if ((response && response.status !== 200) || !confirmed(ctx, body) || ctx.taskId !== body.id) return { status: "UNKNOWN" };
  return result(body);
}

export function listArtifacts(task) {
  return task.status === "SUCCESS" ? [{ key: "video", type: "video", mimeType: "video/mp4" }] : [];
}

export function buildContentRequest(ctx) {
  const method = ctx.clientRequest.method;
  if (ctx.status !== "SUCCESS" || ctx.artifactKey !== "video" || !validId(ctx.upstreamTaskId) || !["GET", "HEAD"].includes(method)) throw new Error("artifact_not_found");
  return { method: method, url: ctx.baseUrl + "/v1/videos/" + ctx.upstreamTaskId + "/content", headers: { Authorization: "Bearer " + ctx.apiKey } };
}

function render(ctx, task) {
  // 只返回本站任务标识，成片通过本站受控下载接口获取。
  const statuses = { NOT_START: "queued", SUBMITTED: "queued", QUEUED: "queued", IN_PROGRESS: "in_progress", SUCCESS: "completed", FAILURE: "failed" };
  const response = {
    id: task.task_id, object: "video", model: (task.properties || {}).origin_model_name || ctx.model,
    status: statuses[task.status] || "unknown", progress: Number(String(task.progress || "0").replace("%", "")) || 0,
    created_at: Number(task.created_at || 0),
  };
  if (task.status === "SUCCESS" && task.finished_at) response.completed_at = Number(task.finished_at);
  if (task.status === "FAILURE") response.error = { code: "video_generation_failed", message: "Video generation failed" };
  return response;
}

export const protocols = { openai_video: { decodeRequest: decodeRequest, render: render } };
