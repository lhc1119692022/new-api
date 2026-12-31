const GENERATE = "gemini-omni-1.2";
const EDIT = "gemini-omni-1.2-edit";
const MUSE = "muse-video-2.0-快速";
const MUSE_UPSTREAM = "muse-video-2.0";
const EDIT_LIMIT = 15;
// 与宿主 MaxTaskDurationSeconds 的用量校验上限一致，源片上限不是成片结算上限。
const HOST_SECONDS_LIMIT = 3600;
export const PROFILES = {
  [GENERATE]: { id: "omni-1.2", resolutions: ["360p", "720p", "1080p", "4k"], min: 3, max: 15, frameMax: 10, images: 7 },
  [EDIT]: { id: "omni-1.2-edit", resolutions: ["720p", "1080p", "4k"], images: 5 },
  [MUSE]: { id: MUSE_UPSTREAM, resolutions: ["720p"], min: 4, max: 30, images: 20, videos: 5, audios: 5,
    ratios: ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9", "auto"] },
};
const MODELS = Object.keys(PROFILES);

function schema(model) {
  return {
    seconds: { type: "number", unit: "second", description: { en: "Billable video seconds", zh: "视频计费秒数" } },
    resolution: { enum: PROFILES[model].resolutions, description: { en: "Output resolution", zh: "输出视频分辨率" } },
  };
}

export const meta = {
  apiVersion: 1,
  key: "holo-omni",
  name: { en: "Gemini Omni 1.2 & Muse Video 2.0", zh: "Gemini Omni 1.2 与 Muse Video 2.0" },
  description: { en: "Video generation and editing", zh: "视频生成与编辑" },
  icon: "text:GO",
  version: "1.1.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://gateway.dealonhorizon.us",
  models: MODELS,
  fetchMode: "per_task",
  requiredCapabilities: ["fetch-prefix@1"],
  upstreams: ["vendor"],
  protocols: ["openai_video"],
  usageSchema: schema(GENERATE),
  usageProfiles: MODELS.map(model => ({
    models: [model], schema: schema(model),
    examples: PROFILES[model].resolutions.map(resolution => ({ label: resolution + " 5s", facts: { seconds: 5, resolution } })),
  })),
};

const SIZES = {
  "640x360": ["360p", "16:9"], "360x640": ["360p", "9:16"],
  "1280x720": ["720p", "16:9"], "720x1280": ["720p", "9:16"],
  "1920x1080": ["1080p", "16:9"], "1080x1920": ["1080p", "9:16"],
  "3840x2160": ["4k", "16:9"], "2160x3840": ["4k", "9:16"],
};
const IMAGE_FIELDS = ["images", "reference_images", "image", "input_reference", "input_reference[image_url]"];
const FIELDS = ["model", "prompt", "mode", "seconds", "duration", "aspect_ratio", "size", "resolution", "video_resolution",
  "input_video", "reference_videos", "first_frame_url", "last_frame_url", ...IMAGE_FIELDS];
const MUSE_FIELDS = ["model", "prompt", "seconds", "duration", "resolution", "aspect_ratio", "ratio", "first_frame_url", "last_frame_url",
  "first_frame", "last_frame", "reference_images", "images", "reference_videos", "reference_video_durations", "reference_audios", "audios", "generate_audio"];

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function single(req, keys, fallback) {
  const fields = keys.filter(key => req[key] !== undefined);
  if (fields.length > 1) throw new Error("Specify only one field for " + keys[0]);
  return fields.length ? req[fields[0]] : fallback;
}

function profile(ctx) {
  if (!MODELS.includes(ctx.model)) throw new Error("Unsupported video model");
  if (ctx.model === MUSE && ctx.upstreamModel && ctx.upstreamModel !== MUSE_UPSTREAM) throw new Error("Conflicting Muse upstream model");
  const selected = PROFILES[ctx.model];
  if (ctx.upstreamModel && ctx.upstreamModel !== ctx.model && ctx.upstreamModel !== selected.id) throw new Error("Conflicting model mapping");
  return selected;
}

function publicHTTPS(url) {
  const match = typeof url === "string" && /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::([0-9]{1,5}))?(?:[/?][^\s\\#\x00-\x1f\x7f]*)?$/i.exec(url);
  return !!match && !/\.(?:local|localhost|internal)$/i.test(match[1]) && (!match[2] || (Number(match[2]) > 0 && Number(match[2]) <= 65535)) &&
    match[1].split(".").every(label => label.length > 0 && label.length <= 63 && !label.startsWith("-") && !label.endsWith("-"));
}

function mediaURL(item, kind) {
  if (object(item)) {
    const field = kind + "_url";
    if (Object.keys(item).some(key => key !== "url" && key !== field)) throw new Error("Unsupported media field");
    item = single(item, ["url", field]);
  }
  if (!publicHTTPS(item)) throw new Error("Media must use public HTTPS URLs");
  return item;
}

// Muse 的首尾帧不是普通参考图。保留各类素材的输入次序，不能改变提示词中的编号。
function normalizeMuse(ctx, req, selected) {
  const prompt = req.prompt.trim();
  if (Array.from(prompt).length > 32000) throw new Error("Muse prompt exceeds 32000 characters");
  const raw = single(req, ["seconds", "duration"], selected.min);
  const seconds = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
  if (!Number.isInteger(seconds) || seconds < selected.min || seconds > selected.max) throw new Error("Muse duration must be 4-30 whole seconds");
  if (req.resolution !== undefined && (typeof req.resolution !== "string" || req.resolution.toLowerCase() !== "720p")) throw new Error("Muse requires 720p");
  const ratio = single(req, ["aspect_ratio", "ratio"], "16:9");
  if (!selected.ratios.includes(ratio)) throw new Error("Unsupported Muse ratio");
  // 宿主会用解码后的请求再次校验与计费；只有 buildSubmitRequest 可以替换成供应商型号。
  const body = { model: ctx.model, prompt, seconds, resolution: "720p", aspect_ratio: ratio };
  if (req.generate_audio !== undefined) {
    if (typeof req.generate_audio !== "boolean") throw new Error("Invalid generate_audio");
    body.generate_audio = req.generate_audio;
  }
  const first = single(req, ["first_frame_url", "first_frame"]);
  const last = single(req, ["last_frame_url", "last_frame"]);
  if (last !== undefined && first === undefined) throw new Error("A first frame is required");
  if (first !== undefined) body.first_frame = mediaURL(first, "image");
  if (last !== undefined) body.last_frame = mediaURL(last, "image");
  const counts = { Image: 0, Video: 0, Audio: 0 };
  for (const [kind, field, keys, max] of [["Image", "images", ["images", "reference_images"], selected.images],
    ["Video", "reference_videos", ["reference_videos"], selected.videos], ["Audio", "audios", ["audios", "reference_audios"], selected.audios]]) {
    const values = single(req, keys);
    if (values === undefined) continue;
    if (first !== undefined || !Array.isArray(values) || !values.length || values.length > max) throw new Error("Invalid Muse reference count or mixed frames");
    body[field] = values.map(value => mediaURL(value, kind.toLowerCase()));
    counts[kind] = values.length;
  }
  // 官网可能附带有序时长；只作参考素材校验，不转发、不纳入成片秒数。
  const durations = req.reference_video_durations;
  if (durations !== undefined && (!counts.Video || !Array.isArray(durations) || durations.length !== counts.Video ||
      durations.some(n => !Number.isFinite(n) || n <= 0) || durations.reduce((sum, n) => sum + n, 0) > 30)) {
    throw new Error("Invalid Muse reference video durations");
  }
  const marker = /@(Image|Video|Audio)(\d+)\b/g;
  let match;
  while ((match = marker.exec(prompt))) {
    const index = Number(match[2]);
    if (!index || index > counts[match[1]]) throw new Error("Muse reference index out of bounds");
  }
  const refs = counts.Image + counts.Video + counts.Audio;
  return { kind: "submit", model: ctx.model, action: first !== undefined ? "image_to_video" : refs ? "reference_to_video" : "text_to_video", requestBody: body };
}

function normalize(ctx, req) {
  const selected = profile(ctx);
  const edit = ctx.model === EDIT;
  const fields = ctx.model === MUSE ? MUSE_FIELDS : FIELDS;
  if (!object(req) || Object.keys(req).some(key => !fields.includes(key))) throw new Error("Unsupported video request or field");
  if (req.model !== undefined && req.model !== ctx.model) throw new Error("Conflicting video model");
  if (typeof req.prompt !== "string" || !req.prompt.trim()) throw new Error("prompt is required");
  if (ctx.model === MUSE) return normalizeMuse(ctx, req, selected);
  const size = req.size === undefined ? [] : typeof req.size === "string" && SIZES[req.size];
  if (!Array.isArray(size)) throw new Error("Unsupported video size");
  const rawResolution = single(req, ["resolution", "video_resolution"], size[0] || "720p");
  const resolution = typeof rawResolution === "string" && rawResolution.toLowerCase();
  if (!selected.resolutions.includes(resolution) || (size[0] && size[0] !== resolution)) throw new Error("Unsupported or conflicting resolution");
  const ratio = req.aspect_ratio === undefined ? size[1] || "16:9" : req.aspect_ratio;
  if (!["16:9", "9:16"].includes(ratio) || (size[1] && size[1] !== ratio)) throw new Error("Unsupported or conflicting aspect_ratio");
  const body = { model: ctx.model, prompt: req.prompt.trim(), video_resolution: resolution, aspect_ratio: ratio };
  const frames = req.first_frame_url !== undefined || req.last_frame_url !== undefined;
  let images = single(req, IMAGE_FIELDS);
  if (frames) {
    if (edit || images !== undefined || req.first_frame_url === undefined) throw new Error("Invalid first or last frame");
    images = req.last_frame_url === undefined ? [req.first_frame_url] : [req.first_frame_url, req.last_frame_url];
  } else if (images === undefined) images = [];
  else if (req.images === undefined && req.reference_images === undefined) images = [images];
  if (!Array.isArray(images) || images.length > selected.images) throw new Error("Invalid reference image count");
  if (images.length) body.images = images.map(item => mediaURL(item, "image"));
  if (edit) {
    if (req.seconds !== undefined || req.duration !== undefined || (req.mode !== undefined && req.mode !== "edit")) throw new Error("Video edits must omit duration and use edit mode");
    const videos = req.input_video === undefined ? req.reference_videos : [req.input_video];
    // 热装宿主不测量任意外部源片。只传单个 HTTPS MP4，由接收端验证实际格式、3–15 秒和 100 MiB 限制。
    if ((req.input_video !== undefined && req.reference_videos !== undefined) || !Array.isArray(videos) || videos.length !== 1 ||
        !publicHTTPS(videos[0]) || !/\.mp4$/i.test(videos[0].split("?")[0])) throw new Error("A single public HTTPS MP4 is required (3-15s, up to 100 MiB)");
    body.mode = "edit";
    body.reference_videos = videos;
  } else {
    if (req.input_video !== undefined || req.reference_videos !== undefined) throw new Error("Use the video editing model for video input");
    // 两张普通参考图默认是 r2v；只有显式首尾帧才缩短时长上限。
    const n = images.length;
    const inferred = !n ? "t2v" : frames && n === 2 ? "i2v_fl" : n === 1 && req.reference_images === undefined ? "i2v" : "r2v";
    const mode = req.mode === undefined ? inferred : req.mode;
    if ((frames && mode !== inferred) || !((mode === "t2v" && !n) || (mode === "i2v" && n === 1) ||
        (mode === "i2v_fl" && n === 2) || (mode === "r2v" && n > 0))) throw new Error("Images do not match the video mode");
    const raw = single(req, ["seconds", "duration"], 10);
    const seconds = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
    const maximum = mode === "i2v_fl" ? selected.frameMax : selected.max;
    if (!Number.isInteger(seconds) || seconds < selected.min || seconds > maximum) throw new Error("seconds must be an integer between 3 and " + maximum);
    body.mode = mode;
    body.seconds = seconds;
  }
  return { kind: "submit", model: ctx.model, action: edit ? "video_edit" : images.length ? "image_to_video" : "text_to_video", requestBody: body };
}

function decodeRequest(ctx) {
  const body = ctx.body || {};
  if ((body.files && body.files.length) || (ctx.files && ctx.files.length)) throw new Error("Use HTTPS URLs instead of file uploads");
  if (body.kind === "json") return normalize(ctx, body.value);
  if (body.kind !== "multipart") throw new Error("Use JSON or multipart text fields");
  const req = Object.create(null);
  for (const key of Object.keys(body.fields || {})) {
    const values = body.fields[key];
    if (["images", "reference_images", "reference_videos", "audios", "reference_audios"].includes(key)) req[key] = values;
    else if (values.length === 1) req[key] = values[0];
    else throw new Error("Repeated video request field");
  }
  if (req.generate_audio === "true" || req.generate_audio === "false") req.generate_audio = req.generate_audio === "true";
  return normalize(ctx, req);
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const body = normalize(ctx, ctx.requestBody).requestBody;
  // 编辑只预留源片上限，不能从 URL、客户端时长或任务回显推算计费秒数。
  return { seconds: ctx.model === EDIT ? EDIT_LIMIT : body.seconds, resolution: body.video_resolution || body.resolution };
}

function root(ctx) {
  if (typeof ctx.baseUrl !== "string" || ctx.baseUrl.replace(/\/+$/, "") !== meta.baseUrl || !ctx.apiKey) throw new Error("Invalid video channel configuration");
  return meta.baseUrl + "/v1/videos";
}

function validId(id) {
  return typeof id === "string" && /^task_[a-zA-Z0-9_-]{1,123}$/.test(id);
}

export function buildSubmitRequest(ctx) {
  const intent = normalize(ctx, ctx.requestBody);
  // 字符串描述符锁定已校验的规格和素材，防止预扣后被渠道参数覆盖。
  const body = JSON.stringify({ ...intent.requestBody, model: profile(ctx).id });
  if (!validId(ctx.publicTaskId)) throw new Error("Invalid video request ID");
  return {
    method: "POST", url: root(ctx) + (ctx.model === EDIT ? "/edits" : ""), action: intent.action,
    headers: { Authorization: "Bearer " + ctx.apiKey, "Content-Type": "application/json", "Idempotency-Key": ctx.publicTaskId }, body,
  };
}

function matches(body, model) {
  return object(body) && validId(body.id) && (body.task_id === undefined || body.task_id === body.id) &&
    (body.object === undefined || body.object === "video") && (body.model === undefined || body.model === model);
}

export function parseSubmitResponse(ctx, response) {
  const body = response.body;
  // 已收到 2xx 时不抛出可换渠道重发的错误。无有效编号则无法安全续查，不能用本地编号猜测远端任务。
  if (!matches(body, profile(ctx).id) || body.status === "failed") {
    return { taskId: ctx.publicTaskId, taskData: { status: "failed" },
      immediate: { taskId: ctx.publicTaskId, status: "FAILURE", progress: "100%", reason: "Video submission could not be confirmed" } };
  }
  const req = normalize(ctx, ctx.requestBody).requestBody;
  const state = { requestId: ctx.publicTaskId, remoteId: body.id, model: ctx.model, resolution: req.video_resolution || req.resolution };
  if (ctx.model !== EDIT) state.seconds = req.seconds;
  // 即使提交响应已完成，也只通过原任务取件、核验并结算。
  return { taskId: body.id, taskData: { status: "queued" }, state };
}

// 旧单的公开名就是供应商型号。只在原单校验后复用其规格，不注册旧名或允许新提交。
function taskModel(name) {
  return name === MUSE_UPSTREAM ? MUSE : name;
}

function owns(state, local, remote) {
  if (!object(state) || state.requestId !== local || !validId(local) || state.remoteId !== remote || !validId(remote)) return false;
  const model = taskModel(state.model);
  return MODELS.includes(model) && PROFILES[model].resolutions.includes(state.resolution);
}

function queryProfile(ctx) {
  if (!owns(ctx.state, ctx.publicTaskId, ctx.taskId) || ctx.state.model !== ctx.model) return null;
  return profile({ model: taskModel(ctx.model), upstreamModel: ctx.upstreamModel });
}

function taskURL(ctx) {
  if (!queryProfile(ctx)) throw new Error("Invalid video task identity");
  return root(ctx) + "/" + ctx.taskId;
}

export function buildQueryRequest(ctx) {
  return { method: "GET", url: taskURL(ctx), headers: { Authorization: "Bearer " + ctx.apiKey } };
}

const READ_SIZE = 65536;

function readContent(ctx, url, start) {
  const headers = { Range: "bytes=" + start + "-" + (start + READ_SIZE - 1) };
  if (url === taskURL(ctx) + "/content") headers.Authorization = "Bearer " + ctx.apiKey;
  // Muse 的取件代理可能忽略 Range，不能为了确认文件头把整段成片加载进插件。
  const prefix = taskModel(ctx.model) === MUSE && start === 0;
  const res = utils.fetch({ method: "GET", url, headers, responseType: "bytes", timeoutMs: 8000,
    ...(prefix ? { responsePrefixBytes: READ_SIZE } : {}) });
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    let target = res.headers.Location;
    if (typeof target === "string" && /^\/(?!\/)/.test(target)) target = meta.baseUrl + target;
    return publicHTTPS(target) ? { redirect: target } : null;
  }
  if (res.status !== 206 && res.status !== 200) return null;
  const type = (res.headers["Content-Type"] || "").split(";")[0].trim().toLowerCase();
  if (type !== "video/mp4" && type !== "application/octet-stream") return null;
  const view = new DataView(res.body);
  const length = view.byteLength;
  if (res.truncated) {
    if (!prefix || res.status !== 200 || length !== READ_SIZE || res.headers["Content-Range"]) return null;
    const total = Number(res.headers["Content-Length"] || length + 1);
    if (!Number.isSafeInteger(total) || total <= length) return null;
    return { start, total, view };
  }
  if (!length || (res.headers["Content-Length"] && Number(res.headers["Content-Length"]) !== length)) return null;
  if (res.status === 200) return start === 0 && !res.headers["Content-Range"] ? { start, total: length, view } : null;
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers["Content-Range"] || "");
  if (!range || Number(range[1]) !== start || Number(range[2]) !== start + length - 1) return null;
  const total = Number(range[3]);
  if (!Number.isSafeInteger(total) || length !== Math.min(total - start, READ_SIZE)) return null;
  return { start, total, view };
}

