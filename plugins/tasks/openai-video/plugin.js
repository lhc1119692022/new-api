export const meta = {
  apiVersion: 1,
  key: "openai-video",
  name: "OpenAI Video (Gateway)",
  icon: "OpenAI",
  description: {
    en: "Generic OpenAI Video API (/v1/videos) passthrough for New API and Sub2API upstream relays",
    zh: "通用 OpenAI Video (/v1/videos) 透传插件，适配 New API / Sub2API 上游中转站的所有自定义视频模型",
  },
  version: "1.0.0",
  author: { name: "MagiRouter" },
  models: ["openai-video"],
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  usageSchema: {
    seconds: {
      type: "number",
      unit: "second",
      description: { en: "Video generation duration (seconds)", zh: "视频生成时长（秒）" },
    },
    resolution: {
      enum: ["360p", "480p", "720p", "1080p", "2k", "4k"],
      enumLabels: {
        "360p": { en: "360p", zh: "360p" },
        "480p": { en: "480p", zh: "480p" },
        "720p": { en: "720p", zh: "720p" },
        "1080p": { en: "1080p", zh: "1080p" },
        "2k": { en: "2K", zh: "2K" },
        "4k": { en: "4K", zh: "4K" },
      },
      description: { en: "Output video resolution", zh: "输出视频分辨率" },
    },
  },
  protocols: [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"],
};

const VALID_RESOLUTIONS = ["360p", "480p", "720p", "1080p", "2k", "4k"];

function trimmed(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function normalizeResolution(value) {
  const lowered = trimmed(value).toLowerCase();
  return VALID_RESOLUTIONS.includes(lowered) ? lowered : "";
}

function extractPositiveSeconds(value) {
  if (value === undefined || value === null || value === "") return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 3600) return 0;
  return parsed;
}

function validateOptionalDuration(value) {
  if (value === undefined || value === null || value === "") return;
  const parsed = Number(value);
  if (parsed === -1) return;
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 3600) {
    throw new Error("seconds must be -1 or between 1 and 3600");
  }
}

function hasMediaInput(req, files) {
  if ((files || []).length > 0) return true;
  if (!req || typeof req !== "object") return false;
  if (
    trimmed(req.input_reference) ||
    trimmed(req.image) ||
    trimmed(req.image_url) ||
    trimmed(req.first_frame_url) ||
    trimmed(req.last_frame_url) ||
    trimmed(req.last_frame) ||
    trimmed(req.video) ||
    (typeof req.audio !== "boolean" && trimmed(req.audio))
  ) {
    return true;
  }
  if (Array.isArray(req.images) && req.images.length > 0) return true;
  if (Array.isArray(req.videos) && req.videos.length > 0) return true;
  if (Array.isArray(req.audios) && req.audios.length > 0) return true;
  if (Array.isArray(req.reference_images) && req.reference_images.length > 0) return true;
  if (Array.isArray(req.reference_videos) && req.reference_videos.length > 0) return true;
  if (Array.isArray(req.reference_audios) && req.reference_audios.length > 0) return true;
  if (Array.isArray(req.references) && req.references.length > 0) return true;
  if (Array.isArray(req.media) && req.media.length > 0) return true;
  if (Array.isArray(req.content) && req.content.length > 0) return true;
  const metadata = plainObject(req.metadata);
  if (metadata && Array.isArray(metadata.content) && metadata.content.length > 0) return true;
  return false;
}

function requestValues(req, model) {
  const values = Object.assign({}, plainObject(req) || {});
  values.model = model;
  return values;
}

function mapStatus(rawStatus) {
  const normalized = trimmed(rawStatus).toLowerCase();
  const statuses = {
    queued: "QUEUED",
    pending: "QUEUED",
    submitted: "QUEUED",
    not_start: "QUEUED",
    created: "QUEUED",
    processing: "IN_PROGRESS",
    in_progress: "IN_PROGRESS",
    running: "IN_PROGRESS",
    completed: "SUCCESS",
    succeeded: "SUCCESS",
    success: "SUCCESS",
    done: "SUCCESS",
    finished: "SUCCESS",
    failed: "FAILURE",
    failure: "FAILURE",
    cancelled: "FAILURE",
    canceled: "FAILURE",
    error: "FAILURE",
  };
  return statuses[normalized] || "";
}

