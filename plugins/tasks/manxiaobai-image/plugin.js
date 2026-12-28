const MODEL = "kolors-4-0";
const UPSTREAM_MODEL = "kolors-4.0";
const TASKS = "/v1/image-tasks/";
const SUBMIT = TASKS + "generations";
const TASK_ID = /^[A-Za-z0-9_-]{1,160}$/;
const FIELDS = ["model", "prompt", "n", "size", "aspect_ratio", "resolution", "image", "images", "output_format", "response_format", "stream", "async", "user"];

export const meta = {
  apiVersion: 1,
  key: "manxiaobai-image",
  name: { en: "MagiRouter Images", zh: "MagiRouter 图片生成" },
  description: { en: "Kolors 4.0 image generation from text or reference images", zh: "可灵 Kolors 4.0 文生图与参考图生成" },
  icon: "text:MI",
  version: "1.0.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://manxiaobai.top",
  models: [MODEL],
  relay: [{ incoming_path: "/v1/images/generations", upstream_path: SUBMIT, models: [MODEL], converter: "plugin", auth: { type: "none" } }],
};

function publicImage(url) {
  const match = typeof url === "string" && /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(?:\/[^\s\\#]*)?$/i.exec(url);
  return match && !/\.(?:local|localhost|internal)$/i.test(match[1]) &&
    match[1].split(".").every(label => label.length > 0 && label.length <= 63 && !label.startsWith("-") && !label.endsWith("-"));
}

function mediaPath(base, url) {
  if (!base || typeof url !== "string" || !url.startsWith(base + "/generated/")) return "";
  const path = url.slice(base.length);
  return /^\/generated\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\?[^\s\\#]*)?$/.test(path) ? path : "";
}

// 宿主会给链上的每一步套用相同的路由鉴权。仅给本源提交和查单加签，取图不携带凭证。
export function signRequest(ctx, request) {
  const base = ctx.baseUrl;
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(base) || !request.url.startsWith(base + "/")) throw new Error("Invalid image service origin");
  const path = request.url.slice(base.length);
  if ((request.method === "POST" && path === SUBMIT) || (request.method === "GET" && path.startsWith(TASKS) && TASK_ID.test(path.slice(TASKS.length)))) {
    if (!ctx.apiKey) throw new Error("Missing image service credentials");
    return { headers: { Authorization: "Bearer " + ctx.apiKey } };
  }
  if (request.method === "GET" && mediaPath(base, request.url) && Object.keys(request.headers || {}).every(key => /^(?:accept|user-agent)$/i.test(key))) return {};
  throw new Error("Invalid image download request");
}

export function convertRequest(ctx, request) {
  const req = request.body;
  if (![MODEL, UPSTREAM_MODEL].includes(request.model) || !req || (req.model !== undefined && req.model !== request.model) ||
      Object.keys(req).some(key => !FIELDS.includes(key))) throw new Error("Unsupported Kolors 4.0 request or field");
  if (typeof req.prompt !== "string" || !req.prompt.trim()) throw new Error("A non-empty prompt is required");
  if ((req.n !== undefined && req.n !== 1) || (req.size !== undefined && req.size !== "auto") ||
      (req.aspect_ratio !== undefined && req.aspect_ratio !== "auto") || (req.resolution !== undefined && !["2K", "2k"].includes(req.resolution)) ||
      (req.output_format !== undefined && req.output_format !== "png")) throw new Error("Kolors 4.0 generates one 2K PNG with automatic framing");
  if (request.stream || (req.stream !== undefined && req.stream !== false) || (req["async"] !== undefined && req["async"] !== false) ||
      (req.response_format !== undefined && req.response_format !== "b64_json")) throw new Error("Use non-streaming generation with response_format b64_json");
  const body = { model: UPSTREAM_MODEL, prompt: req.prompt, n: 1, size: "auto", resolution: "2k", response_format: "url" };
  if (req.image !== undefined || req.images !== undefined) {
    if (req.image !== undefined && req.images !== undefined) throw new Error("Use image or images, not both");
    const images = req.images !== undefined ? req.images : typeof req.image === "string" ? [req.image] : req.image;
    if (!Array.isArray(images) || !images.length || images.length > 10 || !images.every(publicImage)) throw new Error("Use 1 to 10 public HTTPS reference images");
    body.images = images;
  }
  return { method: "POST", path: SUBMIT, stream: false, body, state: { polls: 0, inline: req.response_format === "b64_json" } };
}

// 非 2xx 上返回 body 会让宿主透传原错误。使用宿主明确禁止重试的错误码，不回显上游正文或临时链接。
function failed() {
  return { error: { status: 502, code: "bad_response_body", message: "Image delivery could not be confirmed; do not resubmit" } };
}

function delivered(created, image) {
  return { body: { created, status: "completed", safe_to_retry: false, data: [image] } };
}

function png(encoded) {
  // 取图步骤的 bodyBase64 由宿主编码；同时核对 PNG 签名、IHDR 和三种对齐方式下的 IEND，拒绝错误页和截断文件。
  return typeof encoded === "string" && encoded.length >= 76 && encoded.length % 4 === 0 && encoded.startsWith("iVBORw0KGgoAAAANSUhEU") &&
    (encoded.endsWith("AAAAAElFTkSuQmCC") || encoded.endsWith("AABJRU5ErkJggg==") || encoded.endsWith("AAAASUVORK5CYII="));
}

function consistentResult(item) {
  return item && !item.error && !item.submission_uncertain &&
    [item.status, item.state, item.provider_status].every(status => !status || status === "completed" || status === "succeeded");
}

function completed(ctx, body, id) {
  const result = body.result || body;
  if (!consistentResult(body) || !consistentResult(result) || (result.task_id && result.task_id !== id) ||
      (result.id && result.id !== id) || (result.model && result.model !== UPSTREAM_MODEL)) return failed();
  const data = result.data || body.data;
  let url, encoded;
  for (const item of Array.isArray(data) ? data : [data]) {
    if (!consistentResult(item)) return failed();
    if (item.url) {
      if (url || !publicImage(item.url)) return failed();
      url = item.url;
    }
    if (item.b64_json) {
      if (encoded || !png(item.b64_json) || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.b64_json)) return failed();
      encoded = item.b64_json;
    }
  }
  const timestamp = result.created || body.created_at;
  const created = Number.isSafeInteger(timestamp) && timestamp > 0 ? timestamp : utils.unixNow();
  if (encoded) return delivered(created, { b64_json: encoded });
  if (!url) return failed();
  // 仅客户端明确指定 b64_json 时，普通 Images 中继才会强制匿名下载、解码验图并移除 URL。
  if (ctx.state.inline) return delivered(created, { url });
  const path = mediaPath(ctx.baseUrl, url);
  if (!path) return failed();
  return { next: { method: "GET", path, stream: false, headers: { Accept: "image/png" } }, state: { download: true, created } };
}

export function convertResponse(ctx, response) {
  const state = ctx.state;
  if (state.download) return response.status === 200 && png(response.bodyBase64) ? delivered(state.created, { b64_json: response.bodyBase64 }) : failed();
  let body;
  try { body = JSON.parse(response.body); } catch (_) { body = null; }
  const ok = response.status === 200 || response.status === 202;
  const id = body && (body.task_id || body.id);
  if (ok) {
    if (typeof id !== "string" || !TASK_ID.test(id) || (body.id !== undefined && body.id !== id) || (state.id && state.id !== id) ||
        (body.model && body.model !== UPSTREAM_MODEL) || body.error || body.submission_uncertain) return failed();
    const status = body.status || body.state;
    if (["failed", "expired", "cancelled", "canceled"].includes(body.state)) return failed();
    if (status === "completed" || status === "succeeded") return response.status === 200 ? completed(ctx, body, id) : failed();
    if (status && !["processing", "queued", "running", "in_progress"].includes(status)) return failed();
  } else if (!state.id || (response.status !== 429 && response.status < 500)) return failed();
  // 留出最后一次请求给匿名取图。受理后只查同一任务，不使用回包中的 poll_url。
  if (state.polls >= 31) return failed();
  const task = state.id || id;
  const retryAfter = Number((response.headers || {})["Retry-After"] || 0) * 1000;
  const suggested = ok && Number.isInteger(body.poll_after_ms) ? body.poll_after_ms : 0;
  const delayMs = Math.max(state.polls < 5 ? 3000 : 10000, suggested, retryAfter);
  if (!Number.isInteger(delayMs) || delayMs > 10000) return failed();
  return {
    next: { method: "GET", path: TASKS + task, delayMs, stream: false },
    state: { id: task, polls: state.polls + 1, inline: state.inline },
  };
}

export function convertStreamEvent() { return failed(); }