function uint64(view, at) {
  return view.getUint32(at) * 4294967296 + view.getUint32(at + 4);
}

// 只沿 ISO BMFF 盒边界查找 moov/mvhd，跳过可能很大的 mdat，禁止在媒体载荷中搜索伪造的标记。
function movieSeconds(ctx, url, chunk) {
  const total = chunk.total;
  let reads = 1;
  function read(at, count) {
    if (at + count > total) throw new Error("Truncated video header");
    if (at < chunk.start || at + count > chunk.start + chunk.view.byteLength) {
      if (++reads > 3) throw new Error("Video header exceeds read budget");
      chunk = readContent(ctx, url, at);
      if (!chunk || chunk.total !== total || chunk.view.byteLength < count) throw new Error("Invalid video range");
    }
    return new DataView(chunk.view.buffer, at - chunk.start, count);
  }
  function box(at, end) {
    if (at + 8 > end) throw new Error("Invalid video box");
    const head = read(at, 8);
    let size = head.getUint32(0);
    const header = size === 1 ? 16 : 8;
    if (size === 1) size = uint64(read(at + 8, 8), 0);
    else if (!size) size = end - at;
    if (!Number.isSafeInteger(size) || size < header || at + size > end) throw new Error("Invalid video box size");
    return { type: head.getUint32(4), begin: at + header, end: at + size };
  }
  let seconds = 0;
  let media = false;
  let offset = 0;
  for (let i = 0; i < 32 && offset < total; i++) {
    const top = box(offset, total);
    if (top.type === 0x6d646174 && top.end > top.begin) media = true; // mdat
    if (top.type === 0x6d6f6f76) { // moov
      let child = top.begin;
      for (let j = 0; j < 32 && child < top.end; j++) {
        const part = box(child, top.end);
        if (part.type === 0x6d766864) { // mvhd
          if (part.end - part.begin < 20) return 0;
          const mvhd = read(part.begin, Math.min(32, part.end - part.begin));
          const version = mvhd.getUint8(0);
          if (version > 1 || (version === 1 && mvhd.byteLength < 32)) return 0;
          const timescale = mvhd.getUint32(version ? 20 : 12);
          const ticks = version ? uint64(mvhd, 24) : mvhd.getUint32(16);
          if (!timescale || !Number.isSafeInteger(ticks) || !ticks || (!version && ticks === 4294967295)) return 0;
          seconds = Math.ceil(ticks / timescale);
          if (seconds > HOST_SECONDS_LIMIT) return 0;
          break;
        }
        child = part.end;
      }
    }
    if (media && seconds) return seconds;
    offset = top.end;
  }
  return 0;
}