function extractResultUrl(body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const output = plainObject(root.output) || {};
  const metadata = plainObject(root.metadata) || {};
  const dataMetadata = plainObject(data.metadata) || {};
  const firstOutput = Array.isArray(root.outputs) && root.outputs.length > 0 ? plainObject(root.outputs[0]) : null;
  const firstDataOutput = Array.isArray(data.outputs) && data.outputs.length > 0 ? plainObject(data.outputs[0]) : null;
  const firstMetadataUrl = Array.isArray(metadata.urls) && metadata.urls.length > 0 ? metadata.urls[0] : "";
  const firstDataMetadataUrl = Array.isArray(dataMetadata.urls) && dataMetadata.urls.length > 0 ? dataMetadata.urls[0] : "";
  const candidates = [
    firstOutput && firstOutput.content_url,
    firstOutput && firstOutput.url,
    firstOutput && firstOutput.download_url,
    firstDataOutput && firstDataOutput.content_url,
    firstDataOutput && firstDataOutput.url,
    metadata.url,
    firstMetadataUrl,
    dataMetadata.url,
    firstDataMetadataUrl,
    root.video_url,
    root.result_url,
    root.url,
    root.download_url,
    data.video_url,
    data.result_url,
    data.url,
    output.video_url,
    output.url,
  ];
  for (const item of candidates) {
    const candidate = trimmed(item);
    if (candidate) return candidate;
  }
  return "";
}

function urlOrigin(rawUrl) {
  const match = trimmed(rawUrl).match(/^(https?):\/\/([^/?#]+)/i);
  if (!match) return "";
  return (match[1] + "://" + match[2]).toLowerCase();
}

function extractErrorMessage(body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const errObj = plainObject(root.error) || plainObject(data.error);
  const candidates = [
    errObj && errObj.message,
    typeof root.error === "string" ? root.error : "",
    root.fail_reason,
    root.failure_reason,
    data.fail_reason,
    data.failure_reason,
    root.message,
  ];
  for (const item of candidates) {
    const msg = trimmed(item);
    if (msg) return msg;
  }
  return "task failed";
}

function formatProgress(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 100) {
    return Math.round(value) + "%";
  }
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/%$/, "");
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed > 0 && parsed < 100) {
      return Math.round(parsed) + "%";
    }
  }
  return "";
}

function extractBodyUsageFacts(body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const video = plainObject(root.video) || plainObject(data.video) || {};
  const usage = plainObject(root.usage) || plainObject(data.usage) || {};
  const output = plainObject(root.output) || plainObject(data.output) || {};
  const metadata = plainObject(root.metadata) || plainObject(data.metadata) || {};
  const facts = {};

  const secondCandidates = [
    root.seconds,
    root.duration,
    video.duration,
    video.seconds,
    data.seconds,
    data.duration,
    output.duration,
    output.seconds,
    usage.video_seconds,
    usage.seconds,
    usage.duration,
    metadata.seconds,
    metadata.duration,
  ];
  for (const candidate of secondCandidates) {
    const secs = extractPositiveSeconds(candidate);
    if (secs > 0) {
      facts.seconds = secs;
      break;
    }
  }

  const resCandidates = [root.resolution, data.resolution, video.resolution, output.resolution, metadata.resolution];
  for (const candidate of resCandidates) {
    const res = normalizeResolution(candidate);
    if (res) {
      facts.resolution = res;
      break;
    }
  }
  return facts;
}

