const HAS_REF_VIDEO_FIELD = {
  enum: ["none", "video"],
  enumLabels: {
    none: { en: "No reference video", zh: "无参考视频" },
    video: { en: "With reference video", zh: "有参考视频" },
  },
  description: { en: "Reference video input", zh: "参考视频输入" },
};

const SECONDS_FIELD = {
  type: "number",
  unit: "second",
  description: { en: "Audio generation unit price", zh: "音频生成单价" },
};

const UNITS_FIELD = {
  type: "number",
  unit: "count",
  unitLabel: { en: "1K chars", zh: "千字", "zh-TW": "千字" },
  description: { en: "Text synthesis unit price", zh: "文本合成单价" },
};

export const meta = {
  apiVersion: 1,
  key: "relay-kazang-audio",
  name: { en: "Kazang Relay Audio", zh: "卡藏 音频中转" },
  icon: "text:KA",
  description: {
    en: "Hybrid audio adapter for Kazang gateway covering async Seed Audio/TTS tasks and sync music/speech relay",
    zh: "卡藏音频混合适配插件，覆盖 Seed 异步语音任务及 Suno/MiniMax/Gemini 同步透传",
  },
  version: "1.1.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://newapi.prompt-hubs.com",
  models: ["seed-audio-1-5", "seed-tts-3-0"],
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  usageSchema: {
    seconds: SECONDS_FIELD,
    has_reference_video: HAS_REF_VIDEO_FIELD,
    units: UNITS_FIELD,
  },
  usageExamples: [
    { label: "Seed Audio 1.5 · 10s no ref", facts: { seconds: 10, has_reference_video: "none", units: 0 } },
    { label: "Seed TTS 3.0 · 1K chars", facts: { seconds: 0, has_reference_video: "none", units: 1 } },
  ],
  usageProfiles: [
    {
      models: ["seed-audio-1-5"],
      schema: {
        seconds: SECONDS_FIELD,
        has_reference_video: HAS_REF_VIDEO_FIELD,
      },
      examples: [
        { label: "10s · audio only", facts: { seconds: 10, has_reference_video: "none" } },
        { label: "10s · with reference video", facts: { seconds: 10, has_reference_video: "video" } },
      ],
    },
    {
      models: ["seed-tts-3-0"],
      schema: {
        units: UNITS_FIELD,
      },
      examples: [
        { label: "up to 1K chars", facts: { units: 1 } },
        { label: "3K chars", facts: { units: 3 } },
      ],
    },
  ],
  routes: [
    { method: "POST", path: "/v1/audio/generations", type: "submit", models: ["seed-audio-1-5", "seed-tts-3-0"], decode: "decodeAudioSubmit", render: "renderAudioSubmit" },
    { method: "GET", path: "/v1/audio/tasks/:task_id", type: "query", render: "renderAudioQuery" },
  ],
  relay: [
    { incoming_path: "/v1/chat/completions", upstream_path: "/v1/chat/completions", models: ["suno-v6", "suno-v5.5"] },
    { incoming_path: "/v1/audio/speech", upstream_path: "/v1/audio/speech", models: ["minimax-speech-2.8-hd"] },
    { incoming_path: "/v1beta/models/{model}:generateContent", upstream_path: "/v1beta/models/{model}:generateContent", models: ["gemini-3.8-flash-tts"] },
  ],
};

function trimmed(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function toStringList(values) {
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const item = values[i];
    if (item === undefined || item === null) continue;
    if (Array.isArray(item)) {
      const nested = toStringList(item);
      for (let j = 0; j < nested.length; j++) {
        if (out.indexOf(nested[j]) === -1) out.push(nested[j]);
      }
      continue;
    }
    const obj = plainObject(item);
    const str = obj ? trimmed(obj.url !== undefined ? obj.url : obj.video_url) : trimmed(item);
    if (str && out.indexOf(str) === -1) out.push(str);
  }
  return out;
}

function extractRefLists(req) {
  const imageUrls = toStringList([req.image_urls, req.images, req.image]);
  const audioUrls = toStringList([req.audio_urls, req.audios, req.audio, req.audio_url]);
  const videoUrls = toStringList([req.video_urls, req.videos, req.video, req.video_url]);
  if (Array.isArray(req.references)) {
    for (let i = 0; i < req.references.length; i++) {
      const ref = plainObject(req.references[i]);
      if (!ref) continue;
      const u = trimmed(ref.url);
      if (!u) continue;
      const kind = trimmed(ref.type || ref.kind).toLowerCase();
      if (kind === "image" && imageUrls.indexOf(u) === -1) imageUrls.push(u);
      else if (kind === "audio" && audioUrls.indexOf(u) === -1) audioUrls.push(u);
      else if (kind === "video" && videoUrls.indexOf(u) === -1) videoUrls.push(u);
    }
  }
  return { imageUrls: imageUrls, audioUrls: audioUrls, videoUrls: videoUrls };
}