function delivery(ctx) {
  try {
    let url = taskURL(ctx) + "/content";
    let chunk = readContent(ctx, url, 0);
    if (chunk && chunk.redirect) {
      // 生成按请求计费，可由宿主无凭据代理外部签名链接。编辑必须先在允许的源上读到真实成片时长。
      if (!chunk.redirect.startsWith(meta.baseUrl + "/")) return ctx.model !== EDIT ? { redirected: true } : null;
      url = chunk.redirect;
      chunk = readContent(ctx, url, 0);
    }
    if (!chunk || !chunk.view || chunk.view.byteLength < 16 || chunk.view.getUint32(4) !== 0x66747970) return null; // ftyp
    const size = chunk.view.getUint32(0);
    if (size < 16 || size >= chunk.total) return null;
    if (ctx.model !== EDIT) return {};
    const seconds = movieSeconds(ctx, url, chunk);
    return seconds ? { seconds } : null;
  } catch {
    return null;
  }
}

export function parseTaskResult(ctx, body, response) {
  const selected = queryProfile(ctx);
  if (!response || response.status !== 200 || !selected || !matches(body, selected.id) || body.id !== ctx.taskId) return { status: "UNKNOWN" };
  switch (body.status) {
    case "queued": return { status: "QUEUED" };
    case "processing":
    case "in_progress":
      return Number.isInteger(body.progress) && body.progress >= 0 && body.progress < 100 ?
        { status: "IN_PROGRESS", progress: body.progress + "%" } : { status: "IN_PROGRESS" };
    case "failed":
    case "canceled":
    case "cancelled": return { status: "FAILURE", reason: "Video processing failed" };
    case "completed": {
      const verified = !body.error && delivery(ctx);
      if (!verified) return { status: "IN_PROGRESS" };
      return { status: "SUCCESS", progress: "100%", state: { ...ctx.state, ...verified, verified: true } };
    }
    default: return { status: "UNKNOWN" };
  }
}

