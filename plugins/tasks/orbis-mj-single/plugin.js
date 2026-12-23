export const meta = {
  apiVersion: 1,
  key: "orbis-mj-single",
  name: "Orbis Midjourney V9-单张",
  description: { en: "Midjourney V9 single-image generation on Orbis", zh: "Orbis Midjourney V9 标准单图生成" },
  version: "1.0.1",
  author: { name: "MagiRouter" },
  baseUrl: "https://api.orbiorbi.com",
  models: ["midjourney-v9-单张"],
  fetchMode: "per_task",
  protocols: [{ name: "openai_image", models: ["midjourney-v9-单张"] }],
  usageSchema: {
    image_count: { type: "number", unit: "count", unitLabel: { en: "image", zh: "张" }, description: { en: "Image generation unit price", zh: "图片生成单价" } },
  },
};

function taskId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error("Invalid image task ID");
  return id;
}

function imageURL(body) {
  const url = body && body.metadata && body.metadata.url;
  return typeof url === "string" && /^https:\/\/[^\s]+$/i.test(url) ? url : "";
}

function decode(ctx) {
  const req = ctx.body && ctx.body.kind === "json" && ctx.body.value;
  if (ctx.model !== "midjourney-v9-单张" || ctx.operation !== "generate" || !req) throw new Error("Use JSON /v1/images/generations for midjourney-v9-单张");
  const allowed = ["model", "prompt", "n", "spec", "aspect_ratio", "response_format", "image", "images", "input_images", "sref", "style", "stream", "async", "user"];
  if (Object.keys(req).some(key => !allowed.includes(key)) || (req.n !== undefined && req.n !== 1) || (req.spec !== undefined && req.spec !== "standard") || req.stream || req["async"])
    throw new Error("midjourney-v9-单张 accepts one standard image, not 4K, batches, streams or follow-ups");
  if (req.response_format !== undefined && !["url", "b64_json"].includes(req.response_format)) throw new Error("Invalid response_format");
  if (typeof req.prompt !== "string" || !req.prompt.trim() || Array.from(req.prompt).length > 1000 || /(?:^|\s)--(?:v|version|niji|cref|oref|q|quality|hd|draft|repeat|r|fast|relax)(?=\s|=|$)/i.test(req.prompt))
    throw new Error("Use a V9 standard prompt of 1–1000 characters");
  const ratio = req.aspect_ratio || "1:1";
  if (!/^[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(ratio)) throw new Error("Invalid aspect_ratio");
  const body = { model: "midjourney-v9", prompt: req.prompt, spec: "standard", aspect_ratio: ratio };
  const images = [].concat(req.image || [], req.images || [], req.input_images || []);
  if (images.length > 20 || images.some(url => typeof url !== "string" || !/^(?:https:\/\/[^\s]+$|data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/])/i.test(url))) throw new Error("Use up to 20 HTTPS or data URL references");
  if (images.length) body.input_images = images;
  if (req.sref !== undefined) {
    if (!Array.isArray(req.sref) || req.sref.length > 14 || req.sref.some(ref => typeof ref !== "string" || !/^https:\/\/[^\s]+$/i.test(ref))) throw new Error("Use up to 14 HTTPS style references");
    body.sref = req.sref;
  }
  if (req.style !== undefined) {
    if (typeof req.style !== "string") throw new Error("Invalid style");
    body.style = req.style;
  }
  return { kind: "submit", model: ctx.model, action: images.length ? "image_to_image" : "text_to_image", requestBody: body };
}

export const protocols = {
  openai_image: {
    decodeRequest: decode,
    render: function (ctx, task) {
      const url = imageURL(task.data);
      if (!url) throw new Error("Missing midjourney-v9-单张 image");
      return { created: task.created_at, data: [{ url: url }] };
    },
  },
};

export function extractUsage() { return { image_count: 1 }; }
export function extractUsageOnComplete(task, result, body) {
  return result.status === "SUCCESS" && imageURL(body) ? { image_count: 1 } : {};
}

export function buildSubmitRequest(ctx) {
  return { method: "POST", url: ctx.baseUrl + "/v1/tasks", headers: { Authorization: "Bearer " + ctx.apiKey, "Content-Type": "application/json" }, body: ctx.requestBody };
}

export function parseSubmitResponse(ctx, response) {
  const data = response.body || {};
  const id = taskId(data.id || data.task_id);
  if (data.task_id && data.task_id !== id) throw new Error("Conflicting image task IDs");
  return { taskId: id, taskData: { id: id, status: data.status || "queued" } };
}

export function buildQueryRequest(ctx) {
  return { method: "GET", url: ctx.baseUrl + "/v1/tasks/" + taskId(ctx.taskId), headers: { Authorization: "Bearer " + ctx.apiKey } };
}

export function parseTaskResult(ctx, body, response) {
  // 非本单或非成功的查询响应不能作为原任务失败或成功的证据。
  if (!body || (response && response.status !== 200) || (body.id || body.task_id) !== ctx.taskId || (body.task_id && body.task_id !== ctx.taskId) || (body.model && body.model !== "midjourney-v9"))
    return { status: "UNKNOWN", reason: "Image task not confirmed" };
  if (body.status === "queued") return { status: "QUEUED" };
  if (body.status === "in_progress") return { status: "IN_PROGRESS" };
  if (body.status === "failed") return { status: "FAILURE", reason: "midjourney-v9-单张 generation failed" };
  if (body.status !== "completed") return { status: "UNKNOWN", reason: "Unrecognized image task status" };
  const url = imageURL(body);
  if (!url) return { status: "FAILURE", reason: "midjourney-v9-单张 completed without an image" };
  return { status: "SUCCESS", progress: "100%", url: url };
}