function responsesInput(req) {
  const texts = [];
  const images = [];
  const input = req.input;
  if (typeof input === "string") texts.push(input);
  else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string") {
        texts.push(item);
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
      for (const part of content) {
        if (typeof part === "string") {
          texts.push(part);
          continue;
        }
        if (!part || typeof part !== "object" || Array.isArray(part)) continue;
        if (["input_text", "text"].includes(part.type) && typeof part.text === "string") texts.push(part.text);
        if (["input_image", "image_url"].includes(part.type)) {
          let image = part.image_url;
          if (image && typeof image === "object") image = image.url;
          if (trimmed(image)) images.push(trimmed(image));
        }
      }
    }
  }
  return {
    prompt: texts
      .filter(function (text) {
        return trimmed(text);
      })
      .join("\n"),
    images: images,
  };
}

function responsesVideoText(ctx) {
  const artifact = ctx && ctx.artifacts && ctx.artifacts.video;
  const url = trimmed(artifact && artifact.url);
  if (!url) throw new Error("video artifact is unavailable");
  const escaped = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return '<video controls src="' + escaped + '"></video>';
}

export function buildSubmitRequest(ctx) {
  const req = plainObject(ctx.requestBody) || {};
  const files = ctx.files || [];
  const hasMedia = hasMediaInput(req, files);
  if (!trimmed(req.prompt) && !hasMedia) {
    throw new Error("field prompt or reference media is required");
  }
  const action = ctx.action === "remix" ? "remix" : hasMedia ? "image_to_video" : "text_to_video";
  const headers = { Authorization: "Bearer " + ctx.apiKey };
  const targetModel = ctx.upstreamModel || ctx.model;

  if (action === "remix") {
    headers["Content-Type"] = "application/json";
    return {
      url: ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.originTaskId) + "/remix",
      method: "POST",
      headers: headers,
      body: requestValues(req, targetModel),
      action: action,
    };
  }
  if (files.length > 0) {
    const parts = [];
    const values = requestValues(req, targetModel);
    for (const key of Object.keys(values)) {
      const value = values[key];
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item === undefined || item === null) continue;
          parts.push({ name: key, value: typeof item === "object" ? JSON.stringify(item) : item });
        }
      } else if (typeof value === "object") {
        parts.push({ name: key, value: JSON.stringify(value) });
      } else {
        parts.push({ name: key, value: value });
      }
    }
    for (const file of files) {
      parts.push({ name: file.field, fileRef: file.ref, filename: file.filename });
    }
    return {
      url: ctx.baseUrl + "/v1/videos",
      method: "POST",
      headers: headers,
      bodyType: "multipart",
      parts: parts,
      action: action,
    };
  }
  headers["Content-Type"] = "application/json";
  return {
    url: ctx.baseUrl + "/v1/videos",
    method: "POST",
    headers: headers,
    body: requestValues(req, targetModel),
    action: action,
  };
}

export function parseSubmitResponse(ctx, resp) {
  const body = plainObject(resp && resp.body) || {};
  const data = plainObject(body.data) || {};
  const taskId = trimmed(body.id || body.task_id || data.id || data.task_id);
  if (!taskId) throw new Error("task_id is empty");
  const mappedStatus = mapStatus(body.status || data.status);
  const result = { taskId: taskId, taskData: body };
  if (mappedStatus === "SUCCESS" || mappedStatus === "FAILURE") {
    const immediate = {
      taskId: taskId,
      status: mappedStatus,
      progress: "100%",
    };
    const url = extractResultUrl(body);
    if (url) immediate.url = url;
    if (mappedStatus === "FAILURE") immediate.reason = extractErrorMessage(body);
    result.immediate = immediate;
  }
  return result;
}

export function extractUsage(ctx) {
  if (ctx.action === "remix") return {};
  const req = plainObject(ctx.requestBody) || {};
  const parameters = plainObject(req.parameters) || {};
  const metadata = plainObject(req.metadata) || {};
  const facts = {};

  const secondCandidates = [req.seconds, req.duration, parameters.seconds, parameters.duration, metadata.seconds, metadata.duration];
  for (const candidate of secondCandidates) {
    const secs = extractPositiveSeconds(candidate);
    if (secs > 0) {
      facts.seconds = secs;
      break;
    }
  }
  const resCandidates = [req.resolution, metadata.resolution, parameters.resolution];
  for (const candidate of resCandidates) {
    const res = normalizeResolution(candidate);
    if (res) {
      facts.resolution = res;
      break;
    }
  }
  return facts;
}

