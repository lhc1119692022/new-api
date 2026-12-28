const PREVIEW = "kling-4.5-样片-16s-按条";
const FLASH = "seedance-2-6-flash-速享";
const MUSE = "muse-video-2-720p";
const MUSE_HD = "muse-video-2-1080p";
const KLING_HD = "kling-4.5-1080p-首帧";
const MAGI = "magi-2-1080p-按条";
const HAPPY = "happywan-按条";
export const MAX_VIDEO_AUDIO = 10;
const BASIC_RATIOS = ["16:9", "9:16", "1:1"];
const WIDE_RATIOS = [...BASIC_RATIOS, "4:3", "3:4", "21:9"];
export const PROFILES = {
  // 规格表与可灵专页均为固定 16 秒，不能沿用旧示例中的 15 秒。
  [PREVIEW]: { id: "kling-v4.5-preview", min: 16, max: 16, res: ["480p"], ratios: BASIC_RATIOS, frames: 1, perCall: true },
  // 参考视频会额外计费，旧宿主未提供独立计量时拒绝提交。
  [FLASH]: { id: "seedance-2.6-flash-line-p", min: 4, max: 30, res: ["720p", "480p", "1080p"], ratios: WIDE_RATIOS, frames: 2, images: 10, videos: 5, audios: 5, sound: true },
  [MUSE]: { id: "muse-video-2.0-v", min: 4, max: 30, res: ["720p"], ratios: WIDE_RATIOS, images: 20, videos: 5, audios: 5 },
  [MUSE_HD]: { id: "muse-video-2.0-hd-v", min: 4, max: 30, res: ["1080p"], ratios: WIDE_RATIOS, images: 20, videos: 5, audios: 5 },
  [KLING_HD]: { id: "kling-v4.5-preview-line-b1080", min: 3, max: 45, requiresFirstFrame: true, res: ["1080p"], ratios: [...WIDE_RATIOS, "3:2", "2:3"], frames: 2, perCall: true },
  [MAGI]: {
    id: "magi-2-line-t", min: 4, max: 28, res: ["1080p"], ratios: [...BASIC_RATIOS, "4:3", "3:4"],
    images: 10, videos: 5, audios: 5, sound: true, perCall: true,
  },
  [HAPPY]: {
    id: "happywan-line-b", min: 4, max: 40, maxByResolution: { "720p": 20 }, res: ["720p", "480p"], ratios: [...WIDE_RATIOS, "3:2", "2:3", "9:21", "5:2", "adaptive"],
    frames: 2, images: 50, videos: 10, audios: 10, sound: true, perCall: true,
  },
};
const MODELS = Object.keys(PROFILES);
const UNIT_PRICE = { en: "Video generation unit price", zh: "视频生成单价" };
const CALL_SCHEMA = { calls: { type: "number", unit: "count", unitLabel: { en: "video", zh: "条", "zh-TW": "條" }, description: UNIT_PRICE } };

function secondsSchema(resolutions) {
  return {
    seconds: { type: "number", unit: "second", description: UNIT_PRICE },
    resolution: { enum: resolutions, description: { en: "Output video resolution", zh: "输出视频分辨率" } },
  };
}

export const meta = {
  apiVersion: 1,
  key: "manxiaobai-video",
  name: { en: "MagiRouter Video", zh: "MagiRouter 视频生成" },
  description: { en: "Kling, Seedance, Muse, Magi and HappyWan video generation", zh: "可灵、Seedance、Muse、Magi 与 HappyWan 视频生成" },
  icon: "text:MV",
  version: "1.0.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://manxiaobai.top",
  models: MODELS,
  fetchMode: "per_task",
  upstreams: ["vendor"],
  protocols: ["openai_video"],
  usageSchema: secondsSchema(PROFILES[FLASH].res),
  usageProfiles: [
    { models: [PREVIEW, KLING_HD, MAGI, HAPPY], schema: CALL_SCHEMA, examples: [{ label: "1 video", facts: { calls: 1 } }] },
    ...[FLASH, MUSE, MUSE_HD].map(model => ({
      models: [model],
      schema: secondsSchema(PROFILES[model].res),
      examples: PROFILES[model].res.map(resolution => ({ label: resolution + " 4s", facts: { seconds: 4, resolution } })),
    })),
  ],
};

