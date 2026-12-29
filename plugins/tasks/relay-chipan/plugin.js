const RES_720_ONLY = ["720p"];
const RES_480_720 = ["480p", "720p"];
const RES_480_720_1080 = ["480p", "720p", "1080p"];

const SECONDS_FIELD = {
  type: "number",
  unit: "second",
  description: { en: "Video generation unit price", zh: "视频生成单价" },
};
const INPUT_VIDEO_SECONDS_FIELD = {
  type: "number",
  unit: "second",
  description: { en: "Input video unit price", zh: "输入视频单价" },
};
const CALLS_FIELD = {
  type: "number",
  unit: "count",
  unitLabel: { en: "video", zh: "条", "zh-TW": "條" },
  description: { en: "Video generation unit price", zh: "视频生成单价" },
};
const RESOLUTION_DESCRIPTION = { en: "Output video resolution", zh: "输出视频分辨率" };

const MODEL_PROFILES = {
  "seedance-2-6-720p": {
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    billsRefVideo: true,
    refCapMode: "output_duration",
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_ref",
  },
  "seedance-2-6-按条-受限": {
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 0,
    maxRefAudios: 10,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_res",
  },
  "seedance-2-6-flash-按条-受限": {
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 0,
    maxRefAudios: 5,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_res",
  },
  "seedance-2-5-flash-720p-视参免费": {
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "seedance-2-5-按条-受限": {
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 0,
    maxRefAudios: 5,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_res",
  },
  "seedance-2-0-mini-按条-受限": {
    resolutions: RES_480_720,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 0,
    maxRefAudios: 3,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_res",
  },
  "wan-3.0": {
    resolutions: RES_480_720_1080,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    billsRefVideo: true,
    refCapMode: "min_15_output",
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_ref",
  },
  "seed-audio-1-5-video": {
    isAudioDubbing: true,
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 1,
    maxDuration: 360,
    maxRefImages: 0,
    maxRefVideos: 1,
    maxRefAudios: 1,
    usageKind: "audio_sec",
  },
};

const LEGACY_MODEL_ALIASES = {
  "wan-3.0-受限": "wan-3.0",
  "doubao-seedance-2-6-720p": "seedance-2-6-720p",
  "doubao-seedance-2-6-call-novideo": "seedance-2-6-按条-受限",
  "doubao-seedance-2-6-flash-call-novideo": "seedance-2-6-flash-按条-受限",
  "doubao-seedance-2-5-flash-720p-freevideo": "seedance-2-5-flash-720p-视参免费",
  "doubao-seedance-2-5-call-novideo": "seedance-2-5-按条-受限",
  "doubao-seedance-2-0-mini-call-novideo": "seedance-2-0-mini-按条-受限",
  "doubao-seed-audio-1-5-video": "seed-audio-1-5-video",
};

function canonicalModelName(name) {
  const t = trimmed(name);
  return LEGACY_MODEL_ALIASES[t] || t;
}

export const meta = {
  apiVersion: 1,
  key: "relay-chipan",
  name: { en: "Chipan Relay Video", zh: "池畔 视频中转" },
  icon: "text:CP",
  description: {
    en: "Unified video adapter for Chipan ai666.live enforcing integer duration, camelCase audio, and credentialless downloads",
    zh: "池畔 ai666.live 视频统一适配插件，强制整数 duration、驼峰 generateAudio 与免凭据直链代理",
  },
  version: "1.3.1",
  author: { name: "MagiRouter" },
  baseUrl: "https://ai666.live",
  models: Object.keys(MODEL_PROFILES).concat("wan-3.0-受限"),
  relay: [{ incoming_path: "/v1/models", upstream_path: "/v1/models" }],
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  usageSchema: {
    seconds: SECONDS_FIELD,
    calls: CALLS_FIELD,
    resolution: { enum: RES_480_720_1080, description: RESOLUTION_DESCRIPTION },
    input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
  },
  usageExamples: [
    { label: "Seedance 2.6 720p 5秒", facts: { seconds: 5, calls: 0, resolution: "720p", input_video_seconds: 0 } },
    { label: "wan-3.0 1080p 5秒 · 含参考视频", facts: { seconds: 5, calls: 0, resolution: "1080p", input_video_seconds: 5 } },
    { label: "Seedance 2.6 按条 720p", facts: { seconds: 0, calls: 1, resolution: "720p", input_video_seconds: 0 } },
  ],
  usageProfiles: [
    {
      models: ["seedance-2-6-720p"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RES_720_ONLY, description: RESOLUTION_DESCRIPTION },
        input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
      },
      examples: [
        { label: "720p 5秒", facts: { seconds: 5, resolution: "720p", input_video_seconds: 0 } },
        { label: "720p 5秒 · 含参考视频", facts: { seconds: 5, resolution: "720p", input_video_seconds: 5 } },
      ],
    },
    {
      models: ["wan-3.0", "wan-3.0-受限"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RES_480_720_1080, description: RESOLUTION_DESCRIPTION },
        input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
      },
      examples: [
        { label: "720p 5秒", facts: { seconds: 5, resolution: "720p", input_video_seconds: 0 } },
        { label: "1080p 5秒 · 含参考视频", facts: { seconds: 5, resolution: "1080p", input_video_seconds: 5 } },
      ],
    },
    {
      models: ["seedance-2-5-flash-720p-视参免费"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RES_720_ONLY, description: RESOLUTION_DESCRIPTION },
      },
      examples: [{ label: "720p 5秒", facts: { seconds: 5, resolution: "720p" } }],
    },
    {
      models: ["seedance-2-6-按条-受限", "seedance-2-6-flash-按条-受限", "seedance-2-5-按条-受限"],
      schema: {
        calls: CALLS_FIELD,
        resolution: { enum: RES_720_ONLY, description: RESOLUTION_DESCRIPTION },
      },
      examples: [{ label: "720p", facts: { calls: 1, resolution: "720p" } }],
    },
    {
      models: ["seedance-2-0-mini-按条-受限"],
      schema: {
        calls: CALLS_FIELD,
        resolution: { enum: RES_480_720, description: RESOLUTION_DESCRIPTION },
      },
      examples: [
        { label: "480p", facts: { calls: 1, resolution: "480p" } },
        { label: "720p", facts: { calls: 1, resolution: "720p" } },
      ],
    },
    {
      models: ["seed-audio-1-5-video"],
      schema: {
        seconds: {
          type: "number",
          unit: "second",
          description: { en: "Video dubbing unit price", zh: "视频配音单价" },
        },
      },
      examples: [{ label: "10秒 · 视频配音", facts: { seconds: 10 } }],
    },
  ],
  routes: [
    { method: "POST", path: "/v1/audio/generations", type: "submit", models: ["seed-audio-1-5-video"], decode: "decodeAudioSubmit", render: "renderAudioSubmit" },
    { method: "GET", path: "/v1/audio/tasks/:task_id", type: "query", render: "renderAudioQuery" },
  ],
  protocols: [
    { name: "openai_responses", supports: ["stream", "sync", "background"] },
    {
      name: "openai_video",
      models: [
        "seedance-2-6-720p",
        "seedance-2-6-按条-受限",
        "seedance-2-6-flash-按条-受限",
        "seedance-2-5-flash-720p-视参免费",
        "seedance-2-5-按条-受限",
        "seedance-2-0-mini-按条-受限",
        "wan-3.0",
        "wan-3.0-受限",
      ],
    },
  ],
};

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function trimmed(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function modelProfile(modelName, upstreamModel) {
  const canonicalModel = canonicalModelName(modelName);
  if (MODEL_PROFILES[canonicalModel]) return MODEL_PROFILES[canonicalModel];
  const canonicalUpstream = canonicalModelName(upstreamModel);
  if (MODEL_PROFILES[canonicalUpstream]) return MODEL_PROFILES[canonicalUpstream];
  throw new Error("unsupported model: " + (modelName || upstreamModel || ""));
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
    const str = obj ? trimmed(obj.url !== undefined ? obj.url : obj.image_url) : trimmed(item);
    if (str && out.indexOf(str) === -1) out.push(str);
  }
  return out;
}

