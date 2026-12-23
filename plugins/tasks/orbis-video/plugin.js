const RESOLUTIONS = ["480p", "720p", "1080p"];
const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
const HAPPY = {
  min: 10, max: 45, defaultSeconds: 10, resolutions: RESOLUTIONS, defaultResolution: "720p",
  images: 50, videos: 10, audios: 10, frames: true, adaptive: true, audio: "always",
};
const PROFILES = {
  "wan-3.0-特惠": {
    model: "wan-3.0", min: 3, max: 15, defaultSeconds: 5, resolutions: RESOLUTIONS, defaultResolution: "720p",
    images: 10, videos: 5, audios: 5, adaptive: true, audio: "optional",
  },
  "happywan-特惠": { ...HAPPY, model: "happywan" },
  "happywan-prime-特惠": { ...HAPPY, model: "happywan-prime" },
  "magi-2": {
    model: "magi-2", min: 4, max: 30, defaultSeconds: 5, resolutions: ["1080p"], defaultResolution: "1080p",
    images: 10, videos: 5, audios: 5,
  },
  "kling-4.5": {
    model: "kling-4.5", min: 3, max: 45, defaultSeconds: 3, resolutions: ["480p", "1080p"], defaultResolution: "480p",
    images: 0, videos: 0, audios: 0, frames: true,
  },
};
const MODELS = Object.keys(PROFILES);

function usageSchema(resolutions) {
  return {
    seconds: { type: "number", unit: "second", description: { en: "Video generation unit price", zh: "视频生成单价" } },
    resolution: { enum: resolutions, description: { en: "Output video resolution", zh: "输出视频分辨率" } },
  };
}

export const meta = {
  apiVersion: 1,
  key: "orbis-video",
  name: { en: "Orbis Video", zh: "Orbis 视频" },
  description: { en: "Orbis video tasks charged by requested seconds and resolution", zh: "Orbis 视频任务，按请求秒数和分辨率计费" },
  version: "1.0.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://api.orbiorbi.com",
  models: MODELS,
  fetchMode: "per_task",
  upstreams: ["vendor"],
  protocols: [{ name: "openai_video", models: MODELS }],
  usageSchema: usageSchema(RESOLUTIONS),
  usageProfiles: MODELS.map(name => ({
    models: [name],
    schema: usageSchema(PROFILES[name].resolutions),
    examples: PROFILES[name].resolutions.map(resolution => ({
      label: resolution + " 10秒", facts: { seconds: 10, resolution: resolution },
    })),
  })),
};

const FIELDS = {
  duration: ["duration", "seconds", "duration_sec", "duration_seconds"],
  aspect_ratio: ["aspect_ratio", "aspectRatio", "ratio"],
  generate_audio: ["generate_audio", "generateAudio", "enable_audio", "audio"],
  first_frame_url: ["first_frame_url", "firstFrameUrl", "image_url", "first_frame"],
  last_frame_url: ["last_frame_url", "lastFrameUrl", "last_image_url", "last_frame"],
  reference_images: ["reference_images", "referenceImages", "input_images", "image_urls", "images", "image", "input_reference"],
  reference_videos: ["reference_videos", "referenceVideos", "input_videos", "video_urls", "videos", "video_url", "video"],
  reference_audios: ["reference_audios", "referenceAudios", "input_audios", "audio_urls", "audios", "audio_url"],
  reference_video_durations: ["reference_video_durations", "referenceVideoDurations"],
  reference_audio_durations: ["reference_audio_durations", "referenceAudioDurations"],
  negative_prompt: ["negative_prompt", "negativePrompt"],
};
const ALLOWED = ["model", "prompt", "resolution", "user"].concat(...Object.values(FIELDS));

function field(req, key, fallback) {
  const names = FIELDS[key].filter(name => req[name] !== undefined);
  if (names.length > 1) throw new Error("Specify only one field for " + key);
  return names.length ? req[names[0]] : fallback;
}

