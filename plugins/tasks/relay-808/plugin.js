const RESOLUTIONS_WAN = ["480p", "720p", "1080p"];
const RESOLUTIONS_PIXVERSE = ["480p", "720p", "1080p", "2k"];
const RESOLUTIONS_KLING_DRAFT = ["480p"];
const WAN_OFFICIAL_RATIOS = ["16:9", "9:16", "4:3", "3:4", "1:1", "adaptive"];
const WIDE_RATIOS = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];
const RESOLUTIONS_KIVO_UPSCALE = ["720p", "1080p", "2k", "4k"];
const RESOLUTIONS_KIVO_EDIT = ["480p", "720p", "1080p", "4k"];
const ALL_RESOLUTIONS = ["480p", "720p", "1080p", "2k", "4k"];

const UPSCALE_MODES = ["standard", "cinema", "paz"];
const UPSCALE_FPS_TIERS = ["std", "60fps"];
const KIVO_EDIT_ENGINES = ["happywan", "seedance-2.5-flash", "happywan-prime", "seedance-2.5"];
const KIVO_EXTEND_ENGINES = ["seedance-2.5-flash", "seedance-2.5"];
const ENGINE_LABELS = {
  happywan: { en: "HappyWan", zh: "HappyWan" },
  "seedance-2.5-flash": { en: "Seedance 2.5 Flash", zh: "Seedance 2.5 Flash" },
  "happywan-prime": { en: "HappyWan Prime", zh: "HappyWan Prime" },
  "seedance-2.5": { en: "Seedance 2.5", zh: "Seedance 2.5" },
};
const KIVO_EDIT_RETAIL_PER_SEC = {
  happywan: { "480p": 0.205, "720p": 0.5, "1080p": 1.15 },
  "seedance-2.5-flash": { "480p": 0.28, "720p": 0.8 },
  "happywan-prime": { "480p": 0.32, "720p": 0.8, "1080p": 2.0 },
  "seedance-2.5": { "480p": 0.36, "720p": 1.04, "1080p": 3.6, "4k": 7.7 },
};

const SECONDS_FIELD = {
  type: "number",
  unit: "second",
  description: { en: "Video generation unit price", zh: "视频生成单价" },
};
const VIDEO_PROCESS_SECONDS_FIELD = {
  type: "number",
  unit: "second",
  description: { en: "Video processing unit price", zh: "视频处理单价" },
};
const INPUT_VIDEO_SECONDS_FIELD = {
  type: "number",
  unit: "second",
  description: { en: "Input video unit price", zh: "输入视频单价" },
};
const RESOLUTION_DESCRIPTION = { en: "Output video resolution", zh: "输出视频分辨率" };

const SCHEMA_SEC_RES_REF = {
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_WAN, description: RESOLUTION_DESCRIPTION },
  input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
};
const SCHEMA_SEC_RES_WAN = {
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_WAN, description: RESOLUTION_DESCRIPTION },
};
const SCHEMA_SEC_RES_REF_PIXVERSE = {
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_PIXVERSE, description: RESOLUTION_DESCRIPTION },
  input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
};
const SCHEMA_SEC_RES_KLING_DRAFT = {
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_KLING_DRAFT, description: RESOLUTION_DESCRIPTION },
};
const SCHEMA_KIVO_ERASE = {
  seconds: VIDEO_PROCESS_SECONDS_FIELD,
};
const SCHEMA_KIVO_UPSCALE = {
  seconds: VIDEO_PROCESS_SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_KIVO_UPSCALE, description: RESOLUTION_DESCRIPTION },
  mode: {
    enum: UPSCALE_MODES,
    description: { en: "Upscale quality mode", zh: "超分模式" },
    enumLabels: {
      standard: { en: "Fast / Standard", zh: "极速 / 标准" },
      cinema: { en: "Cinema", zh: "电影画质" },
      paz: { en: "PAZ (2K/4K)", zh: "PAZ 精修 (2K/4K)" },
    },
  },
  fps: {
    enum: UPSCALE_FPS_TIERS,
    description: { en: "Target frame rate", zh: "目标帧率" },
    enumLabels: {
      std: { en: "Original / 30fps", zh: "原帧率 / 30fps" },
      "60fps": { en: "60fps Interpolation", zh: "60fps 补帧" },
    },
  },
};
const SCHEMA_SEC_RES_KIVO_EDIT = {
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_KIVO_EDIT, description: RESOLUTION_DESCRIPTION },
  engine: {
    enum: KIVO_EDIT_ENGINES,
    description: { en: "Video editing engine", zh: "视频编辑引擎" },
    enumLabels: ENGINE_LABELS,
  },
};
const SCHEMA_SEC_RES_KIVO_EXTEND = {
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_KIVO_EDIT, description: RESOLUTION_DESCRIPTION },
  engine: {
    enum: KIVO_EXTEND_ENGINES,
    description: { en: "Video extension engine", zh: "视频延长引擎" },
    enumLabels: {
      "seedance-2.5-flash": ENGINE_LABELS["seedance-2.5-flash"],
      "seedance-2.5": ENGINE_LABELS["seedance-2.5"],
    },
  },
  input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
};