export function extractUsageOnComplete(task, taskResult, body) {
  return extractBodyUsageFacts(body);
}

export function buildQueryRequest(ctx) {
  return {
    url: ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export function parseTaskResult(ctx, body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const rawStatus = root.status !== undefined ? root.status : data.status;
  const mapped = mapStatus(rawStatus);
  const result = { status: mapped || "UNKNOWN" };
  if (!mapped) {
    result.reason = "unrecognized status: " + String(rawStatus || "");
  }
  const progress = formatProgress(root.progress !== undefined ? root.progress : data.progress);
  if (progress) result.progress = progress;
  const resultUrl = extractResultUrl(root);
  if (resultUrl) result.url = resultUrl;
  if (result.status === "FAILURE") {
    result.reason = extractErrorMessage(root);
  }
  return result;
}

export function listArtifacts(task) {
  return task && task.status === "SUCCESS" ? [{ key: "video", type: "video", mimeType: "video/mp4" }] : [];
}

export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "video") throw new Error("artifact_not_found");
  const directUrl = extractResultUrl(ctx.data);
  const directOrigin = urlOrigin(directUrl);
  const baseOrigin = urlOrigin(ctx.baseUrl);
  if (directOrigin && directOrigin !== baseOrigin) {
    return {
      url: directUrl,
      method: ctx.clientRequest.method,
      credentialless: true,
    };
  }
  return {
    url: ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.upstreamTaskId) + "/content",
    method: ctx.clientRequest.method,
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export const protocols = {
  openai_responses: {
    decodeRequest: function (ctx) {
      if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
      const req = plainObject(ctx.body.value);
      if (!req) throw new Error("request body must be an object");
      const model = trimmed(ctx.model || req.model);
      if (!model) throw new Error("model is required");
      if (req.input !== undefined && typeof req.input !== "string" && !Array.isArray(req.input)) {
        throw new Error("input must be a string or array");
      }
      const input = responsesInput(req);
      const prompt = input.prompt || trimmed(req.prompt);
      const images = [];
      for (const image of [req.image, req.input_reference].concat(req.images || [], input.images)) {
        if (trimmed(image) && !images.includes(trimmed(image))) images.push(trimmed(image));
      }
      if (!prompt && images.length === 0) throw new Error("input is required");
      const requestBody = { model: model };
      if (prompt) requestBody.prompt = prompt;
      if (images.length > 0) requestBody.input_reference = images[0];
      if (Object.prototype.hasOwnProperty.call(req, "seconds")) requestBody.seconds = req.seconds;
      else if (Object.prototype.hasOwnProperty.call(req, "duration")) requestBody.seconds = req.duration;
      if (Object.prototype.hasOwnProperty.call(req, "size")) requestBody.size = req.size;
      if (Object.prototype.hasOwnProperty.call(req, "resolution")) requestBody.resolution = req.resolution;
      if (Object.prototype.hasOwnProperty.call(req, "metadata")) requestBody.metadata = req.metadata;
      return {
        kind: "submit",
        model: model,
        action: images.length > 0 ? "image_to_video" : "text_to_video",
        requestBody: requestBody,
      };
    },
    renderEvents: function (ctx, task, previousState) {
      const status = String(task.status || "UNKNOWN").toUpperCase();
      const value = Number(String(task.progress || "").replace("%", ""));
      const progress = Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
      const state = { status: status, progress: progress };
      if (status === "SUCCESS") {
        const text = responsesVideoText(ctx);
        const events = previousState && previousState.status === status ? [] : [{ type: "output", data: text }];
        return { events: events, state: state, done: true };
      }
      if (status === "FAILURE") {
        return { events: [{ type: "error", code: "task_failed", message: task.fail_reason || "task failed" }], state: state, done: true };
      }
      if (previousState && previousState.status === status && previousState.progress === progress) {
        return { events: [], state: state, done: false };
      }
      const event = { type: "progress", message: status.toLowerCase() };
      if (progress !== null) event.progress = progress;
      return { events: [event], state: state, done: false };
    },
    renderFinal: function (ctx) {
      return {
        output: [
          {
            type: "message",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: responsesVideoText(ctx), annotations: [], logprobs: [] }],
          },
        ],
        metadata: { vendor: "openai-video" },
      };
    },
  },
  openai_video: {
    decodeRequest: function (ctx) {
      if (!ctx.body || (ctx.body.kind !== "json" && ctx.body.kind !== "multipart")) {
        throw new Error("JSON or multipart body required");
      }
      const model = trimmed(ctx.model);
      if (ctx.body.kind === "json") {
        const req = plainObject(ctx.body.value);
        if (!req) throw new Error("JSON object required");
        validateOptionalDuration(req.seconds !== undefined ? req.seconds : req.duration);
        const hasMedia = hasMediaInput(req, []);
        return {
          kind: "submit",
          model: model || trimmed(req.model),
          action: hasMedia ? "image_to_video" : "text_to_video",
          requestBody: Object.assign({}, req, { model: model || trimmed(req.model) }),
        };
      }
      const req = {};
      const fields = ctx.body.fields || {};
      for (const name of Object.keys(fields)) {
        const values = fields[name] || [];
        if (values.length === 1) req[name] = values[0];
        else if (values.length > 1) req[name] = values;
      }
      if (typeof req.metadata === "string") {
        let parsed;
        try {
          parsed = JSON.parse(req.metadata);
        } catch (e) {
          throw new Error("metadata must be a JSON object string");
        }
        if (!plainObject(parsed)) throw new Error("metadata must be a JSON object string");
        req.metadata = parsed;
      }
      if (req.seconds !== undefined && req.seconds !== "") {
        validateOptionalDuration(req.seconds);
        req.seconds = Number(req.seconds);
      } else if (req.duration !== undefined && req.duration !== "") {
        validateOptionalDuration(req.duration);
        req.duration = Number(req.duration);
      }
      const hasMedia = hasMediaInput(req, ctx.body.files || []);
      return {
        kind: "submit",
        model: model || trimmed(req.model),
        action: hasMedia ? "image_to_video" : "text_to_video",
        requestBody: Object.assign({}, req, { model: model || trimmed(req.model) }),
      };
    },
    render: function (ctx, task) {
      const statuses = {
        NOT_START: "queued",
        SUBMITTED: "queued",
        QUEUED: "queued",
        IN_PROGRESS: "in_progress",
        SUCCESS: "completed",
        FAILURE: "failed",
      };
      const base = plainObject(task && task.data) ? Object.assign({}, task.data) : {};
      delete base.outputs;
      delete base.url;
      delete base.video_url;
      delete base.result_url;
      delete base.download_url;
      delete base.task_id;
      const rawMetadata = plainObject(base.metadata);
      if (rawMetadata && (Object.prototype.hasOwnProperty.call(rawMetadata, "url") || Object.prototype.hasOwnProperty.call(rawMetadata, "urls"))) {
        const cleanedMetadata = Object.assign({}, rawMetadata);
        delete cleanedMetadata.url;
        delete cleanedMetadata.urls;
        if (Object.keys(cleanedMetadata).length > 0) base.metadata = cleanedMetadata;
        else delete base.metadata;
      }
      const output = Object.assign(base, {
        id: task.task_id,
        object: "video",
        model: (task.properties || {}).origin_model_name || "",
        status: statuses[task.status] || "unknown",
        progress: Number(String(task.progress || "0").replace("%", "")) || 0,
        created_at: Number(task.created_at || 0),
      });
      const completedAt = Number(task.finished_at || task.updated_at || 0);
      if (completedAt > 0) output.completed_at = completedAt;
      else delete output.completed_at;
      if (task.status === "FAILURE") {
        output.error = {
          code: "video_generation_failed",
          message: trimmed(task.fail_reason) || "The video generation task failed.",
        };
      } else {
        delete output.error;
      }
      return output;
    },
  },
};