function normalizeSeedAudio(req, modelName) {
  const prompt = trimmed(req.prompt !== undefined ? req.prompt : req.input !== undefined ? req.input : req.text);
  if (!prompt) throw new Error("prompt is required for " + modelName);
  const refs = extractRefLists(req);
  const hasMedia = refs.imageUrls.length > 0 || refs.audioUrls.length > 0 || refs.videoUrls.length > 0;
  let scenario = trimmed(req.scenario || req.mode).toLowerCase();
  if (!scenario) {
    scenario = hasMedia ? "omni-dubbing" : "text-reading";
  }
  if (scenario !== "text-reading" && scenario !== "omni-dubbing") {
    throw new Error("scenario must be text-reading or omni-dubbing");
  }
  if (scenario === "text-reading") {
    if (prompt.length > 300) throw new Error("text-reading prompt must be at most 300 characters");
    if (hasMedia) throw new Error("text-reading scenario does not accept reference media");
    if (req.voice_id === undefined || req.voice_id === null || trimmed(req.voice_id) === "") {
      throw new Error("voice_id is required for text-reading scenario");
    }
  } else {
    if (prompt.length > 10000) throw new Error("omni-dubbing prompt must be at most 10000 characters");
    if (refs.imageUrls.length > 1) throw new Error("image_urls exceeds limit (1) for " + modelName);
    if (refs.audioUrls.length > 6) throw new Error("audio_urls exceeds limit (6) for " + modelName);
    if (refs.videoUrls.length > 1) throw new Error("video_urls exceeds limit (1) for " + modelName);
    if (refs.imageUrls.length > 0 && (refs.audioUrls.length > 0 || refs.videoUrls.length > 0)) {
      throw new Error("image_urls cannot be combined with audio_urls or video_urls on " + modelName);
    }
  }
  const body = { model: modelName, scenario: scenario, prompt: prompt };
  if (req.voice_id !== undefined && req.voice_id !== null && trimmed(req.voice_id) !== "") {
    const numVoice = Number(req.voice_id);
    if (typeof req.voice_id === "number" && Number.isFinite(numVoice)) body.voice_id = req.voice_id;
    else if (/^\d+$/.test(trimmed(req.voice_id))) body.voice_id = trimmed(req.voice_id);
    else body.voice_id = trimmed(req.voice_id);
  }
  if (refs.imageUrls.length > 0) body.image_urls = refs.imageUrls;
  if (refs.audioUrls.length > 0) body.audio_urls = refs.audioUrls;
  if (refs.videoUrls.length > 0) body.video_urls = refs.videoUrls;
  const rawDur = req.duration_seconds !== undefined ? req.duration_seconds : req.duration !== undefined ? req.duration : req.seconds;
  if (rawDur !== undefined && rawDur !== null && rawDur !== "") {
    const d = Number(rawDur);
    if (Number.isFinite(d) && d > 0) body._duration_hint = Math.min(360, Math.max(1, Math.ceil(d)));
  }
  return { action: scenario, requestBody: body };
}

function normalizeSeedTTS(req, modelName) {
  const prompt = trimmed(req.prompt !== undefined ? req.prompt : req.input !== undefined ? req.input : req.text);
  if (!prompt) throw new Error("prompt is required for " + modelName);
  if (prompt.length > 10000) throw new Error("prompt must be at most 10000 characters");
  const voiceRaw = req.voice_id !== undefined ? req.voice_id : req.voice;
  if (voiceRaw === undefined || voiceRaw === null || trimmed(voiceRaw) === "") {
    throw new Error("voice_id is required for " + modelName);
  }
  const body = { model: modelName, prompt: prompt, voice_id: typeof voiceRaw === "number" ? voiceRaw : trimmed(voiceRaw) };
  if (trimmed(req.callback_url)) body.callback_url = trimmed(req.callback_url);
  return { action: "tts", requestBody: body };
}

function isSeedTTS(modelName) {
  return modelName === "seed-tts-3-0" || modelName === "doubao-seed-tts-3-0" || modelName === "seed-tts-3.0";
}