const SIZES = {
  "854x480": ["480p", "16:9"], "480x854": ["480p", "9:16"],
  "1280x720": ["720p", "16:9"], "720x1280": ["720p", "9:16"], "720x720": ["720p", "1:1"],
  "1920x1080": ["1080p", "16:9"], "1080x1920": ["1080p", "9:16"], "1080x1080": ["1080p", "1:1"],
};
const MEDIA_FIELDS = {
  first_frame: ["first_frame_url", "input_reference", "input_reference[image_url]", "image"],
  last_frame: ["last_frame_url"],
  reference_image: ["reference_images", "images", "image_urls", "image_url"],
  reference_video: ["reference_videos", "videos", "video_urls", "video_url"],
  reference_audio: ["reference_audios", "audios", "audio_urls", "audio_url"],
};
const ROLES = Object.keys(MEDIA_FIELDS);
const FIELDS = [
  "model", "prompt", "duration", "seconds", "duration_seconds", "resolution", "aspect_ratio", "ratio", "size", "generate_audio", "media",
  "reference_video_durations", "reference_audio_durations", ...Object.values(MEDIA_FIELDS).flat(),
];

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function single(req, keys, fallback) {
  const fields = keys.filter(key => req[key] !== undefined);
  if (fields.length > 1) throw new Error("Specify only one field for " + keys[0]);
  return fields.length ? req[fields[0]] : fallback;
}

function modelProfile(ctx) {
  const model = MODELS.includes(ctx.model) ? ctx.model : ctx.upstreamModel;
  if (!MODELS.includes(model)) throw new Error("Unsupported video model");
  const profile = PROFILES[model];
  if (ctx.upstreamModel && ctx.upstreamModel !== model && ctx.upstreamModel !== profile.id) throw new Error("Conflicting video model mapping");
  return profile;
}

function mediaURL(item, role) {
  let value = item;
  if (object(item)) {
    const field = role === "reference_video" ? "video_url" : role === "reference_audio" ? "audio_url" : "image_url";
    if (Object.keys(item).some(key => key !== "url" && key !== field)) throw new Error("Unsupported media field");
    value = single(item, ["url", field]);
  }
  const match = typeof value === "string" && /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::([0-9]{1,5}))?(?:[/?][^\s\\#]*)?$/i.exec(value);
  if (!match || /\.(?:local|localhost|internal)$/i.test(match[1]) || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535)) ||
      match[1].split(".").some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) {
    throw new Error("Media must use a public HTTPS URL");
  }
  return value;
}

function mediaItems(req) {
  const media = [];
  for (const role of ROLES) {
    const value = single(req, MEDIA_FIELDS[role]);
    if (value === undefined) continue;
    if (req.media !== undefined) throw new Error("Specify media or flat media fields, not both");
    const items = Array.isArray(value) ? value : [value];
    if (!items.length || items.length + media.length > 50) throw new Error("Invalid media count");
    for (const item of items) media.push({ role, url: mediaURL(item, role) });
  }
  if (req.media === undefined) return media;
  if (!Array.isArray(req.media) || req.media.length > 50) throw new Error("Invalid media list");
  // 保留素材顺序及重复槽位，禁止客户端借媒体项传入额外计费字段。
  for (const item of req.media) {
    if (!object(item) || !ROLES.includes(item.role) || typeof item.url !== "string" || Object.keys(item).some(key => key !== "role" && key !== "url")) {
      throw new Error("Each media item must contain a supported role and URL");
    }
    media.push({ role: item.role, url: mediaURL(item.url, item.role) });
  }
  return media;
}

function validateDurationHints(values, count, min, max) {
  if (values === undefined) return;
  if (!count || !Array.isArray(values) || values.length !== count || values.some(n => !Number.isFinite(n) || n <= 0 || n < min) ||
      values.reduce((total, n) => total + n, 0) > max) throw new Error("Invalid reference media durations");
}

