export const meta = {
  apiVersion: 1,
  key: "orbis-mj-four",
  name: "Orbis Midjourney V8.2",
  description: { en: "Synchronous generation of four independent images", zh: "同步生成四张独立候选图，按组计费" },
  version: "1.0.2",
  author: { name: "MagiRouter" },
  baseUrl: "https://api.orbiorbi.com",
  models: ["midjourney-v8.2", "midjourney-v8.2-特惠"],
  relay: [{ incoming_path: "/v1/images/generations", upstream_path: "/v1/images/generations", converter: "plugin" }],
};

const fields = ["model", "prompt", "n", "size", "aspect_ratio", "image", "images", "input_images", "response_format", "user", "stream", "async"];

export function convertRequest(ctx, request) {
  const req = request.body;
  if (!meta.models.includes(request.model) || !req || Object.keys(req).some(k => !fields.includes(k)) ||
      (req.n !== undefined && req.n !== 1) || req.stream || req["async"] || (req.response_format && req.response_format !== "url"))
    throw new Error("V8.2 requires one synchronous generation with four URL results; follow-ups are not supported");
  let prompt = req.prompt;
  if (typeof prompt !== "string" || !prompt.trim() || /(?:^|\s)--(?:v|version|niji|fast|relax|turbo|hd|q|quality|draft|repeat|r|video)(?=\s|=|$)/i.test(prompt))
    throw new Error("Use a V8.2 prompt without version, mode, quality or repeat flags");
  const inline = prompt.match(/(?:^|\s)--(?:ar|aspect)(?:\s+|=)(\S+)/i);
  const ratio = req.size || req.aspect_ratio || (inline && inline[1]) || "1:1";
  if (!/^[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(ratio) || (req.aspect_ratio && ratio !== req.aspect_ratio) || (inline && ratio !== inline[1]))
    throw new Error("Invalid or conflicting aspect ratio");
  const body = { model: "midjourney-v8.2", n: 1 };
  if (!inline) {
    if (["1:1", "16:9", "9:16"].includes(ratio)) body.size = ratio;
    else prompt += " --ar " + ratio;
  }
  if (Array.from(prompt).length > 1024) throw new Error("V8.2 prompt including flags exceeds 1024 characters");
  body.prompt = prompt;
  const refs = [].concat(req.image || [], req.images || [], req.input_images || []);
  if (refs.length > 1 || refs.some(ref => typeof ref !== "string" || !/^(?:https:\/\/[^\s]+$|data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/])/i.test(ref)))
    throw new Error("V8.2 accepts at most one HTTPS or data URL reference");
  if (refs.length) body.image = refs[0];
  return { path: "/v1/images/generations", stream: false, body: body };
}

export function convertResponse(ctx, response) {
  // 该线路不返回四宫格预览，四项都必须交付。超时或结果不完整时不可再次提交。
  // 非 2xx 的 body 会被宿主原样透传；只有 error 能明确标记回执不明。
  const failed = { error: { status: response.status >= 500 ? response.status : 502, code: "mj_unconfirmed", message: "Four V8.2 images not confirmed; do not resubmit" } };
  let result;
  try { result = JSON.parse(response.body); } catch (_) { return failed; }
  if (response.status !== 200) {
    // 明确拒单保留原始错误。带订单号、部分产物或禁止重试标记的错误不能视为拒单。
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && result && result.error &&
        !result.id && !result.task_id && !result.data && result.safe_to_retry !== false) return { body: response.body };
    return failed;
  }
  if (!result || result.error || (result.status && result.status !== "completed") || !Array.isArray(result.data) || result.data.length !== 4) return failed;
  const urls = result.data.map(item => item && item.url);
  if (urls.some((url, i) => typeof url !== "string" || !/^https:\/\/[^\s]+$/i.test(url) || urls.indexOf(url) !== i)) return failed;
  const body = { status: "completed", safe_to_retry: false, data: urls.map(url => ({ url: url })) };
  if (result.created) body.created = result.created;
  return { body: body };
}

export function convertStreamEvent() {
  return { error: { status: 502, message: "Unexpected Midjourney stream", code: "mj_unconfirmed" } };
}