function isSeedAudio(modelName) {
  return modelName === "seed-audio-1-5" || modelName === "doubao-seed-audio-1-5" || modelName === "seed-audio-1.5";
}

function normalizeAudioRequest(req, modelName) {
  if (isSeedTTS(modelName)) {
    return normalizeSeedTTS(req, modelName);
  }
  if (isSeedAudio(modelName)) {
    return normalizeSeedAudio(req, modelName);
  }
  throw new Error("unsupported audio task model: " + modelName);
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

function extractTaskId(body) {
  const root = plainObject(body) || {};
  if (Array.isArray(root.data) && root.data.length > 0) {
    const first = plainObject(root.data[0]);
    if (first && trimmed(first.task_id || first.id)) return trimmed(first.task_id || first.id);
  }
  const data = plainObject(root.data) || {};
  return trimmed(root.task_id || root.id || data.task_id || data.id);
}

function extractAudioUrl(body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const rootRes = plainObject(root.result) || {};
  const dataRes = plainObject(data.result) || {};
  const firstRootAudio = Array.isArray(rootRes.audios) && rootRes.audios.length > 0 ? plainObject(rootRes.audios[0]) : null;
  const firstDataAudio = Array.isArray(dataRes.audios) && dataRes.audios.length > 0 ? plainObject(dataRes.audios[0]) : null;
  const candidates = [
    firstDataAudio && firstDataAudio.url,
    firstRootAudio && firstRootAudio.url,
    data.audio_url,
    data.url,
    root.audio_url,
    root.url,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const u = trimmed(candidates[i]);
    if (u) return u;
  }
  return "";
}

function extractErrorMessage(body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const errObj = plainObject(root.error) || plainObject(data.error);
  const candidates = [
    errObj && errObj.message,
    typeof root.error === "string" ? root.error : "",
    root.fail_reason,
    data.fail_reason,
    root.message,
    data.message,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const msg = trimmed(candidates[i]);
    if (msg) return msg;
  }
  return "audio task failed";
}

function formatProgress(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 100) {
    return Math.round(value) + "%";
  }
  if (typeof value === "string") {
    const parsed = Number(value.trim().replace(/%$/, ""));
    if (Number.isFinite(parsed) && parsed > 0 && parsed < 100) return Math.round(parsed) + "%";
  }
  return "";
}