function normalize(ctx, req, decoding = false) {
  if (!object(req) || Object.keys(req).some(key => !FIELDS.includes(key))) throw new Error("Unsupported video request or field");
  if (req.model !== undefined && req.model !== ctx.model) throw new Error("Conflicting video model");
  const profile = modelProfile(ctx);
  if (typeof req.prompt !== "string" || !req.prompt.trim()) throw new Error("prompt is required");
  const prompt = req.prompt.trim();
  if (prompt.length > 1048576) throw new Error("Video request exceeds 1 MiB");
  const size = req.size === undefined ? [] : typeof req.size === "string" && SIZES[req.size];
  if (!Array.isArray(size) || (req.size !== undefined && profile === PROFILES[KLING_HD])) throw new Error("Unsupported video size");
  const resolution = req.resolution === undefined ? size[0] || profile.res[0] : typeof req.resolution === "string" && req.resolution.toLowerCase();
  if (!profile.res.includes(resolution) || (size[0] && size[0] !== resolution)) throw new Error("Unsupported or conflicting resolution");
  const ratio = single(req, ["aspect_ratio", "ratio"], size[1]);
  if ((ratio !== undefined && !profile.ratios.includes(ratio)) || (size[1] && size[1] !== ratio)) throw new Error("Unsupported or conflicting aspect_ratio");
  const raw = single(req, ["duration", "seconds", "duration_seconds"], profile === PROFILES[PREVIEW] ? 16 : 5);
  const duration = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
  const max = (profile.maxByResolution && profile.maxByResolution[resolution]) || profile.max;
  if (!Number.isInteger(duration) || duration < profile.min || duration > max) throw new Error("duration must be an integer between " + profile.min + " and " + max);
  const body = { model: ctx.model, prompt, duration, resolution };
  if (req.generate_audio !== undefined) {
    if (!profile.sound || typeof req.generate_audio !== "boolean") throw new Error("Unsupported or invalid generate_audio");
    body.generate_audio = req.generate_audio;
  }
  const media = mediaItems(req);
  const counts = { first_frame: 0, last_frame: 0, reference_image: 0, reference_video: 0, reference_audio: 0 };
  for (const item of media) counts[item.role]++;
  const { first_frame: first, last_frame: last, reference_image: images, reference_video: videos, reference_audio: audios } = counts;
  if (profile.requiresFirstFrame && !first) throw new Error("A first frame is required");
  if (first > 1 || last > 1 || (first && !profile.frames) || (last && (!first || profile.frames !== 2))) throw new Error("Invalid first or last frame");
  const flash = profile === PROFILES[FLASH];
  if (first && flash && (images || videos || audios)) throw new Error("Frames and references cannot be combined");
  if (images > (profile.images || 0) || videos > (profile.videos || 0) || audios > (profile.audios || 0) || videos + audios > MAX_VIDEO_AUDIO) {
    throw new Error("Reference media exceeds the model limit");
  }
  const limitedMuse = profile === PROFILES[MUSE_HD] || (profile === PROFILES[MUSE] && (!BASIC_RATIOS.includes(ratio || "16:9") || Array.from(prompt).length > 15000));
  if (limitedMuse && media.length > 20) throw new Error("At most 20 references are supported for these settings");
  // 文件格式和体积由素材接收端校验。时长提示只用于校验槽位，不可直接用来计费。
  validateDurationHints(req.reference_video_durations, videos, limitedMuse ? 4 : 0, limitedMuse ? 30 : 3600);
  validateDurationHints(req.reference_audio_durations, audios, flash ? 1.8 : 0, flash ? 30.2 : 3600);
  if (flash && videos && !decoding) {
    const measured = ctx.verifiedVideoDurations;
    if (!Array.isArray(measured)) throw new Error("Verified reference video durations are required");
    validateDurationHints(measured, videos, 1.8, 30.2);
    let index = 0;
    for (const item of media) {
      if (item.role === "reference_video") item.seconds = measured[index++];
    }
  }
  if (media.length) body.media = media;
  if (!first) body.aspect_ratio = ratio || "16:9";
  else if (ratio && profile !== PROFILES[PREVIEW] && profile !== PROFILES[FLASH]) body.aspect_ratio = ratio;
  return { kind: "submit", model: ctx.model, action: media.length ? "image_to_video" : "text_to_video", requestBody: body };
}