function isPublicHTTPS(url) {
  if (typeof url !== "string") return false;
  const match = /^https:\/\/([a-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#][^\s\\]*)?$/i.exec(url);
  if (!match || (match[2] && (+match[2] < 1 || +match[2] > 65535))) return false;
  const host = match[1].toLowerCase();
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    const parts = host.split(".");
    if (parts.some(n => +n > 255 || String(+n) !== n)) return false;
    const [a, b] = parts.map(Number);
    return a > 0 && a < 224 && a !== 10 && a !== 127 && !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168) && !(a === 100 && b >= 64 && b <= 127);
  }
  return host.length <= 253 && /\.[a-z]{2,}$/.test(host) && !/\.(localhost|local|internal|lan)$/.test(host) &&
    host.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}

function mediaURL(value, kind, key) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    value = value.url !== undefined ? value.url : value[kind + "_url"];
  }
  if (!isPublicHTTPS(value)) throw new Error(key + " requires public HTTPS URLs");
  return value;
}

function references(req, kind, limit) {
  const key = "reference_" + kind + "s";
  const raw = field(req, key, []);
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length > limit) throw new Error(key + (limit ? " exceeds limit of " + limit : " is not supported"));
  return items.map(item => mediaURL(item, kind, key));
}

// 素材时长只用于提交前的规格检查，不传给上游，也不计入生成时长。
function validateDurations(req, kind, count, profile) {
  const key = "reference_" + kind + "_durations";
  const raw = field(req, key, []);
  const values = Array.isArray(raw) ? raw : [raw];
  if (!values.length) return;
  if (values.length !== count) throw new Error(key + " must match reference_" + kind + "s");
  let total = 0;
  for (const value of values) {
    const seconds = typeof value === "string" ? Number(value) : value;
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(key + " must contain positive durations");
    if (profile.audio === "always" && kind === "audio" && seconds > 10) throw new Error("Each reference audio must be at most 10 seconds");
    total += seconds;
  }
  if (profile.model === "wan-3.0" && total > 15) throw new Error(key + " exceeds 15 seconds in total");
}

function normalize(ctx, req) {
  if (!req || typeof req !== "object" || Array.isArray(req)) throw new Error("Video request object required");
  const name = ctx.model || req.model;
  if (!MODELS.includes(name)) throw new Error("Unsupported video model");
  const profile = PROFILES[name];
  if ((req.model !== undefined && req.model !== name) || (ctx.upstreamModel && ctx.upstreamModel !== name && ctx.upstreamModel !== profile.model)) {
    throw new Error("Conflicting video model");
  }
  const unknown = Object.keys(req).find(key => !ALLOWED.includes(key));
  if (unknown !== undefined) throw new Error("Unsupported video field: " + unknown);
  if (typeof req.prompt !== "string" || !req.prompt.trim()) throw new Error("prompt is required");
  const rawDuration = field(req, "duration", profile.defaultSeconds);
  const duration = typeof rawDuration === "string" && /^\d+$/.test(rawDuration.trim()) ? Number(rawDuration) : rawDuration;
  if (!Number.isInteger(duration) || duration < profile.min || duration > profile.max) {
    throw new Error("duration must be an integer between " + profile.min + " and " + profile.max);
  }
  const resolution = typeof req.resolution === "string" ? req.resolution.trim().toLowerCase() : req.resolution;
  const output = {
    model: name, prompt: req.prompt.trim(), duration: duration,
    resolution: resolution === undefined ? profile.defaultResolution : resolution,
    aspect_ratio: field(req, "aspect_ratio", "16:9"),
  };
  if (!profile.resolutions.includes(output.resolution)) throw new Error("resolution must be one of " + profile.resolutions.join(", "));
  if (!RATIOS.includes(output.aspect_ratio) && !(profile.adaptive && output.aspect_ratio === "adaptive")) throw new Error("Unsupported aspect_ratio");

  const audio = field(req, "generate_audio", profile.audio ? true : undefined);
  if (audio !== undefined) {
    if (!profile.audio || typeof audio !== "boolean" || (!audio && profile.audio === "always")) throw new Error("Unsupported generate_audio setting for " + name);
    output.generate_audio = audio;
  }
  const negative = field(req, "negative_prompt");
  if (negative !== undefined) {
    if (!profile.frames || typeof negative !== "string") throw new Error("Unsupported negative_prompt for " + name);
    output.negative_prompt = negative;
  }
  for (const key of ["first_frame_url", "last_frame_url"]) {
    const frame = field(req, key);
    if (frame === undefined) continue;
    if (!profile.frames) throw new Error(key + " is not supported by " + name);
    output[key] = mediaURL(frame, "image", key);
  }
  // Kling 只有首尾帧模式；单张通用图片输入是首帧，不能把多图降级成一张。
  if (profile.model === "kling-4.5" && (req.image !== undefined || req.input_reference !== undefined)) {
    if (output.first_frame_url) throw new Error("Specify only one first_frame_url");
    output.first_frame_url = mediaURL(field(req, "reference_images"), "image", "first_frame_url");
  } else {
    const images = references(req, "image", profile.images);
    if (images.length) output.reference_images = images;
  }
  if (output.last_frame_url && !output.first_frame_url) throw new Error("last_frame_url requires first_frame_url");
  for (const kind of ["video", "audio"]) {
    const urls = references(req, kind, profile[kind + "s"]);
    validateDurations(req, kind, urls.length, profile);
    if (urls.length) output["reference_" + kind + "s"] = urls;
  }
  const hasMedia = output.first_frame_url || output.reference_images || output.reference_videos || output.reference_audios;
  return { kind: "submit", model: name, action: hasMedia ? "image_to_video" : "text_to_video", requestBody: output };
}