function isDataUri(value) {
  return /^data:/i.test(trimmed(value));
}

function parseIntegerDuration(raw, profile, modelName) {
  if (raw === undefined || raw === null || raw === "") {
    return Math.max(profile.minDuration, Math.min(profile.maxDuration, 5));
  }
  const num = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof num !== "number" || !Number.isFinite(num) || !Number.isInteger(num)) {
    throw new Error("duration must be an integer");
  }
  if (num < 1 || num > 3600) {
    throw new Error("duration must be between 1 and 3600");
  }
  if (num < profile.minDuration || num > profile.maxDuration) {
    throw new Error("duration for " + modelName + " must be between " + profile.minDuration + " and " + profile.maxDuration);
  }
  return num;
}

function parseResolution(raw, profile, modelName) {
  if (raw === undefined || raw === null || trimmed(raw) === "") {
    return profile.defaultResolution;
  }
  const lowered = trimmed(raw).toLowerCase();
  if (profile.resolutions.indexOf(lowered) === -1) {
    throw new Error("resolution " + lowered + " is not supported by " + modelName + " (allowed: " + profile.resolutions.join(", ") + ")");
  }
  return lowered;
}

function parseRefVideoDurations(raw) {
  if (raw === undefined || raw === null || raw === "") return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const val = typeof arr[i] === "string" && arr[i].trim() !== "" ? Number(arr[i]) : arr[i];
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0 || val > 3600) {
      throw new Error("reference_video_durations entries must be positive numbers up to 3600");
    }
    out.push(val);
  }
  return out;
}