function decodeRequest(ctx) {
  const body = ctx.body || {};
  if ((body.files && body.files.length) || (ctx.files && ctx.files.length)) throw new Error("Use HTTPS media URLs instead of file uploads");
  if (body.kind === "json") return normalize(ctx, body.value, true);
  if (body.kind !== "multipart") throw new Error("Use JSON or multipart text fields");
  const req = Object.create(null);
  for (const key of Object.keys(body.fields || {})) {
    const values = body.fields[key];
    req[key] = values.length === 1 ? values[0] : values;
  }
  if (req.generate_audio === "true" || req.generate_audio === "false") req.generate_audio = req.generate_audio === "true";
  return normalize(ctx, req, true);
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const req = normalize(ctx, ctx.requestBody).requestBody;
  if (modelProfile(ctx).perCall) return { calls: 1 };
  // 参考视频按原精度逐段提交，计费时只对总和四舍五入一次。
  const input = (req.media || []).reduce((total, item) => total + (item.seconds || 0), 0);
  return { seconds: req.duration + Math.round(input), resolution: req.resolution };
}

// 任务返回的 seconds 是可选回显，不用容器时长或未核实的 usage 改写已锁定的规格。
export function extractUsageOnComplete() { return null; }

function videoRoot(ctx) {
  if (typeof ctx.baseUrl !== "string" || ctx.baseUrl.replace(/\/+$/, "") !== meta.baseUrl || !ctx.apiKey) throw new Error("Invalid video channel configuration");
  return meta.baseUrl + "/v1/videos/";
}

function requestId(ctx) {
  // 由宿主在首次预扣前分配，后续构建与重试都必须沿用同一编号，不接受客户端指定的回执号。
  if (typeof ctx.publicTaskId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(ctx.publicTaskId)) throw new Error("Invalid video request ID");
  return ctx.publicTaskId;
}

export function buildSubmitRequest(ctx) {
  const intent = normalize(ctx, ctx.requestBody);
  const body = { ...intent.requestBody, model: modelProfile(ctx).id };
  // 固定本次计量的 JSON，避免预扣后的通道参数替换改变规格或素材。
  const text = JSON.stringify(body);
  if (text.length > 1048576 || encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, "x").length > 1048576) throw new Error("Video request exceeds 1 MiB");
  return {
    method: "POST", url: videoRoot(ctx) + "requests/" + requestId(ctx), action: intent.action,
    headers: { Authorization: "Bearer " + ctx.apiKey, "Content-Type": "application/json" }, body: text,
  };
}

function validTaskId(value) {
  return typeof value === "string" && /^task_[A-Za-z0-9_-]{5,160}$/.test(value);
}

function receipt(ctx, body) {
  const id = requestId(ctx);
  if (!object(body) || body.request_id !== id || (body.model && body.model !== modelProfile(ctx).id)) return { status: "UNKNOWN" };
  const state = body.state || body.receipt_status;
  // 退款回执也可能带旧任务号，绝不能把旧任务重新认作受理成功。
  if (state === "rejected" || body.receipt_status === "rejected") return { status: "FAILURE", reason: "Video submission rejected" };
  const remote = body.remote_id || body.task_id;
  if (remote) {
    if (!validTaskId(remote) || remote === id || (body.task_id && body.task_id !== remote) ||
        (body.next_action !== "check_task" && state !== "accepted" && state !== "unconfirmed")) return { status: "UNKNOWN" };
    return { status: "QUEUED", state: { requestId: id, remoteId: remote } };
  }
  if (body.next_action === "check_receipt" || state === "dispatching" || state === "accepted") return { status: "QUEUED" };
  return { status: "UNKNOWN" };
}

export function parseSubmitResponse(ctx, response) {
  // 2xx 即使回执不完整，也只能恢复原请求。抛出提交错误可能触发宿主换渠道重发。
  const id = requestId(ctx);
  const parsed = receipt(ctx, response.body);
  const state = parsed.state || { requestId: id };
  const result = { taskId: state.remoteId || id, taskData: { status: "queued" }, state };
  if (parsed.status === "FAILURE") {
    result.taskData.status = "failed";
    result.immediate = { taskId: id, status: "FAILURE", progress: "100%", reason: parsed.reason };
  }
  return result;
}

function queryTarget(ctx) {
  const state = ctx.state;
  // 传输中断时宿主只有送出的订单号，没有可解析的提交回执。
  if (state == null && ctx.taskId === requestId(ctx)) return "";
  if (!state || state.requestId !== requestId(ctx) || (state.remoteId !== undefined && !validTaskId(state.remoteId)) ||
      (ctx.taskId !== state.requestId && ctx.taskId !== state.remoteId)) throw new Error("Invalid video task identity");
  return state.remoteId || "";
}

