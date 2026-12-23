export const meta = {
  apiVersion: 1,
  key: "yy-mj-fast",
  name: "YY2IMG Midjourney Fast",
  description: { en: "Midjourney Fast generation with four individual images", zh: "Midjourney Fast 四张独立候选图" },
  version: "1.0.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://api.yy2img.ai",
  models: ["midjourney-v8.2", "midjourney-v9"],
  relay: [{ incoming_path: "/v1/images/generations", upstream_path: "/v1/images/generations/async", converter: "plugin" }],
};

const path = "/v1/images/generations/async";
const idPattern = /^[A-Za-z0-9_-]{1,160}$/;
const buttonPattern = /^(upsample|variation)[1-4]$/;
const options = { stylize: ["s", 1000], chaos: ["chaos", 100], seed: ["seed", 4294967295], weird: ["weird", 3000], sw: ["sw", 1000] };

function generation(req, version) {
  let prompt = typeof req.prompt === "string" ? req.prompt.trim() : "";
  if (!prompt || /(?:^|\s)--(?:v|version|niji|fast|relax|turbo|hd|q|quality|draft|repeat|r|video|profile|p|thinking)(?=\s|=|$)/i.test(prompt))
    throw new Error("Use the selected Fast model without version, mode, quality or repeat flags");
  const ratio = req.aspect_ratio;
  if (ratio && ratio !== "auto") {
    if (!/^[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(ratio)) throw new Error("Invalid aspect_ratio");
    const inline = prompt.match(/(?:^|\s)--(?:ar|aspect)\s+(\S+)/i);
    if (inline && inline[1] !== ratio) throw new Error("Conflicting aspect ratios");
    if (!inline) prompt += " --ar " + ratio;
  }
  if (req.sref !== undefined) {
    const refs = [].concat(req.sref);
    if (!refs.length || refs.some(ref => typeof ref !== "string" || !/^(?:https:\/\/[^\s]+|random|\d+)$/.test(ref))) throw new Error("Invalid sref");
    prompt += " --sref " + refs.join(" ");
  }
  for (const key of Object.keys(options)) {
    if (req[key] === undefined) continue;
    if (!Number.isInteger(req[key]) || req[key] < 0 || req[key] > options[key][1]) throw new Error("Invalid " + key);
    prompt += " --" + options[key][0] + " " + req[key];
  }
  for (const flag of ["raw", "tile"]) {
    if (req[flag] === true) prompt += " --" + flag;
    else if (req[flag] !== undefined && req[flag] !== false) throw new Error("Invalid " + flag);
  }
  if (prompt.length > (version === "9" ? 5994 : 8992)) throw new Error("Midjourney prompt is too long");
  const body = { model: "Midjourney", version: version, mode: "fast", n: 1, prompt: prompt };
  const images = [].concat(req.image || [], req.images || []);
  let bytes = 0;
  for (const image of images) {
    if (typeof image !== "string" || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]/i.test(image)) throw new Error("Expected a PNG, JPEG or WebP data URL");
    bytes += image.length;
  }
  if (images.length > 4 || bytes > 8388608) throw new Error("Fast accepts up to four references totaling 8 MiB");
  if (images.length) body.image = images;
  return body;
}