function parseMultipartBody(body) {
  const req = {};
  const fields = body.fields || {};
  const keys = Object.keys(fields);
  for (let i = 0; i < keys.length; i++) {
    const name = keys[i];
    const values = fields[name] || [];
    if (name === "reference_images" || name === "images" || name === "image_urls" || name === "reference_videos" || name === "videos" || name === "video_urls" || name === "reference_audios" || name === "audios" || name === "audio_urls" || name === "reference_video_durations" || name === "referenceVideoDurations") {
      req[name] = values;
    } else if (values.length === 1) {
      req[name] = values[0];
    } else if (values.length > 1) {
      req[name] = values;
    }
  }
  for (const bKey of ["generate_audio", "audio", "generateAudio", "watermark"]) {
    if (typeof req[bKey] === "string" && (req[bKey] === "true" || req[bKey] === "false")) {
      req[bKey] = req[bKey] === "true";
    }
  }
  return req;
}

function normalizeClientRequest(req, modelName, upstreamModel) {
  const profile = modelProfile(modelName, upstreamModel);
  const topHasMedia =
    Boolean(trimmed(req.first_frame_url)) ||
    Boolean(trimmed(req.last_frame_url)) ||
    Boolean(trimmed(req.image)) ||
    Boolean(trimmed(req.input_reference)) ||
    Boolean(trimmed(req.video)) ||
    (Array.isArray(req.reference_images) && req.reference_images.length > 0) ||
    (Array.isArray(req.images) && req.images.length > 0) ||
    (Array.isArray(req.image_urls) && req.image_urls.length > 0) ||
    (Array.isArray(req.reference_videos) && req.reference_videos.length > 0) ||
    (Array.isArray(req.videos) && req.videos.length > 0) ||
    (Array.isArray(req.video_urls) && req.video_urls.length > 0) ||
    (Array.isArray(req.reference_audios) && req.reference_audios.length > 0) ||
    (Array.isArray(req.audios) && req.audios.length > 0) ||
    (Array.isArray(req.audio_urls) && req.audio_urls.length > 0);
  if (plainObject(req.request) && !trimmed(req.prompt) && !topHasMedia) {
    throw new Error("do not nest parameters inside a request object; pass model, prompt, duration, resolution, and media fields at the top level");
  }

  const prompt = trimmed(req.prompt);
  const rawDuration = req.duration !== undefined ? req.duration : req.seconds;
  const duration = parseIntegerDuration(rawDuration, profile, modelName);
  const resolution = parseResolution(req.resolution, profile, modelName);
  const aspectRatio = trimmed(req.aspect_ratio !== undefined ? req.aspect_ratio : req.ratio);
  const firstFrameUrl = trimmed(req.first_frame_url);
  const lastFrameUrl = trimmed(req.last_frame_url);
  const refImages = toStringList([req.reference_images, req.images, req.image_urls, req.image, req.input_reference]);
  const refVideos = toStringList([req.reference_videos, req.videos, req.video_urls, req.video]);
  const refAudios = toStringList([req.reference_audios, req.audios, req.audio_urls]);
  const refVideoDurations = parseRefVideoDurations(req.reference_video_durations !== undefined ? req.reference_video_durations : req.referenceVideoDurations);

  if (lastFrameUrl && !profile.supportsLastFrame) {
    throw new Error("last_frame_url is not supported by " + modelName);
  }
  if (firstFrameUrl && !profile.supportsFirstFrame) {
    throw new Error("first_frame_url is not supported by " + modelName);
  }
  if (refVideos.length > 0 && profile.maxRefVideos === 0) {
    throw new Error("reference_videos is not supported by " + modelName);
  }
  if (refVideos.length > profile.maxRefVideos) {
    throw new Error("reference_videos exceeds limit (" + profile.maxRefVideos + ") for " + modelName);
  }
  if (refAudios.length > 0 && profile.maxRefAudios === 0) {
    throw new Error("reference_audios is not supported by " + modelName);
  }
  if (refAudios.length > profile.maxRefAudios) {
    throw new Error("reference_audios exceeds limit (" + profile.maxRefAudios + ") for " + modelName);
  }
  if (refImages.length > profile.maxRefImages) {
    throw new Error("reference_images exceeds limit (" + profile.maxRefImages + ") for " + modelName);
  }
  for (let i = 0; i < refVideos.length; i++) {
    if (isDataUri(refVideos[i])) {
      throw new Error("Chipan requires public http(s) URLs for reference_videos and reference_audios");
    }
  }
  for (let i = 0; i < refAudios.length; i++) {
    if (isDataUri(refAudios[i])) {
      throw new Error("Chipan requires public http(s) URLs for reference_videos and reference_audios");
    }
  }

  const hasMedia = refImages.length > 0 || Boolean(firstFrameUrl) || Boolean(lastFrameUrl) || refVideos.length > 0 || refAudios.length > 0;
  if (!prompt && !hasMedia) {
    throw new Error("field prompt or reference media is required");
  }

  const normalized = {
    model: modelName,
    duration: duration,
    resolution: resolution,
  };
  if (prompt) normalized.prompt = prompt;
  if (aspectRatio) normalized.aspect_ratio = aspectRatio;
  if (typeof req.generate_audio === "boolean") normalized.generate_audio = req.generate_audio;
  else if (typeof req.generateAudio === "boolean") normalized.generate_audio = req.generateAudio;
  else if (typeof req.audio === "boolean") normalized.generate_audio = req.audio;
  if (firstFrameUrl) normalized.first_frame_url = firstFrameUrl;
  if (lastFrameUrl) normalized.last_frame_url = lastFrameUrl;
  if (refImages.length > 0) normalized.reference_images = refImages;
  if (refVideos.length > 0) normalized.reference_videos = refVideos;
  if (refAudios.length > 0) normalized.reference_audios = refAudios;
  if (refVideoDurations.length > 0) normalized.reference_video_durations = refVideoDurations;
  if (req.seed !== undefined && req.seed !== null && req.seed !== "") {
    const seed = Number(req.seed);
    if (!Number.isFinite(seed) || !Number.isInteger(seed)) throw new Error("seed must be an integer");
    normalized.seed = seed;
  }
  return {
    action: hasMedia ? "image_to_video" : "text_to_video",
    requestBody: normalized,
  };
}