function urlOrigin(rawUrl) {
  const match = trimmed(rawUrl).match(/^(https?):\/\/([^/?#]+)/i);
  if (!match) return "";
  return (match[1] + "://" + match[2]).toLowerCase();
}

export function buildSubmitRequest(ctx) {
  const rawReq = plainObject(ctx.requestBody) || {};
  const modelName = trimmed(ctx.model || rawReq.model);
  const targetModel = trimmed(ctx.upstreamModel || modelName);
  const norm = normalizeAudioRequest(rawReq, modelName);
  const body = Object.assign({}, norm.requestBody, { model: targetModel });
  delete body._duration_hint;
  return {
    url: ctx.baseUrl + "/v1/audio/generations",
    method: "POST",
    headers: {
      Authorization: "Bearer " + ctx.apiKey,
      "Content-Type": "application/json",
    },
    body: body,
    action: norm.action,
  };
}

export function parseSubmitResponse(ctx, resp) {
  const body = plainObject(resp && resp.body) || {};
  const taskId = extractTaskId(body);
  if (!taskId) throw new Error("task_id is empty");
  const firstData = Array.isArray(body.data) && body.data.length > 0 ? plainObject(body.data[0]) : null;
  const dataObj = plainObject(body.data) || {};
  const mappedStatus = mapStatus((firstData && firstData.status) || body.status || dataObj.status);
  const result = { taskId: taskId, taskData: body };
  if (mappedStatus === "SUCCESS" || mappedStatus === "FAILURE") {
    const immediate = { taskId: taskId, status: mappedStatus, progress: "100%" };
    const url = extractAudioUrl(body);
    if (url) immediate.url = url;
    if (mappedStatus === "FAILURE") immediate.reason = extractErrorMessage(body);
    result.immediate = immediate;
  }
  return result;
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const rawReq = plainObject(ctx.requestBody) || {};
  const modelName = trimmed(ctx.model || rawReq.model);
  const norm = normalizeAudioRequest(rawReq, modelName).requestBody;
  if (isSeedTTS(modelName)) {
    return { units: Math.max(1, Math.min(10, Math.ceil(norm.prompt.length / 1000))) };
  }
  const hasRefVideo = Array.isArray(norm.video_urls) && norm.video_urls.length > 0;
  const est = norm._duration_hint || Math.max(5, Math.ceil(norm.prompt.length / 5));
  return {
    seconds: Math.min(360, est),
    has_reference_video: hasRefVideo ? "video" : "none",
  };
}

export function extractUsageOnComplete(task, taskResult, body) {
  const modelName = trimmed((task && task.model) || "");
  if (isSeedTTS(modelName)) {
    return null;
  }
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const usage = plainObject(data.usage) || plainObject(root.usage) || {};
  const dataRes = plainObject(data.result) || {};
  const rootRes = plainObject(root.result) || {};
  const firstAudio =
    (Array.isArray(dataRes.audios) && dataRes.audios.length > 0 && plainObject(dataRes.audios[0])) ||
    (Array.isArray(rootRes.audios) && rootRes.audios.length > 0 && plainObject(rootRes.audios[0])) ||
    null;
  const candidates = [
    usage.billing_seconds,
    usage.seconds,
    usage.output_audio_duration,
    firstAudio && firstAudio.duration,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const val = Number(candidates[i]);
    if (Number.isFinite(val) && val > 0 && val <= 360) {
      return { seconds: Math.ceil(val) };
    }
  }
  return null;
}

export function buildQueryRequest(ctx) {
  return {
    url: ctx.baseUrl + "/v1/audio/tasks/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export function parseTaskResult(ctx, body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const rawStatus = data.status !== undefined ? data.status : root.status;
  const mapped = mapStatus(rawStatus);
  const result = { status: mapped || "UNKNOWN" };
  if (!mapped) result.reason = "unrecognized status: " + String(rawStatus || "");
  const progress = formatProgress(data.progress !== undefined ? data.progress : root.progress);
  if (progress) result.progress = progress;
  const url = extractAudioUrl(root);
  if (url) result.url = url;
  if (result.status === "FAILURE") result.reason = extractErrorMessage(root);
  return result;
}

export function listArtifacts(task) {
  return task && task.status === "SUCCESS" ? [{ key: "audio", type: "audio", mimeType: "audio/mpeg" }] : [];
}

export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "audio") throw new Error("artifact_not_found");
  const directUrl = extractAudioUrl(ctx.data);
  const directOrigin = urlOrigin(directUrl);
  const baseOrigin = urlOrigin(ctx.baseUrl);
  if (directUrl && directOrigin && directOrigin !== baseOrigin) {
    return {
      url: directUrl,
      method: ctx.clientRequest.method,
      credentialless: true,
    };
  }
  return {
    url: ctx.baseUrl + "/v1/audio/tasks/" + encodeURIComponent(ctx.upstreamTaskId) + "/content",
    method: ctx.clientRequest.method,
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export const native = {
  decodeAudioSubmit: function (ctx) {
    if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
    const rawReq = plainObject(ctx.body.value);
    if (!rawReq) throw new Error("request body must be an object");
    const model = trimmed(rawReq.model || ctx.model);
    if (!model) throw new Error("model is required");
    const norm = normalizeAudioRequest(rawReq, model);
    return {
      kind: "submit",
      model: model,
      action: norm.action,
      requestBody: norm.requestBody,
    };
  },
  renderAudioSubmit: function (ctx, task) {
    return {
      code: 200,
      data: [{ id: task.task_id, task_id: task.task_id, status: "submitted" }],
    };
  },
  renderAudioQuery: function (ctx, task) {
    const statuses = {
      NOT_START: "queued",
      SUBMITTED: "queued",
      QUEUED: "queued",
      IN_PROGRESS: "in_progress",
      SUCCESS: "completed",
      FAILURE: "failed",
    };
    const data = plainObject(task && task.data) || {};
    const nested = plainObject(data.data) || data;
    const artifact = ctx && ctx.artifacts && ctx.artifacts.audio;
    const out = {
      code: 200,
      data: {
        id: task.task_id,
        task_id: task.task_id,
        model: (task.properties || {}).origin_model_name || "",
        status: statuses[task.status] || "unknown",
        progress: Number(String(task.progress || "0").replace("%", "")) || 0,
      },
    };
    if (artifact && artifact.url) {
      out.data.result = { audios: [{ url: artifact.url }] };
    }
    if (nested && nested.usage) out.data.usage = nested.usage;
    if (task.status === "FAILURE") {
      out.data.error = { message: trimmed(task.fail_reason) || "audio task failed" };
    }
    return out;
  },
};