export function convertRequest(ctx, request) {
  const req = request.body;
  const version = request.model === "midjourney-v8.2" ? "8.2" : request.model === "midjourney-v9" ? "9" : "";
  if (!version || !req || (req.n !== undefined && req.n !== 1) || (req.version !== undefined && String(req.version) !== version) ||
      (req.mode && req.mode !== "fast") || req.resolution || req.niji_version || req.quality || req.size || req.mask || req.oref || req.cref || req.spec || req.draft || req.hd || req.thinking || req.profile || req.p)
    throw new Error("Unsupported Midjourney Fast specification");
  const state = { version: version, single: false, polls: 0 };
  let body;
  if (req.task_id || req.operation || req.custom_id || req.button || req.action) {
    // 独立前缀区分原渠道任务；无此标记的历史任务由渠道规则在提交之前转交。
    if (version !== "8.2" || !/^yy82_[A-Za-z0-9_-]{1,160}$/.test(req.task_id)) throw new Error("Follow-up requires an original V8.2 Fast task");
    let button = req.button || req.custom_id || "";
    const op = String(req.operation || req.action || "").toLowerCase();
    if (!button && /^(upsample|upscale|u|variation|v)$/.test(op) && Number.isInteger(req.index)) button = (op[0] === "u" ? "upsample" : "variation") + req.index;
    if (/^[uv][1-4]$/i.test(button)) button = (button[0].toLowerCase() === "u" ? "upsample" : "variation") + button[1];
    if (!buttonPattern.test(button) || req.images || req.image) throw new Error("Use one of the returned U/V buttons without references");
    state.single = button.indexOf("upsample") === 0;
    body = { model: "Midjourney", task_id: req.task_id.slice(5), button: button };
  } else {
    body = generation(req, version);
  }
  return { path: path, stream: false, body: body, state: state };
}

function fail(message) {
  // 受理后即使没有有效图片也不能生成第二笔订单。
  return { body: { status: "failed", safe_to_retry: false, error: { message: message, code: "mj_delivery_failed" } } };
}

function delivered(result, state) {
  const data = result && result.data;
  if (!Array.isArray(data) || data.length !== (state.single ? 1 : 5)) return fail("Unexpected Midjourney result count");
  const seen = [];
  const images = [];
  for (const item of data) {
    const url = item && item.url;
    if (typeof url !== "string" || !/^https:\/\/[^\s]+$/i.test(url) || seen.includes(url)) return fail("Missing or repeated Midjourney image");
    seen.push(url);
    images.push({ url: url });
  }
  // 第 0 项是四宫格预览，既不是独立候选图，也不参与计量。
  const body = { status: "completed", safe_to_retry: false, data: state.single ? images : images.slice(1) };
  if (result.created) body.created = result.created;
  const id = result.task_id || state.id;
  if (typeof id === "string" && idPattern.test(id)) {
    body.task_id = (state.version === "9" ? "yy9_" : "yy82_") + id;
    if (state.version === "8.2" && Array.isArray(result.buttons)) body.buttons = result.buttons.filter(b => typeof b === "string" && buttonPattern.test(b));
  }
  return { body: body };
}

export function convertResponse(ctx, response) {
  const state = ctx.state;
  let body;
  try { body = JSON.parse(response.body); } catch (_) { body = null; }
  const id = body && (body.task_id || body.id);
  const ok = response.status >= 200 && response.status < 300;
  if (!state.id && !ok) {
    // 仅确定未受理的拒单可切换渠道。查询错误、超时或带订单号的错误均不在此列。
    const rejected = !id && body && body.error && [401, 402, 403, 429, 503].includes(response.status);
    return { error: { status: rejected ? 503 : 502, code: rejected ? "mj_fast_rejected" : "mj_unconfirmed", message: rejected ? "Fast submission rejected" : "Fast submission unconfirmed" } };
  }
  if (state.id && id && state.id !== id) return fail("Midjourney task mismatch");
  if (ok && body) {
    if (body.status === "failed") return fail("Midjourney task failed");
    if (body.status === "completed" || (!body.status && body.data)) return delivered(body.result || body, state);
  }
  const task = state.id || id;
  if (typeof task !== "string" || !idPattern.test(task)) return fail("Midjourney submission did not return a usable task ID");
  if (state.polls >= 32) return fail("Midjourney task is still unconfirmed; do not resubmit");
  return {
    next: { method: "GET", path: "/v1/images/tasks/" + task, delayMs: 10000, stream: false },
    state: { id: task, version: state.version, single: state.single, polls: state.polls + 1 },
  };
}

export function convertStreamEvent() {
  return { error: { status: 502, message: "Unexpected Midjourney stream", code: "mj_unconfirmed" } };
}