function delivered(state, local, remote) {
  return owns(state, local, remote) && state.verified === true && Number.isInteger(state.seconds) &&
    state.seconds >= (state.model === EDIT ? 1 : PROFILES[taskModel(state.model)].min) &&
    state.seconds <= (state.model === EDIT ? HOST_SECONDS_LIMIT : PROFILES[taskModel(state.model)].max);
}

export function extractUsageOnComplete(ctx, result) {
  // 同一轮的核验结果位于 result.plugin_state，ctx.state 仍是上一轮快照。
  const state = result && result.plugin_state;
  if (!result || result.status !== "SUCCESS" || !delivered(state, ctx.publicTaskId, ctx.taskId) || state.model !== ctx.model) return null;
  return { seconds: state.seconds, resolution: state.resolution };
}

export function listArtifacts(task) {
  if (task.status !== "SUCCESS" || !delivered(task.state, task.taskId, task.state && task.state.remoteId)) return [];
  return [{ key: "video", type: "video", mimeType: "video/mp4" }];
}

export function buildContentRequest(ctx) {
  const method = ctx.clientRequest && ctx.clientRequest.method;
  if (!listArtifacts(ctx).length || ctx.artifactKey !== "video" || (method !== "GET" && method !== "HEAD") ||
      ctx.upstreamTaskId !== ctx.state.remoteId) throw new Error("artifact_not_found");
  const url = root(ctx) + "/" + ctx.upstreamTaskId + "/content";
  if (ctx.state.redirected) {
    // 临时地址不写入状态，每次取件用同一任务号换取新地址，绝不携带渠道凭据跨域。
    const current = readContent({ ...ctx, publicTaskId: ctx.taskId, taskId: ctx.upstreamTaskId, model: ctx.state.model }, url, 0);
    if (!current || !current.redirect) throw new Error("artifact_not_found");
    return { method, url: current.redirect, credentialless: true };
  }
  return { method, url, headers: { Authorization: "Bearer " + ctx.apiKey } };
}

function render(ctx, task) {
  if (task.status === "FAILURE") return { error: { code: "video_processing_failed", message: "Video processing failed" } };
  if (task.status === "SUCCESS") return { content_url: "/v1/videos/" + encodeURIComponent(task.task_id) + "/content" };
  return {};
}

export const protocols = { openai_video: { decodeRequest, render } };