export function buildQueryRequest(ctx) {
  const remote = queryTarget(ctx);
  const path = remote || "requests/" + requestId(ctx);
  return { method: "GET", url: videoRoot(ctx) + path, headers: { Authorization: "Bearer " + ctx.apiKey } };
}

function playable(ctx, remote) {
  // 仅验证原单的鉴权下载地址，不追随响应中的地址，也不把 Bearer 交给外部 CDN。
  try {
    const response = utils.fetch({
      method: "GET", url: videoRoot(ctx) + remote + "/content", responseType: "bytes", timeoutMs: 10000,
      headers: { Authorization: "Bearer " + ctx.apiKey, Range: "bytes=0-511" },
    });
    if (response.status !== 206 && response.status !== 200) return false;
    const type = (response.headers["Content-Type"] || "").split(";")[0].trim().toLowerCase();
    if (type !== "video/mp4" && type !== "application/octet-stream") return false;
    const bytes = new Uint8Array(response.body);
    if (bytes.length < 16 || (response.headers["Content-Length"] && Number(response.headers["Content-Length"]) !== bytes.length)) return false;
    let total = bytes.length;
    if (response.status === 206) {
      const range = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers["Content-Range"] || "");
      if (!range || Number(range[1]) !== bytes.length - 1) return false;
      total = Number(range[2]);
      if (!Number.isSafeInteger(total) || bytes.length !== Math.min(total, 512)) return false;
    }
    const box = new DataView(response.body).getUint32(0);
    return box >= 16 && box < total && bytes[4] === 102 && bytes[5] === 116 && bytes[6] === 121 && bytes[7] === 112;
  } catch {
    return false;
  }
}

export function parseTaskResult(ctx, body, response) {
  if (!response || response.status !== 200 || !object(body)) return { status: "UNKNOWN" };
  const remote = queryTarget(ctx);
  if (!remote) return receipt(ctx, body);
  if ((body.id || body.task_id) !== remote || (body.task_id && body.task_id !== remote) || (body.model && body.model !== modelProfile(ctx).id) ||
      (body.object && body.object !== "video")) return { status: "UNKNOWN" };
  switch (body.status) {
    case "queued": return { status: "QUEUED" };
    case "in_progress": {
      const progress = body.progress;
      return Number.isInteger(progress) && progress >= 0 && progress < 100 ? { status: "IN_PROGRESS", progress: progress + "%" } : { status: "IN_PROGRESS" };
    }
    case "failed":
    case "canceled":
    case "cancelled": return { status: "FAILURE", reason: "Video generation failed" };
    case "completed":
      // 生成结束与文件交付是两件事；内容尚未可读时只轮询原任务，不提前结算。
      if (body.error || !playable(ctx, remote)) return { status: "IN_PROGRESS" };
      return { status: "SUCCESS", progress: "100%", state: { requestId: ctx.state.requestId, remoteId: remote, verified: true } };
    default: return { status: "UNKNOWN" };
  }
}

export function listArtifacts(task) {
  const state = task.state;
  if (task.status !== "SUCCESS" || !state || state.verified !== true || state.requestId !== task.taskId || !validTaskId(state.remoteId)) return [];
  return [{ key: "video", type: "video", mimeType: "video/mp4" }];
}

export function buildContentRequest(ctx) {
  const method = ctx.clientRequest && ctx.clientRequest.method;
  if (!listArtifacts(ctx).length || ctx.artifactKey !== "video" || (method !== "GET" && method !== "HEAD") ||
      (ctx.upstreamTaskId !== ctx.state.requestId && ctx.upstreamTaskId !== ctx.state.remoteId)) throw new Error("artifact_not_found");
  return { method, url: videoRoot(ctx) + ctx.state.remoteId + "/content", headers: { Authorization: "Bearer " + ctx.apiKey } };
}

function render(ctx, task) {
  // 宿主填充公开任务号、模型、状态和时间戳；不回显上游快照、错误原文或临时链接。
  if (task.status === "FAILURE") return { error: { code: "video_generation_failed", message: "Video generation failed" } };
  if (task.status === "SUCCESS") return { content_url: "/v1/videos/" + encodeURIComponent(task.task_id) + "/content" };
  return {};
}

export const protocols = { openai_video: { decodeRequest, render } };