function decodeRequest(ctx) {
  const body = ctx.body || {};
  if (body.kind === "json") return normalize(ctx, body.value);
  if (body.kind !== "multipart") throw new Error("JSON or multipart body required");
  if ((body.files && body.files.length) || (ctx.files && ctx.files.length)) throw new Error("Use public HTTPS URLs instead of file uploads");
  const req = Object.create(null);
  for (const key of Object.keys(body.fields || {})) {
    const values = body.fields[key];
    req[key] = values.length === 1 ? values[0] : values;
    if (FIELDS.generate_audio.includes(key) && (req[key] === "true" || req[key] === "false")) req[key] = req[key] === "true";
  }
  return normalize(ctx, req);
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const req = normalize(ctx, ctx.requestBody).requestBody;
  return { seconds: req.duration, resolution: req.resolution };
}

// 按提交时选定的整数秒数及档位结算，回传的容器时长和编码尺寸不替代请求规格。
export function extractUsageOnComplete() {
  return {};
}

export function buildSubmitRequest(ctx) {
  const intent = normalize(ctx, ctx.requestBody);
  const req = intent.requestBody;
  const body = {
    model: PROFILES[req.model].model, prompt: req.prompt, duration_sec: req.duration,
    resolution: req.resolution, aspect_ratio: req.aspect_ratio,
  };
  if (req.generate_audio !== undefined) body.enable_audio = req.generate_audio;
  if (req.negative_prompt !== undefined) body.negative_prompt = req.negative_prompt;
  if (req.first_frame_url) body.image_url = req.first_frame_url;
  if (req.last_frame_url) body.last_image_url = req.last_frame_url;
  if (req.reference_images) body.input_images = req.reference_images;
  if (req.reference_videos) body.input_videos = req.reference_videos;
  if (req.reference_audios) body.input_audios = req.reference_audios;
  return {
    url: ctx.baseUrl + "/v1/tasks", method: "POST", action: intent.action,
    headers: { Authorization: "Bearer " + ctx.apiKey, "Content-Type": "application/json" }, body: body,
  };
}

function validID(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id);
}

function confirmedID(ctx, body) {
  if (!body) return "";
  const id = body.id !== undefined ? body.id : body.task_id;
  if (!validID(id) || (body.task_id !== undefined && body.task_id !== id)) return "";
  const model = ctx.model || ctx.upstreamModel;
  const expected = MODELS.includes(model) ? PROFILES[model].model : model;
  if (body.model !== undefined && body.model !== expected) return "";
  return id;
}