const MODEL_PROFILES = {
  "wan-3.0": {
    route: { id: "wan3.0-官key", ratios: WAN_OFFICIAL_RATIOS },
    resolutions: RESOLUTIONS_WAN,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    smartDuration: true,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 15,
    billsRefVideo: true,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  "wan-3.0-视参免费": {
    resolutions: RESOLUTIONS_WAN,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    smartDuration: false,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 30,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  "wan-3.0-prime": {
    route: { id: "wan-3.0-prime-官key", ratios: WAN_OFFICIAL_RATIOS },
    resolutions: RESOLUTIONS_WAN,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    smartDuration: true,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 15,
    billsRefVideo: true,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  happywan: {
    route: { id: "happywan-官key", ratios: WIDE_RATIOS, maxTotalMedia: 50, audioNeedsVisual: true },
    resolutions: RESOLUTIONS_WAN,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 45,
    smartDuration: false,
    maxRefImages: 50,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    billsRefVideo: true,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  "happywan-视参免费": {
    resolutions: RESOLUTIONS_WAN,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 45,
    smartDuration: false,
    maxRefImages: 50,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 45,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  "happywan-prime": {
    route: { id: "happywan-prime-官key", ratios: WIDE_RATIOS, maxTotalMedia: 50, audioNeedsVisual: true },
    resolutions: RESOLUTIONS_WAN,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 45,
    smartDuration: false,
    maxRefImages: 50,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    billsRefVideo: true,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  "pixverse-v7-受限": {
    route: { id: "pixverse-v7", ratios: ["16:9", "4:3", "3:2", "21:9", "1:1", "9:16", "3:4", "2:3"], maxTotalMedia: 40, audioNeedsVisual: true },
    resolutions: RESOLUTIONS_PIXVERSE,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 60,
    smartDuration: false,
    maxRefImages: 30,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 30,
    billsRefVideo: true,
    supportsFirstFrame: true,
    supportsLastFrame: false,
  },
  "kling-4.5-样片-受限": {
    route: { id: "kling-4.5-draft", ratios: WIDE_RATIOS },
    resolutions: RESOLUTIONS_KLING_DRAFT,
    defaultResolution: "480p",
    minDuration: 4,
    maxDuration: 45,
    smartDuration: false,
    maxRefImages: 2,
    maxTotalImages: 2,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    billsRefVideo: false,
    supportsFirstFrame: true,
    supportsLastFrame: true,
  },
  "erase-subtitles": {
    isKivoTool: true,
    upstreamModel: "kivo-erase-subtitles",
    kivoPath: "/v1/videos/erase-subtitles",
    resolutions: ALL_RESOLUTIONS,
    defaultResolution: "1080p",
    minDuration: 1,
    maxDuration: 3600,
    maxRefImages: 0,
    maxRefVideos: 1,
    maxRefAudios: 0,
    usageKind: "erase_sec",
  },
  "video-upscale": {
    isKivoTool: true,
    upstreamModel: "kivo-video-upscale",
    kivoPath: "/v1/videos/upscale",
    resolutions: RESOLUTIONS_KIVO_UPSCALE,
    defaultResolution: "1080p",
    minDuration: 5,
    maxDuration: 3600,
    maxRefImages: 0,
    maxRefVideos: 1,
    maxRefAudios: 0,
    usageKind: "upscale_sec_res_mode_fps",
  },
  "video-edit": {
    isKivoTool: true,
    upstreamModel: "kivo-video-edit",
    kivoPath: "/v1/videos/edit",
    resolutions: RESOLUTIONS_KIVO_EDIT,
    defaultResolution: "720p",
    minDuration: 1,
    maxDuration: 60,
    maxRefImages: 0,
    maxRefVideos: 1,
    maxRefAudios: 0,
    usageKind: "edit_sec_res",
  },
  "video-extend": {
    isKivoTool: true,
    upstreamModel: "kivo-video-extend",
    kivoPath: "/v1/videos/extend",
    resolutions: RESOLUTIONS_KIVO_EDIT,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    usageKind: "extend_sec_res",
  },
};

const LEGACY_MODEL_ALIASES = {
  "kling-4.5-draft-受限": "kling-4.5-样片-受限",
  "kivo-erase-subtitles": "erase-subtitles",
  "kivo-video-upscale": "video-upscale",
  "kivo-video-edit": "video-edit",
  "kivo-video-extend": "video-extend",
  "wan-3.0-freevideo": "wan-3.0-视参免费",
  "happywan-freevideo": "happywan-视参免费",
  "pixverse-v7": "pixverse-v7-受限",
  "kling-4.5-draft": "kling-4.5-样片-受限",
};

function canonicalModelName(name) {
  const t = trimmed(name);
  return LEGACY_MODEL_ALIASES[t] || t;
}

export const meta = {
  apiVersion: 1,
  key: "relay-808",
  name: { en: "808 Relay Video", zh: "808 视频中转" },
  icon: "text:808",
  description: {
    en: "Unified video adapter for 808relay endpoints with flat request normalization and short-clip routing",
    zh: "808 中转视频统一适配插件，规范扁平参数并自动路由 happywan 短视频端点",
  },
  version: "1.6.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://va.808relay.com",
  allowedHosts: ["img3.skylee9.cloudns.ch"],
  models: Object.keys(MODEL_PROFILES),
  relay: [{ incoming_path: "/v1/models", upstream_path: "/v1/models" }],
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  usageSchema: {
    seconds: SECONDS_FIELD,
    resolution: { enum: ALL_RESOLUTIONS, description: RESOLUTION_DESCRIPTION },
    mode: SCHEMA_KIVO_UPSCALE.mode,
    fps: SCHEMA_KIVO_UPSCALE.fps,
    engine: SCHEMA_SEC_RES_KIVO_EDIT.engine,
    input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
  },
  usageExamples: [
    { label: "wan-3.0 720p 5秒", facts: { seconds: 5, resolution: "720p", mode: "standard", fps: "std", engine: "seedance-2.5-flash", input_video_seconds: 0 } },
    { label: "pixverse-v7-受限 2k 5秒 · 含参考视频", facts: { seconds: 5, resolution: "2k", mode: "standard", fps: "std", engine: "seedance-2.5-flash", input_video_seconds: 5 } },
    { label: "video-upscale 1080p · 电影模式 · 10秒", facts: { seconds: 10, resolution: "1080p", mode: "cinema", fps: "std", engine: "seedance-2.5-flash", input_video_seconds: 0 } },
  ],
  usageProfiles: [
    {
      models: ["wan-3.0", "wan-3.0-prime", "happywan", "happywan-prime"],
      schema: SCHEMA_SEC_RES_REF,
      examples: [
        { label: "720p 5秒", facts: { seconds: 5, resolution: "720p", input_video_seconds: 0 } },
        { label: "1080p 5秒 · 含参考视频", facts: { seconds: 5, resolution: "1080p", input_video_seconds: 5 } },
      ],
    },
    {
      models: ["wan-3.0-视参免费", "happywan-视参免费"],
      schema: SCHEMA_SEC_RES_WAN,
      examples: [
        { label: "480p 5秒", facts: { seconds: 5, resolution: "480p" } },
        { label: "720p 5秒", facts: { seconds: 5, resolution: "720p" } },
        { label: "1080p 5秒", facts: { seconds: 5, resolution: "1080p" } },
      ],
    },
    {
      models: ["pixverse-v7-受限"],
      schema: SCHEMA_SEC_RES_REF_PIXVERSE,
      examples: [
        { label: "720p 5秒", facts: { seconds: 5, resolution: "720p", input_video_seconds: 0 } },
        { label: "2k 5秒 · 含参考视频", facts: { seconds: 5, resolution: "2k", input_video_seconds: 5 } },
      ],
    },
    {
      models: ["kling-4.5-样片-受限"],
      schema: SCHEMA_SEC_RES_KLING_DRAFT,
      examples: [{ label: "480p 5秒", facts: { seconds: 5, resolution: "480p" } }],
    },
    {
      models: ["erase-subtitles"],
      schema: SCHEMA_KIVO_ERASE,
      examples: [
        { label: "6秒", facts: { seconds: 6 } },
        { label: "30秒", facts: { seconds: 30 } },
      ],
    },
    {
      models: ["video-upscale"],
      schema: SCHEMA_KIVO_UPSCALE,
      examples: [
        { label: "1080p · 标准模式 · 10秒", facts: { seconds: 10, resolution: "1080p", mode: "standard", fps: "std" } },
        { label: "1080p · 电影模式 · 10秒", facts: { seconds: 10, resolution: "1080p", mode: "cinema", fps: "std" } },
        { label: "1080p · 60fps · 10秒", facts: { seconds: 10, resolution: "1080p", mode: "standard", fps: "60fps" } },
        { label: "4k · 标准模式 · 10秒", facts: { seconds: 10, resolution: "4k", mode: "standard", fps: "std" } },
      ],
    },
    {
      models: ["video-edit"],
      schema: SCHEMA_SEC_RES_KIVO_EDIT,
      examples: [
        { label: "happywan · 480p 5秒", facts: { seconds: 5, resolution: "480p", engine: "happywan" } },
        { label: "flash · 480p 5秒", facts: { seconds: 5, resolution: "480p", engine: "seedance-2.5-flash" } },
        { label: "seedance-2.5 · 720p 5秒", facts: { seconds: 5, resolution: "720p", engine: "seedance-2.5" } },
      ],
    },
    {
      models: ["video-extend"],
      schema: SCHEMA_SEC_RES_KIVO_EXTEND,
      examples: [
        { label: "flash · 480p · 输入5秒 + 生成5秒", facts: { seconds: 5, resolution: "480p", engine: "seedance-2.5-flash", input_video_seconds: 5 } },
        { label: "seedance-2.5 · 720p · 输入5秒 + 生成5秒", facts: { seconds: 5, resolution: "720p", engine: "seedance-2.5", input_video_seconds: 5 } },
      ],
    },
  ],
  routes: [
    { method: "POST", path: "/v1/videos/erase-subtitles", type: "submit", models: ["erase-subtitles"], decode: "decodeKivoSubmit", render: "renderKivoSubmit" },
    { method: "POST", path: "/v1/videos/upscale", type: "submit", models: ["video-upscale"], decode: "decodeKivoSubmit", render: "renderKivoSubmit" },
    { method: "POST", path: "/v1/videos/edit", type: "submit", models: ["video-edit"], decode: "decodeKivoSubmit", render: "renderKivoSubmit" },
    { method: "POST", path: "/v1/videos/extend", type: "submit", models: ["video-extend"], decode: "decodeKivoSubmit", render: "renderKivoSubmit" },
  ],
  protocols: [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"],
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

function parseIntegerDuration(raw, profile, modelName) {
  if (raw === undefined || raw === null || raw === "") {
    return Math.max(profile.minDuration, Math.min(profile.maxDuration, 5));
  }
  const num = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof num !== "number" || !Number.isFinite(num) || !Number.isInteger(num)) {
    throw new Error("duration must be an integer");
  }
  if (num === -1) {
    if (!profile.smartDuration) {
      throw new Error("smart duration (-1) is not supported by " + modelName);
    }
    return -1;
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

function extractSingleVideoUrl(req) {
  const direct = trimmed(req.video_url || req.video);
  if (direct) return direct;
  const fromList = toStringList([req.reference_videos, req.videos, req.video_urls, req.input_reference]);
  if (fromList.length > 0) return fromList[0];
  return "";
}

function parseKivoReferenceVideos(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item === "string" && trimmed(item)) {
      out.push({ video_url: trimmed(item) });
    } else if (plainObject(item)) {
      const entry = {};
      if (trimmed(item.video_url || item.url)) entry.video_url = trimmed(item.video_url || item.url);
      if (trimmed(item.source_task_id)) entry.source_task_id = trimmed(item.source_task_id);
      if (entry.video_url || entry.source_task_id) out.push(entry);
    }
  }
  return out;
}

function parseOptionalDurationHint(req, maxSec) {
  const durHintRaw = req.input_video_seconds !== undefined ? req.input_video_seconds : req.duration !== undefined ? req.duration : req.seconds;
  if (durHintRaw === undefined || durHintRaw === null || durHintRaw === "") return 0;
  const hint = Number(durHintRaw);
  if (Number.isFinite(hint) && hint > 0) {
    return Math.min(maxSec, Math.max(1, Math.ceil(hint)));
  }
  return 0;
}

function normalizeKivoRequest(req, modelName, profile) {
  const canonical = canonicalModelName(modelName);
  const videoUrl = extractSingleVideoUrl(req);
  const sourceTaskId = trimmed(req.source_task_id);

  if (canonical === "erase-subtitles") {
    if (!videoUrl) throw new Error("video_url is required for " + modelName);
    const out = { model: modelName, video_url: videoUrl };
    if (req.regions !== undefined && req.regions !== null) {
      if (!Array.isArray(req.regions) || req.regions.length > 20) {
        throw new Error("regions must be an array of at most 20 rectangles");
      }
      out.regions = req.regions;
    }
    const hint = parseOptionalDurationHint(req, 3600);
    if (hint > 0) out.input_video_seconds = hint;
    return { action: "video_tool", requestBody: out };
  }

  if (videoUrl && sourceTaskId) {
    throw new Error("video_url and source_task_id are mutually exclusive for " + modelName);
  }
  if (!videoUrl && !sourceTaskId) {
    throw new Error("video_url or source_task_id is required for " + modelName);
  }

  if (canonical === "video-upscale") {
    const resolution = parseResolution(req.resolution, profile, modelName);
    const out = { model: modelName, resolution: resolution };
    if (videoUrl) out.video_url = videoUrl;
    else out.source_task_id = sourceTaskId;
    let mode = trimmed(req.mode).toLowerCase();
    if (mode) {
      if (["fast", "standard", "cinema", "paz"].indexOf(mode) === -1) {
        throw new Error("mode must be fast, standard, cinema, or paz");
      }
      out.mode = mode;
    }
    let fps = 0;
    if (req.fps !== undefined && req.fps !== null && req.fps !== "") {
      fps = Number(req.fps);
      if ([0, 30, 60].indexOf(fps) === -1) {
        throw new Error("fps must be 0, 30, or 60");
      }
      out.fps = fps;
    }
    if (mode === "paz") {
      if ((resolution !== "2k" && resolution !== "4k") || fps !== 0) {
        throw new Error("paz mode requires resolution 2k or 4k and fps 0");
      }
    }
    if (mode === "standard" && resolution === "4k" && fps !== 0) {
      throw new Error("standard 4k upscale only supports fps 0");
    }
    const hint = parseOptionalDurationHint(req, 3600);
    if (hint > 0) out.input_video_seconds = hint;
    return { action: "video_tool", requestBody: out };
  }

  if (canonical === "video-edit") {
    const prompt = trimmed(req.prompt);
    if (!prompt) throw new Error("prompt is required for " + modelName);
    if (prompt.length > 16000) throw new Error("prompt exceeds 16000 characters");
    const resolution = parseResolution(req.resolution, profile, modelName);
    const allowedEngines = {
      "seedance-2.5-flash": ["480p", "720p"],
      "seedance-2.5": ["480p", "720p", "1080p", "4k"],
      happywan: ["480p", "720p", "1080p"],
      "happywan-prime": ["480p", "720p", "1080p"],
    };
    let engine = trimmed(req.engine);
    if (!engine) {
      engine = resolution === "480p" || resolution === "720p" ? "seedance-2.5-flash" : "seedance-2.5";
    }
    if (!allowedEngines[engine]) {
      throw new Error("engine must be seedance-2.5-flash, seedance-2.5, happywan, or happywan-prime");
    }
    if (allowedEngines[engine].indexOf(resolution) === -1) {
      throw new Error("engine " + engine + " does not support resolution " + resolution);
    }
    const out = { model: modelName, prompt: prompt, resolution: resolution, engine: engine };
    if (videoUrl) out.video_url = videoUrl;
    else out.source_task_id = sourceTaskId;
    if (req.max_price_cents !== undefined && req.max_price_cents !== null && req.max_price_cents !== "") {
      const cap = Number(req.max_price_cents);
      if (!Number.isFinite(cap) || !Number.isInteger(cap) || cap <= 0) {
        throw new Error("max_price_cents must be a positive integer");
      }
      out.max_price_cents = cap;
    }
    const hint = parseOptionalDurationHint(req, 60);
    if (hint > 0) out.input_video_seconds = hint;
    return { action: "video_tool", requestBody: out };
  }

  // video-extend
  const prompt = trimmed(req.prompt);
  if (!prompt) throw new Error("prompt is required for " + modelName);
  if (prompt.length > 15000) throw new Error("prompt exceeds 15000 characters");
  const resolution = parseResolution(req.resolution, profile, modelName);
  const out = { model: modelName, prompt: prompt, resolution: resolution };
  if (videoUrl) out.video_url = videoUrl;
  else out.source_task_id = sourceTaskId;
  let engine = trimmed(req.engine);
  if (!engine) {
    engine = resolution === "480p" || resolution === "720p" ? "seedance-2.5-flash" : "seedance-2.5";
  }
  if (engine !== "seedance-2.5-flash" && engine !== "seedance-2.5") {
    throw new Error("engine for " + modelName + " must be seedance-2.5-flash or seedance-2.5");
  }
  if (engine === "seedance-2.5-flash" && resolution !== "480p" && resolution !== "720p") {
    throw new Error("engine seedance-2.5-flash only supports 480p or 720p");
  }
  out.engine = engine;
  const rawNewSec = req.seconds !== undefined ? req.seconds : req.duration;
  if (rawNewSec !== undefined && rawNewSec !== null && rawNewSec !== "") {
    const newSec = Number(rawNewSec);
    if (!Number.isFinite(newSec) || !Number.isInteger(newSec) || newSec < 4 || newSec > 30) {
      throw new Error("seconds for " + modelName + " must be an integer between 4 and 30");
    }
    out.seconds = newSec;
  } else {
    out.seconds = 10;
  }
  if (req.seed !== undefined && req.seed !== null && trimmed(req.seed) !== "") {
    const seedStr = trimmed(req.seed);
    if (!/^-?\d+$/.test(seedStr)) throw new Error("seed for " + modelName + " must be a decimal integer string");
    out.seed = seedStr;
  }
  const ratio = trimmed(req.ratio !== undefined ? req.ratio : req.aspect_ratio);
  if (ratio) out.ratio = ratio;
  if (typeof req.cloud_fetch === "boolean") out.cloud_fetch = req.cloud_fetch;
  const refImgs = toStringList([req.reference_images, req.images, req.image_urls]);
  const refVids = parseKivoReferenceVideos(req.reference_videos);
  const refAuds = toStringList([req.reference_audios, req.audios, req.audio_urls]);
  // The source clip occupies one of the engine's video slots.
  const flash = engine === "seedance-2.5-flash";
  if (refImgs.length > (flash ? 10 : 30)) throw new Error("reference_images exceeds the limit for " + engine);
  if (refVids.length + 1 > (flash ? 5 : 10)) throw new Error("reference_videos including the source exceeds the limit for " + engine);
  if (refAuds.length > (flash ? 5 : 10)) throw new Error("reference_audios exceeds the limit for " + engine);
  if (refImgs.length > 0) out.reference_images = refImgs;
  if (refVids.length > 0) out.reference_videos = refVids;
  if (refAuds.length > 0) out.reference_audios = refAuds;
  const inHintRaw = req.input_video_seconds !== undefined ? req.input_video_seconds : req.source_duration;
  if (inHintRaw !== undefined && inHintRaw !== null && inHintRaw !== "") {
    const inHint = Number(inHintRaw);
    if (Number.isFinite(inHint) && inHint > 0) out.input_video_seconds = Math.min(60, Math.max(1, Math.ceil(inHint)));
  }
  return { action: "video_tool", requestBody: out };
}

function normalizeClientRequest(req, modelName, upstreamModel) {
  const profile = modelProfile(modelName, upstreamModel);
  if (profile.isKivoTool) {
    return normalizeKivoRequest(req, modelName, profile);
  }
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
  const rawDuration = req.duration !== undefined ? req.duration : req.seconds !== undefined ? req.seconds : req.duration_seconds;
  const duration = parseIntegerDuration(rawDuration, profile, modelName);
  const resolution = parseResolution(req.resolution, profile, modelName);
  const aspectRatio = trimmed(req.aspect_ratio !== undefined ? req.aspect_ratio : req.ratio);
  const firstFrameUrl = trimmed(req.first_frame_url);
  const lastFrameUrl = trimmed(req.last_frame_url);
  const refImages = toStringList([req.reference_images, req.images, req.image_urls, req.image_url, req.image, req.input_reference]);
  const refVideos = toStringList([req.reference_videos, req.videos, req.video_urls, req.video_url, req.video]);
  const refAudios = toStringList([req.reference_audios, req.audios, req.audio_urls, req.audio_url]);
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
  const totalImages = refImages.length + (firstFrameUrl ? 1 : 0) + (lastFrameUrl ? 1 : 0);
  if (profile.maxTotalImages !== undefined && totalImages > profile.maxTotalImages) {
    throw new Error("total images exceeds limit (" + profile.maxTotalImages + ") for " + modelName);
  }
  if (refImages.length > profile.maxRefImages) {
    throw new Error("reference_images exceeds limit (" + profile.maxRefImages + ") for " + modelName);
  }

  const totalReferences = refImages.length + refVideos.length + refAudios.length;
  const route = profile.route;
  // The free-reference HappyWan line has a different media contract. Check
  // the selected upstream ID rather than inferring it from a public suffix.
  if (route && route.id === upstreamModel) {
    if (aspectRatio && route.ratios.indexOf(aspectRatio) === -1) {
      throw new Error("aspect_ratio for " + modelName + " must be one of " + route.ratios.join(", "));
    }
    if (lastFrameUrl && !firstFrameUrl) throw new Error("last_frame_url requires first_frame_url");
    if (firstFrameUrl && totalReferences) throw new Error("first_frame_url cannot be combined with reference media on " + modelName);
    if (route.maxTotalMedia && totalReferences > route.maxTotalMedia) {
      throw new Error("reference media exceeds the combined limit of " + route.maxTotalMedia + " for " + modelName);
    }
    if (route.audioNeedsVisual && refAudios.length && !refImages.length && !refVideos.length) {
      throw new Error("reference_audios requires a reference image or video on " + modelName);
    }
    if (refVideoDurations.length) {
      if (refVideoDurations.length !== refVideos.length) throw new Error("reference_video_durations must match reference_videos");
      if (refVideoDurations.reduce((sum, value) => sum + value, 0) > profile.maxRefVideoTotalSec) {
        throw new Error("reference_videos total duration exceeds " + profile.maxRefVideoTotalSec + " seconds for " + modelName);
      }
    }
  }
  const hasMedia = totalImages > 0 || refVideos.length > 0 || refAudios.length > 0;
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
  for (let i = 0; i < candidates.length; i++) {
    const candidate = trimmed(candidates[i]);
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

function computeInputVideoSeconds(req, profile) {
  const refVideos = Array.isArray(req.reference_videos) ? req.reference_videos : [];
  if (refVideos.length === 0) return 0;
  const durations = Array.isArray(req.reference_video_durations) ? req.reference_video_durations : [];
  if (durations.length > 0) {
    let sum = 0;
    for (let i = 0; i < durations.length; i++) {
      const n = Number(durations[i]);
      if (Number.isFinite(n) && n > 0) sum += n;
    }
    if (sum > 0) {
      return Math.min(profile.maxRefVideoTotalSec, Math.ceil(sum));
    }
  }
  return profile.maxRefVideoTotalSec;
}

export function buildSubmitRequest(ctx) {
  const rawReq = plainObject(ctx.requestBody) || {};
  const modelName = trimmed(ctx.model || rawReq.model);
  const targetModel = trimmed(ctx.upstreamModel || modelName);
  const profile = modelProfile(modelName, targetModel);
  const norm = normalizeClientRequest(rawReq, modelName, targetModel);
  const req = norm.requestBody;

  if (profile.isKivoTool) {
    const canonical = canonicalModelName(modelName);
    const upstreamToolModel =
      trimmed(ctx.upstreamModel) && trimmed(ctx.upstreamModel) !== modelName
        ? trimmed(ctx.upstreamModel)
        : profile.upstreamModel || targetModel;
    const kivoBody = Object.assign({}, req, { model: upstreamToolModel });
    if (canonical === "video-edit") {
      const reservedSec = req.input_video_seconds || 10;
      const engineRates = KIVO_EDIT_RETAIL_PER_SEC[req.engine] || KIVO_EDIT_RETAIL_PER_SEC["seedance-2.5"];
      const rate = engineRates[req.resolution] || 1.04;
      const autoCap = Math.max(100, Math.floor((reservedSec * rate * 100) / 1.06));
      kivoBody.max_price_cents = kivoBody.max_price_cents ? Math.min(kivoBody.max_price_cents, autoCap) : autoCap;
    }
    // Duration hints are carried through decoder and driver for reservation
    // only, and must never be serialized as vendor request parameters.
    delete kivoBody.input_video_seconds;
    return {
      url: ctx.baseUrl + profile.kivoPath,
      method: "POST",
      headers: {
        Authorization: "Bearer " + ctx.apiKey,
        "Content-Type": "application/json",
      },
      body: kivoBody,
      action: norm.action,
    };
  }

  const isHappywanShort = targetModel === "happywan" && req.duration >= 2 && req.duration <= 3;
  const submitPath = isHappywanShort ? "/v1/video/generations" : "/v1/videos";

  const body = {
    model: targetModel,
    seconds: req.duration,
    resolution: req.resolution,
  };
  if (req.prompt) body.prompt = req.prompt;
  if (req.aspect_ratio) body.aspect_ratio = req.aspect_ratio;
  if (typeof req.generate_audio === "boolean") body.generate_audio = req.generate_audio;
  if (req.first_frame_url) body.first_frame_url = req.first_frame_url;
  if (req.last_frame_url) body.last_frame_url = req.last_frame_url;
  if (req.reference_images && req.reference_images.length > 0) body.image_urls = req.reference_images;
  if (req.reference_videos && req.reference_videos.length > 0) body.video_urls = req.reference_videos;
  if (req.reference_audios && req.reference_audios.length > 0) body.audio_urls = req.reference_audios;
  if (hasOwn(req, "seed")) body.seed = req.seed;

  return {
    url: ctx.baseUrl + submitPath,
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
  const req = normalizeClientRequest(rawReq, modelName, targetModel).requestBody;
  if (profile.isKivoTool) {
    if (profile.usageKind === "erase_sec") {
      return { seconds: Math.max(60, req.input_video_seconds || 60) };
    }
    if (profile.usageKind === "upscale_sec_res_mode_fps") {
      const modeTier = req.mode === "cinema" || req.mode === "paz" ? req.mode : "standard";
      const fpsTier = req.fps === 60 ? "60fps" : "std";
      return {
        seconds: Math.max(30, req.input_video_seconds || 30),
        resolution: req.resolution,
        mode: modeTier,
        fps: fpsTier,
      };
    }
    if (profile.usageKind === "edit_sec_res") {
      return { seconds: req.input_video_seconds || 10, resolution: req.resolution, engine: req.engine };
    }
    return {
      seconds: req.seconds || 10,
      resolution: req.resolution,
      engine: req.engine,
      input_video_seconds: req.input_video_seconds || 10,
    };
  }
  const reservedSeconds = req.duration === -1 ? profile.maxDuration : req.duration;
  const facts = {
    seconds: reservedSeconds,
    resolution: req.resolution,
  };
  if (profile.billsRefVideo) {
    facts.input_video_seconds = computeInputVideoSeconds(req, profile);
  }
  return facts;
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
  if (profile.isKivoTool) {
    const status = trimmed(taskResult && taskResult.status) || mapStatus(root.status !== undefined ? root.status : data.status);
    if (status !== "SUCCESS") return null;
    const state = plainObject(taskResult && taskResult.plugin_state) || plainObject(task && task.state) || {};
    const measured = Number(state.measured_seconds);
    if (!Number.isFinite(measured) || measured <= 0) return null;
    if (profile.usageKind === "erase_sec") {
      return { seconds: Math.max(6, Math.min(3600, Math.ceil(measured))) };
    }
    if (profile.usageKind === "upscale_sec_res_mode_fps") {
      return { seconds: Math.max(5, Math.min(3600, Math.ceil(measured))) };
    }
    if (profile.usageKind === "edit_sec_res") {
      return { seconds: Math.max(5, Math.min(60, Math.ceil(measured))) };
    }
    if (profile.usageKind === "extend_sec_res") {
      return { seconds: Math.max(4, Math.min(30, Math.ceil(measured))) };
    }
    return null;
  }
  const facts = {};
  const secCandidates = [root.seconds, root.duration, data.seconds, data.duration, usage.video_seconds, usage.seconds, usage.duration, metadata.seconds, metadata.duration];
  for (let i = 0; i < secCandidates.length; i++) {
    const val = Number(secCandidates[i]);
    if (Number.isFinite(val) && val > 0 && val <= profile.maxDuration) {
      facts.seconds = val;
      break;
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
  if (profile.billsRefVideo) {
    const refSecCandidates = [usage.input_video_seconds, usage.input_seconds, usage.ref_video_seconds, metadata.input_video_seconds, root.input_video_seconds];
    for (let i = 0; i < refSecCandidates.length; i++) {
      const raw = refSecCandidates[i];
      if (raw === undefined || raw === null || raw === "") continue;
      const val = Number(raw);
      if (Number.isFinite(val) && val >= 0 && val <= profile.maxRefVideoTotalSec) {
        facts.input_video_seconds = val;
        break;
      }
    }
  }
  return Object.keys(facts).length > 0 ? facts : null;
}

export function buildQueryRequest(ctx) {
  return {
    url: ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

const PROBE_READ_BYTES = 64 * 1024;
const PROBE_MAX_BYTES = 1024 * 1024;
const PROBE_MAX_READS = 3;
const KIVO_CDN_HOST = "img3.skylee9.cloudns.ch";

function extractHost(rawUrl) {
  const match = trimmed(rawUrl).match(/^https?:\/\/([^/:?#]+)(?::\d+)?(?:[/?#]|$)/i);
  return match ? match[1].toLowerCase() : "";
}

function headerValue(headers, name) {
  if (!headers) return "";
  const lower = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) {
      return trimmed(headers[keys[i]]);
    }
  }
  return "";
}

function be32(bytes, offset) {
  return bytes[offset] * 16777216 + bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
}

function boxHeader(bytes, offset, end) {
  if (offset + 8 > end) return null;
  let size = be32(bytes, offset);
  let header = 8;
  if (size === 1) {
    if (offset + 16 > end) return null;
    size = be32(bytes, offset + 8) * 4294967296 + be32(bytes, offset + 12);
    header = 16;
  }
  const open = size === 0;
  if (open) size = end - offset;
  if (size < header) return null;
  return {
    type: String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]),
    size: size,
    header: header,
    open: open,
  };
}

function parseMvhdDuration(bytes, start, end) {
  let offset = start;
  while (offset + 8 <= end) {
    const box = boxHeader(bytes, offset, end);
    if (!box) return 0;
    const boxEnd = Math.min(offset + box.size, end);
    if (box.type === "mvhd") {
      const fields = offset + box.header;
      if (fields >= boxEnd) return 0;
      const version = bytes[fields];
      if (version === 0) {
        if (fields + 20 > boxEnd) return 0;
        const timescale = be32(bytes, fields + 12);
        const duration = be32(bytes, fields + 16);
        if (timescale > 0 && duration > 0) {
          const sec = duration / timescale;
          return Number.isFinite(sec) && sec > 0 ? sec : 0;
        }
        return 0;
      }
      if (version === 1) {
        if (fields + 32 > boxEnd) return 0;
        const timescale = be32(bytes, fields + 20);
        const duration = be32(bytes, fields + 24) * 4294967296 + be32(bytes, fields + 28);
        if (timescale > 0 && duration > 0) {
          const sec = duration / timescale;
          return Number.isFinite(sec) && sec > 0 ? sec : 0;
        }
        return 0;
      }
      return 0;
    }
    if (offset + box.size > end) return 0;
    offset += box.size;
  }
  return 0;
}

function readRangeBytes(url, start, length, extraHeaders) {
  const reqHeaders = Object.assign({ Range: "bytes=" + start + "-" + (start + length - 1) }, extraHeaders || {});
  const response = utils.fetch({ url: url, headers: reqHeaders, responseType: "bytes" });
  if (response.status !== 206 && response.status !== 200) throw new Error("HTTP " + response.status);
  const bytes = new Uint8Array(response.body);
  let first = 0;
  let totalBytes = 0;
  if (response.status === 206) {
    const contentRange = headerValue(response.headers, "Content-Range");
    const match = /^bytes (\d+)-\d+\/(\d+|\*)/i.exec(contentRange);
    first = match ? Number(match[1]) : start;
    totalBytes = match && match[2] !== "*" ? Number(match[2]) : 0;
  } else {
    const contentLen = Number(headerValue(response.headers, "Content-Length"));
    totalBytes = Number.isFinite(contentLen) && contentLen > 0 ? contentLen : bytes.length;
  }
  return { start: first, bytes: bytes, totalBytes: Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0 };
}

function probeMp4FromUrl(url, extraHeaders) {
  let reads = 0;
  let totalBytes = 0;
  let chunk = { start: 0, bytes: new Uint8Array(0), totalBytes: 0 };
  const read = function (start, length) {
    if (reads >= PROBE_MAX_READS) throw new Error("too many reads");
    reads++;
    chunk = readRangeBytes(url, start, length, extraHeaders);
    if (chunk.totalBytes > 0) totalBytes = chunk.totalBytes;
  };
  let offset = 0;
  for (let i = 0; i < 32; i++) {
    if (offset < chunk.start || offset + 16 > chunk.start + chunk.bytes.length) {
      read(offset, PROBE_READ_BYTES);
    }
    let local = offset - chunk.start;
    let box = local >= 0 ? boxHeader(chunk.bytes, local, chunk.bytes.length) : null;
    if (!box) return null;
    if (box.type !== "moov") {
      offset += box.size;
      if (totalBytes > 0 && offset >= totalBytes) return null;
      continue;
    }
    const availableEnd = Math.min(local + box.size, chunk.bytes.length);
    const firstDur = parseMvhdDuration(chunk.bytes, local + box.header, availableEnd);
    if (firstDur > 0) {
      return { durationSec: Math.round(firstDur * 1000) / 1000, totalBytes: totalBytes };
    }
    if (!box.open && local + box.size <= chunk.bytes.length) {
      return null;
    }
    read(offset, box.open ? PROBE_MAX_BYTES : Math.min(box.size, PROBE_MAX_BYTES));
    local = offset - chunk.start;
    box = local >= 0 ? boxHeader(chunk.bytes, local, chunk.bytes.length) : null;
    if (!box) return null;
    const dur = parseMvhdDuration(chunk.bytes, local + box.header, Math.min(local + box.size, chunk.bytes.length));
    if (dur > 0) {
      return { durationSec: Math.round(dur * 1000) / 1000, totalBytes: totalBytes };
    }
    return null;
  }
  return null;
}

function probeKivoOutputMp4(ctx, resultUrl) {
  try {
    if (typeof utils === "undefined" || !utils || typeof utils.fetch !== "function") return null;
    const baseOrigin = urlOrigin(ctx && ctx.baseUrl);
    if (resultUrl) {
      const host = extractHost(resultUrl);
      if (host === KIVO_CDN_HOST || (baseOrigin && urlOrigin(resultUrl) === baseOrigin)) {
        try {
          const direct = probeMp4FromUrl(resultUrl, null);
          if (direct && direct.durationSec > 0) return direct;
        } catch (e) {}
      }
    }
    if (ctx && ctx.baseUrl && ctx.taskId && ctx.apiKey) {
      const contentUrl = ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.taskId) + "/content";
      const authHeaders = { Authorization: "Bearer " + ctx.apiKey };
      try {
        const headResp = utils.fetch({ url: contentUrl, method: "HEAD", headers: authHeaders, responseType: "bytes" });
        const acceptRanges = headerValue(headResp.headers, "Accept-Ranges").toLowerCase();
        const contentLen = Number(headerValue(headResp.headers, "Content-Length"));
        const safeFull = Number.isFinite(contentLen) && contentLen > 0 && contentLen <= 3500000;
        if (headResp.status >= 200 && headResp.status < 300 && (acceptRanges.indexOf("bytes") !== -1 || safeFull)) {
          const proxied = probeMp4FromUrl(contentUrl, authHeaders);
          if (proxied && proxied.durationSec > 0) return proxied;
        }
      } catch (e) {}
    }
    return null;
  } catch (e) {
    return null;
  }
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
  if (result.status === "SUCCESS") {
    let profile = null;
    try {
      const modelName = trimmed((ctx && ctx.model) || root.model);
      const upstreamModel = trimmed((ctx && ctx.upstreamModel) || modelName);
      profile = modelProfile(modelName, upstreamModel);
    } catch (e) {
      profile = null;
    }
    if (profile && profile.isKivoTool) {
      const probed = probeKivoOutputMp4(ctx, resultUrl);
      if (probed && probed.durationSec > 0) {
        result.state = Object.assign({}, plainObject(ctx && ctx.state) || {}, {
          measured_seconds: probed.durationSec,
          measured_bytes: probed.totalBytes || 0,
        });
      }
    }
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

export const native = {
  decodeKivoSubmit: function (ctx) {
    if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
    const rawReq = plainObject(ctx.body.value);
    if (!rawReq) throw new Error("request body must be an object");
    const model = trimmed(rawReq.model || ctx.model);
    if (!model) throw new Error("model is required");
    const norm = normalizeClientRequest(rawReq, model, trimmed(ctx.upstreamModel || model));
    return {
      kind: "submit",
      model: model,
      action: norm.action,
      requestBody: norm.requestBody,
    };
  },
  renderKivoSubmit: function (ctx, task) {
    const statuses = {
      NOT_START: "queued",
      SUBMITTED: "queued",
      QUEUED: "queued",
      IN_PROGRESS: "in_progress",
      SUCCESS: "completed",
      FAILURE: "failed",
    };
    return {
      id: task.task_id,
      task_id: task.task_id,
      object: "video",
      model: (task.properties || {}).origin_model_name || "",
      status: statuses[task.status] || "queued",
      progress: Number(String(task.progress || "0").replace("%", "")) || 0,
      created_at: Number(task.created_at || 0),
    };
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
        metadata: { vendor: "relay-808" },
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