function resolveUpstreamModel(modelName, targetModel, resolution) {
  const canonical = canonicalModelName(modelName);
  const canonicalTarget = canonicalModelName(targetModel);
  if (canonical === "wan-3.0" || canonicalTarget === "wan-3.0") {
    return "wan-3.0-" + resolution + "-官";
  }
  if (canonical === "seedance-2-0-mini-按条-受限" || canonicalTarget === "seedance-2-0-mini-按条-受限") {
    return "seedance-2.0-mini-" + resolution + "-特价";
  }
  return targetModel;
}

function refVideoCap(profile, duration) {
  if (profile.refCapMode === "min_15_output") return Math.min(15, duration);
  return duration;
}

function computeInputVideoSeconds(req, profile) {
  const refVideos = Array.isArray(req.reference_videos) ? req.reference_videos : [];
  if (refVideos.length === 0) return 0;
  const cap = refVideoCap(profile, req.duration);
  const durations = Array.isArray(req.reference_video_durations) ? req.reference_video_durations : [];
  if (durations.length > 0) {
    let sum = 0;
    for (let i = 0; i < durations.length; i++) {
      const n = Number(durations[i]);
      if (Number.isFinite(n) && n > 0) sum += n;
    }
    if (sum > 0) return Math.min(cap, Math.ceil(sum));
  }
  return cap;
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
    metadata.url,
    firstMetadataUrl,
    dataMetadata.url,
    firstDataMetadataUrl,
    firstOutput && firstOutput.content_url,
    firstOutput && firstOutput.url,
    firstOutput && firstOutput.download_url,
    firstDataOutput && firstDataOutput.content_url,
    firstDataOutput && firstDataOutput.url,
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
  for (let i = 0; i < candidates.length; i++) {
    const candidate = trimmed(candidates[i]);
    if (candidate) return candidate;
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
    root.failure_reason,
    data.fail_reason,
    data.failure_reason,
    root.message,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const msg = trimmed(candidates[i]);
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

function responsesInput(req) {
  const texts = [];
  const images = [];
  const input = req.input;
  if (typeof input === "string") texts.push(input);
  else if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      const item = input[i];
      if (typeof item === "string") {
        texts.push(item);
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
      for (let j = 0; j < content.length; j++) {
        const part = content[j];
        if (typeof part === "string") {
          texts.push(part);
          continue;
        }
        if (!part || typeof part !== "object" || Array.isArray(part)) continue;
        if ((part.type === "input_text" || part.type === "text") && typeof part.text === "string") texts.push(part.text);
        if (part.type === "input_image" || part.type === "image_url") {
          let image = part.image_url;
          if (image && typeof image === "object") image = image.url;
          if (trimmed(image)) images.push(trimmed(image));
        }
      }
    }
  }
  const filtered = [];
  for (let i = 0; i < texts.length; i++) {
    if (trimmed(texts[i])) filtered.push(texts[i]);
  }
  return { prompt: filtered.join("\n"), images: images };
}

function responsesVideoText(ctx) {
  const artifact = ctx && ctx.artifacts && ctx.artifacts.video;
  const url = trimmed(artifact && artifact.url);
  if (!url) throw new Error("video artifact is unavailable");
  const escaped = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return '<video controls src="' + escaped + '"></video>';
}

function normalizeAudioDubbingRequest(req, modelName) {
  const prompt = trimmed(req.prompt);
  if (!prompt) throw new Error("prompt is required for " + modelName);
  const videoCandidates = toStringList([req.video, req.video_url, req.video_urls, req.reference_videos, req.videos]);
  const video = videoCandidates.length > 0 ? videoCandidates[0] : "";
  if (!video) throw new Error("video URL is required for " + modelName);
  if (isDataUri(video)) throw new Error("Chipan requires a public http(s) URL for video");
  const audioCandidates = toStringList([req.audio, req.audio_url, req.audio_urls, req.reference_audios, req.audios]);
  const audio = audioCandidates.length > 0 ? audioCandidates[0] : "";
  if (audio && isDataUri(audio)) throw new Error("Chipan requires a public http(s) URL for audio");
  const out = { model: modelName, prompt: prompt, video: video };
  if (audio) out.audio = audio;
  const rawDur = req.duration !== undefined ? req.duration : req.seconds !== undefined ? req.seconds : req.duration_seconds;
  if (rawDur !== undefined && rawDur !== null && rawDur !== "") {
    const d = Number(rawDur);
    if (Number.isFinite(d) && d > 0) out._duration_hint = Math.min(360, Math.max(1, Math.ceil(d)));
  }
  return { action: "audio_dubbing", requestBody: out };
}

export function buildSubmitRequest(ctx) {
  const rawReq = plainObject(ctx.requestBody) || {};
  const modelName = trimmed(ctx.model || rawReq.model);
  const targetModel = trimmed(ctx.upstreamModel || modelName);
  const profile = modelProfile(modelName, targetModel);
  if (profile.isAudioDubbing) {
    const normAudio = normalizeAudioDubbingRequest(rawReq, modelName);
    const bodyAudio = {
      model: targetModel,
      prompt: normAudio.requestBody.prompt,
      video: normAudio.requestBody.video,
    };
    if (normAudio.requestBody.audio) bodyAudio.audio = normAudio.requestBody.audio;
    return {
      url: ctx.baseUrl + "/v1/audio/generations",
      method: "POST",
      headers: {
        Authorization: "Bearer " + ctx.apiKey,
        "Content-Type": "application/json",
      },
      body: bodyAudio,
      action: normAudio.action,
    };
  }
  const norm = normalizeClientRequest(rawReq, modelName, targetModel);
  const req = norm.requestBody;
  const resolvedModel = resolveUpstreamModel(modelName, targetModel, req.resolution);

  const body = {
    model: resolvedModel,
    duration: req.duration,
    resolution: req.resolution,
  };
  if (req.prompt) body.prompt = req.prompt;
  if (req.aspect_ratio) body.aspect_ratio = req.aspect_ratio;
  if (typeof req.generate_audio === "boolean") body.generateAudio = req.generate_audio;
  if (req.first_frame_url) body.first_frame_url = req.first_frame_url;
  if (req.last_frame_url) body.last_frame_url = req.last_frame_url;
  if (req.reference_images && req.reference_images.length > 0) body.images = req.reference_images;
  if (req.reference_videos && req.reference_videos.length > 0) body.videos = req.reference_videos;
  if (req.reference_audios && req.reference_audios.length > 0) body.audios = req.reference_audios;
  if (hasOwn(req, "seed")) body.seed = req.seed;

  return {
    url: ctx.baseUrl + "/v1/video/generations",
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
  if (ctx.usagePurpose === "billing_ratios") return null;
  const rawReq = plainObject(ctx.requestBody) || {};
  const modelName = trimmed(ctx.model || rawReq.model);
  const targetModel = trimmed(ctx.upstreamModel || modelName);
  const profile = modelProfile(modelName, targetModel);
  if (profile.isAudioDubbing) {
    const normAudio = normalizeAudioDubbingRequest(rawReq, modelName).requestBody;
    const est = normAudio._duration_hint || Math.max(5, Math.ceil(normAudio.prompt.length / 5));
    return { seconds: Math.min(360, est) };
  }
  const req = normalizeClientRequest(rawReq, modelName, targetModel).requestBody;

  if (profile.usageKind === "sec_res_ref") {
    return {
      seconds: req.duration,
      resolution: req.resolution,
      input_video_seconds: computeInputVideoSeconds(req, profile),
    };
  }
  if (profile.usageKind === "sec_res") {
    return {
      seconds: req.duration,
      resolution: req.resolution,
    };
  }
  return {
    calls: 1,
    resolution: req.resolution,
  };
}

export function extractUsageOnComplete(task, taskResult, body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const usage = plainObject(root.usage) || plainObject(data.usage) || {};
  const metadata = plainObject(root.metadata) || plainObject(data.metadata) || {};
  const modelName = trimmed((task && task.model) || root.model);
  const upstreamModel = trimmed((task && task.upstreamModel) || modelName);
  let profile = null;
  try {
    profile = modelProfile(modelName, upstreamModel);
  } catch (e) {
    return null;
  }
  const facts = {};
  if (profile.usageKind === "audio_sec") {
    const audioSecCandidates = [usage.billing_seconds, usage.seconds, usage.duration, root.duration, root.seconds, metadata.duration, metadata.seconds, data.duration, data.seconds];
    for (let i = 0; i < audioSecCandidates.length; i++) {
      const val = Number(audioSecCandidates[i]);
      if (Number.isFinite(val) && val > 0 && val <= 360) {
        facts.seconds = Math.ceil(val);
        break;
      }
    }
    return Object.keys(facts).length > 0 ? facts : null;
  }
  if (profile.usageKind === "sec_res" || profile.usageKind === "sec_res_ref") {
    const secCandidates = [root.duration, root.seconds, data.duration, data.seconds, usage.video_seconds, usage.seconds, usage.duration, metadata.duration, metadata.seconds];
    for (let i = 0; i < secCandidates.length; i++) {
      const val = Number(secCandidates[i]);
      if (Number.isFinite(val) && val > 0 && val <= profile.maxDuration) {
        facts.seconds = val;
        break;
      }
    }
  }
  const resCandidates = [root.resolution, data.resolution, metadata.resolution];
  for (let i = 0; i < resCandidates.length; i++) {
    const res = trimmed(resCandidates[i]).toLowerCase();
    if (profile.resolutions.indexOf(res) !== -1) {
      facts.resolution = res;
      break;
    }
  }
  if (profile.usageKind === "sec_res_ref") {
    const refSecCandidates = [usage.input_video_seconds, usage.input_seconds, usage.ref_video_seconds, metadata.input_video_seconds, root.input_video_seconds];
    for (let i = 0; i < refSecCandidates.length; i++) {
      const raw = refSecCandidates[i];
      if (raw === undefined || raw === null || raw === "") continue;
      const val = Number(raw);
      if (Number.isFinite(val) && val >= 0 && val <= 3600) {
        facts.input_video_seconds = Math.min(val, profile.maxDuration);
        break;
      }
    }
  }
  return Object.keys(facts).length > 0 ? facts : null;
}

export function buildQueryRequest(ctx) {
  return {
    url: ctx.baseUrl + "/v1/video/generations/" + encodeURIComponent(ctx.taskId),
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
  if (directUrl) {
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

export const native = {
  decodeAudioSubmit: function (ctx) {
    if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
    const rawReq = plainObject(ctx.body.value);
    if (!rawReq) throw new Error("request body must be an object");
    const model = trimmed(rawReq.model || ctx.model);
    if (!model) throw new Error("model is required");
    const norm = normalizeAudioDubbingRequest(rawReq, model);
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
    const artifact = ctx && ctx.artifacts && ctx.artifacts.video;
    const out = {
      id: task.task_id,
      task_id: task.task_id,
      model: (task.properties || {}).origin_model_name || "",
      status: statuses[task.status] || "unknown",
      progress: Number(String(task.progress || "0").replace("%", "")) || 0,
    };
    if (artifact && artifact.url) out.metadata = { url: artifact.url };
    if (task.status === "FAILURE") out.error = { message: trimmed(task.fail_reason) || "task failed" };
    return out;
  },
};

export const protocols = {
  openai_responses: {
    decodeRequest: function (ctx) {
      if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
      const req = plainObject(ctx.body.value);
      if (!req) throw new Error("request body must be an object");
      const model = trimmed(ctx.model || req.model);
      if (!model) throw new Error("model is required");
      const input = responsesInput(req);
      const merged = Object.assign({}, req, {
        model: model,
        prompt: input.prompt || trimmed(req.prompt),
      });
      if (input.images.length > 0) {
        merged.reference_images = toStringList([req.reference_images, req.images, req.input_reference, req.image, input.images]);
      }
      const norm = normalizeClientRequest(merged, model, trimmed(ctx.upstreamModel || model));
      return {
        kind: "submit",
        model: model,
        action: norm.action,
        requestBody: norm.requestBody,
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
        metadata: { vendor: "relay-chipan" },
      };
    },
  },
  openai_video: {
    decodeRequest: function (ctx) {
      if (!ctx.body || (ctx.body.kind !== "json" && ctx.body.kind !== "multipart")) {
        throw new Error("JSON or multipart body required");
      }
      const rawReq = ctx.body.kind === "json" ? plainObject(ctx.body.value) : parseMultipartBody(ctx.body);
      if (!rawReq) throw new Error("JSON object required");
      const model = trimmed(ctx.model || rawReq.model);
      if (!model) throw new Error("model is required");
      const norm = normalizeClientRequest(rawReq, model, trimmed(ctx.upstreamModel || model));
      return {
        kind: "submit",
        model: model,
        action: norm.action,
        requestBody: norm.requestBody,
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
      if (rawMetadata && (hasOwn(rawMetadata, "url") || hasOwn(rawMetadata, "urls"))) {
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