function videoURL(data) {
  const url = data && data.status === "completed" && data.metadata && data.metadata.url;
  return isPublicHTTPS(url) ? url : "";
}

function taskResult(body) {
  if (body.status === "queued" || body.status === "in_progress") {
    const result = { status: body.status === "queued" ? "QUEUED" : "IN_PROGRESS" };
    if (Number.isFinite(body.progress) && body.progress >= 0 && body.progress < 100) result.progress = Math.floor(body.progress) + "%";
    return result;
  }
  if (body.status === "failed") return { status: "FAILURE", reason: "Video generation failed" };
  if (body.status !== "completed") return { status: "UNKNOWN", reason: "Unrecognized video task status" };
  const url = videoURL(body);
  if (!url) return { status: "FAILURE", reason: "Video completed without a valid HTTPS result" };
  return { status: "SUCCESS", progress: "100%", url: url };
}

export function parseSubmitResponse(ctx, response) {
  const body = response.body;
  const id = confirmedID(ctx, body);
  if (!id) throw new Error("Invalid video task ID or model");
  const result = taskResult(body);
  const out = { taskId: id, taskData: { id: id, status: "queued" } };
  // 受理后只查询原单。已返回终态时直接结束，不把失败当作可以重新提交的异常。
  if (result.status === "SUCCESS" || result.status === "FAILURE") {
    out.immediate = { taskId: id, ...result };
    out.taskData.status = body.status;
    if (result.url) out.taskData.metadata = { url: result.url };
  } else if (result.status === "IN_PROGRESS") {
    out.taskData.status = body.status;
  }
  return out;
}

export function buildQueryRequest(ctx) {
  if (!validID(ctx.taskId)) throw new Error("Invalid video task ID");
  return { url: ctx.baseUrl + "/v1/tasks/" + ctx.taskId, method: "GET", headers: { Authorization: "Bearer " + ctx.apiKey } };
}

export function parseTaskResult(ctx, body, response) {
  if ((response && response.status !== 200) || !validID(ctx.taskId) || confirmedID(ctx, body) !== ctx.taskId) {
    return { status: "UNKNOWN", reason: "Video task not confirmed" };
  }
  return taskResult(body);
}

export function listArtifacts(task) {
  return task && task.status === "SUCCESS" && videoURL(task.data) ? [{ key: "video", type: "video", mimeType: "video/mp4" }] : [];
}

export function buildContentRequest(ctx) {
  const url = videoURL(ctx.data);
  const method = ctx.clientRequest.method;
  if (ctx.status !== "SUCCESS" || ctx.artifactKey !== "video" || !url || !["GET", "HEAD"].includes(method) ||
      !validID(ctx.upstreamTaskId) || confirmedID({ model: ctx.data.model }, ctx.data) !== ctx.upstreamTaskId) {
    throw new Error("artifact_not_found");
  }
  return { url: url, method: method, credentialless: true };
}

const STATUS = { NOT_START: "queued", SUBMITTED: "queued", QUEUED: "queued", IN_PROGRESS: "in_progress", SUCCESS: "completed", FAILURE: "failed" };

function render(ctx, task) {
  // 使用网关公开字段白名单，不转发上游的 ID、签名地址、错误或扩展字段。
  const out = {
    id: task.task_id, object: "video", model: (task.properties || {}).origin_model_name || "",
    status: STATUS[task.status] || "unknown", progress: Number(String(task.progress || "0").replace("%", "")) || 0,
    created_at: Number(task.created_at || 0),
  };
  if (task.status === "SUCCESS" && task.finished_at) out.completed_at = Number(task.finished_at);
  if (task.status === "FAILURE") out.error = { code: "video_generation_failed", message: "Video generation failed" };
  return out;
}

export const protocols = { openai_video: { decodeRequest: decodeRequest, render: render } };
