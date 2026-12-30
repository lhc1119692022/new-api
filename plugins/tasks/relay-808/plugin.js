const RESOLUTIONS_WAN = ["480p", "720p", "1080p"];
const RESOLUTIONS_PIXVERSE = ["480p", "720p", "1080p", "2k"];
const RESOLUTIONS_KLING = ["1080p"];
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
// The upstream quotes decimal GB, not GiB. Keep the fractional quantity:
// rounding individual files or applying a minimum GB changes the invoice.
const UPLOAD_GB_FIELD = {
  type: "number",
  unit: "count",
  unitLabel: { en: "GB", zh: "GB" },
  description: { en: "Input transfer unit price", zh: "素材上传传输单价" },
};
const SCHEMA_KIVO_ERASE = {
  upload_gb: UPLOAD_GB_FIELD,
  seconds: VIDEO_PROCESS_SECONDS_FIELD,
};
const SCHEMA_KIVO_UPSCALE = {
  upload_gb: UPLOAD_GB_FIELD,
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
  upload_gb: UPLOAD_GB_FIELD,
  seconds: SECONDS_FIELD,
  resolution: { enum: RESOLUTIONS_KIVO_EDIT, description: RESOLUTION_DESCRIPTION },
  engine: {
    enum: KIVO_EDIT_ENGINES,
    description: { en: "Video editing engine", zh: "视频编辑引擎" },
    enumLabels: ENGINE_LABELS,
  },
};
const SCHEMA_SEC_RES_KIVO_EXTEND = {
  upload_gb: UPLOAD_GB_FIELD,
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

const FLASH_26 = "seedance-2-6-flash-特惠";
const FLAT_26 = "seedance-2-6-720p-按条-特惠";
const LIGHT_26 = "seedance-2-6-轻享";
const PLUS_26 = "seedance-2-6-畅享";
const SEEDANCE_26_OUTPUT = {
  outputOnly: true, resolutions: ["720p", "1080p", "4k"], defaultResolution: "720p",
  minDuration: 4, maxDuration: 30, maxRefImages: 30, maxRefAudios: 10,
};
const SEEDANCE_OFFERS = [FLASH_26, FLAT_26, LIGHT_26, PLUS_26];
const KLING_MULTI = "kling-4.5-多图";
const KLING_MULTI_DRAFT = "kling-4.5-样片-多图";
const KLING_M2V = { klingM2V: true, minDuration: 4, maxDuration: 45, maxRefImages: 9 };
const KLING_PROMO_RESOLUTIONS = ["480p", "1080p"];
const KLING_PROMO = {
  resolutions: KLING_PROMO_RESOLUTIONS,
  defaultResolution: "1080p",
  minDuration: 10,
  maxDuration: 45,
  smartDuration: false,
  maxRefImages: 2,
  maxRefVideos: 0,
  maxRefAudios: 0,
  maxRefVideoTotalSec: 0,
  billsRefVideo: false,
  // These lines accept image_urls, not explicit first/last frame controls.
  supportsFirstFrame: false,
  supportsLastFrame: false,
};
const MODEL_PROFILES = {
  [KLING_MULTI]: {
    ...KLING_M2V, route: { id: "kling-4.5", ratios: WIDE_RATIOS },
    resolutions: RESOLUTIONS_KLING, defaultResolution: "1080p",
  },
  [KLING_MULTI_DRAFT]: {
    ...KLING_M2V, route: { id: "kling-4.5-draft", ratios: WIDE_RATIOS },
    resolutions: RESOLUTIONS_KLING_DRAFT, defaultResolution: "480p",
  },
  "kling-4.5-轻享": { ...KLING_PROMO, route: { id: "kling-4.5-轻享", ratios: WIDE_RATIOS } },
  "kling-4.5-优选": { ...KLING_PROMO, route: { id: "kling-4.5-优选", ratios: WIDE_RATIOS } },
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
  [LIGHT_26]: {
    ...SEEDANCE_26_OUTPUT, route: { id: "seedance-2.6-轻享", ratios: WIDE_RATIOS }, maxRefVideos: 0,
  },
  [PLUS_26]: {
    ...SEEDANCE_26_OUTPUT, route: { id: "seedance-2.6-畅享", ratios: WIDE_RATIOS }, maxRefVideos: 10,
  },
  [FLASH_26]: {
    route: { id: "kivo-seedance-2.6-flash", ratios: WIDE_RATIOS },
    resolutions: RESOLUTIONS_WAN, defaultResolution: "720p", minDuration: 4, maxDuration: 30,
    maxRefImages: 10, maxRefVideos: 5, maxRefAudios: 5, maxRefVideoTotalSec: 30,
    billsRefVideo: true, supportsFirstFrame: true, supportsLastFrame: true,
  },
  [FLAT_26]: {
    route: { id: "nono-seedance-2.6-特惠-720p-按次", ratios: ["16:9", "9:16", "1:1"] },
    resolutions: ["720p"], defaultResolution: "720p", minDuration: 4, maxDuration: 30,
    maxRefImages: 30, maxRefVideos: 0, maxRefAudios: 10, maxRefVideoTotalSec: 0,
    perCall: true,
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
  version: "1.11.1",
  channelConfig: { type: "object", properties: {
    seedanceTextOnly: { type: "boolean", title: { en: "Limit Seedance to text input", zh: "Seedance 仅开放文生视频" }, default: true },
  } },
  author: { name: "MagiRouter" },
  baseUrl: "https://va.808relay.com",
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
      models: [LIGHT_26, PLUS_26],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: SEEDANCE_26_OUTPUT.resolutions, description: RESOLUTION_DESCRIPTION },
      },
      examples: SEEDANCE_26_OUTPUT.resolutions.map(resolution => ({ label: resolution + " 5秒", facts: { seconds: 5, resolution } })),
    },
    {
      models: [FLAT_26],
      schema: {
        calls: { type: "number", unit: "count", unitLabel: { en: "video", zh: "条", "zh-TW": "條" }, description: { en: "Video generation unit price", zh: "视频生成单价" } },
        resolution: { enum: ["720p"], description: { en: "Output video resolution", zh: "输出视频分辨率" } },
      },
      examples: [{ label: "720p", facts: { calls: 1, resolution: "720p" } }],
    },
    {
      models: ["wan-3.0", "wan-3.0-prime", "happywan", "happywan-prime", FLASH_26],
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
      models: ["kling-4.5-轻享", "kling-4.5-优选"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: KLING_PROMO_RESOLUTIONS, description: RESOLUTION_DESCRIPTION },
      },
      examples: KLING_PROMO_RESOLUTIONS.map(resolution => ({ label: resolution + " 10秒", facts: { seconds: 10, resolution } })),
    },
    {
      models: [KLING_MULTI],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RESOLUTIONS_KLING, description: RESOLUTION_DESCRIPTION },
      },
      examples: [{ label: "1080p 5秒", facts: { seconds: 5, resolution: "1080p" } }],
    },
    {
      models: ["kling-4.5-样片-受限", KLING_MULTI_DRAFT],
      schema: SCHEMA_SEC_RES_KLING_DRAFT,
      examples: [{ label: "480p 5秒", facts: { seconds: 5, resolution: "480p" } }],
    },
    {
      models: ["erase-subtitles"],
      schema: SCHEMA_KIVO_ERASE,
      examples: [
        { label: "6秒", facts: { seconds: 6, upload_gb: 0.01 } },
        { label: "30秒", facts: { seconds: 30, upload_gb: 0.05 } },
      ],
    },
    {
      models: ["video-upscale"],
      schema: SCHEMA_KIVO_UPSCALE,
      examples: [
        { label: "1080p · 标准模式 · 10秒", facts: { seconds: 10, upload_gb: 0.02, resolution: "1080p", mode: "standard", fps: "std" } },
        { label: "1080p · 电影模式 · 10秒", facts: { seconds: 10, upload_gb: 0.02, resolution: "1080p", mode: "cinema", fps: "std" } },
        { label: "1080p · 60fps · 10秒", facts: { seconds: 10, upload_gb: 0.02, resolution: "1080p", mode: "standard", fps: "60fps" } },
        { label: "4k · 标准模式 · 10秒", facts: { seconds: 10, upload_gb: 0.02, resolution: "4k", mode: "standard", fps: "std" } },
      ],
    },
    {
      models: ["video-edit"],
      schema: SCHEMA_SEC_RES_KIVO_EDIT,
      examples: [
        { label: "happywan · 480p 5秒", facts: { seconds: 5, upload_gb: 0.01, resolution: "480p", engine: "happywan" } },
        { label: "flash · 480p 5秒", facts: { seconds: 5, upload_gb: 0.01, resolution: "480p", engine: "seedance-2.5-flash" } },
        { label: "seedance-2.5 · 720p 5秒", facts: { seconds: 5, upload_gb: 0.01, resolution: "720p", engine: "seedance-2.5" } },
      ],
    },
    {
      models: ["video-extend"],
      schema: SCHEMA_SEC_RES_KIVO_EXTEND,
      examples: [
        { label: "flash · 480p · 输入5秒 + 生成5秒", facts: { seconds: 5, upload_gb: 0.01, resolution: "480p", engine: "seedance-2.5-flash", input_video_seconds: 5 } },
        { label: "seedance-2.5 · 720p · 输入5秒 + 生成5秒", facts: { seconds: 5, upload_gb: 0.01, resolution: "720p", engine: "seedance-2.5", input_video_seconds: 5 } },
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
  const raw = req.input_video_seconds ?? req.duration ?? req.seconds;
  if (raw === undefined || raw === null || raw === "") return 0;
  const seconds = typeof raw === "string" ? Number(raw) : raw;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > maxSec) {
    throw new Error("input_video_seconds must be a positive duration up to " + maxSec + " seconds");
  }
  return Math.ceil(seconds);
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
  // The requested extension length is not the duration of the source clips.
  const inputSeconds = parseOptionalDurationHint({ input_video_seconds: req.input_video_seconds ?? req.source_duration }, 60);
  if (inputSeconds > 0) out.input_video_seconds = inputSeconds;
  return { action: "video_tool", requestBody: out };
}

function klingField(name, ...values) {
  const supplied = values.filter(value => value !== undefined);
  if (supplied.length > 1) throw new Error("Conflicting Kling fields for " + name);
  return supplied[0];
}

// @ImageN addresses a slot, not a unique URL. Never deduplicate or skip a
// malformed entry, even when the host decodes and then normalizes it again.
function klingReferenceImages(req, content, limit) {
  const source = klingField("reference_images", req.reference_images, req.images, req.image_urls,
    req.image_url, req.image, req.input_reference, content);
  const images = Array.isArray(source) ? source : [source];
  if (source == null || !images.length || images.length > limit) {
    throw new Error("Kling requires 1 to " + limit + " reference_images");
  }
  if (req.image_url !== undefined && typeof source !== "string") throw new Error("image_url must be a single HTTPS URL");
  if ((req.images !== undefined || req.image_urls !== undefined || content !== undefined) && !Array.isArray(source)) {
    throw new Error("Kling images, image_urls and metadata.content must be arrays");
  }
  return images.map(item => {
    const part = plainObject(item);
    if (content !== undefined && (!part || part.type !== "image_url" || part.role !== "reference_image" || !part.image_url)) {
      throw new Error("metadata.content requires image_url entries with role reference_image");
    }
    if (part && ((part.role !== undefined && part.role !== "reference_image") ||
        (part.type !== undefined && part.type !== "image_url" && part.type !== "input_image") ||
        Object.keys(part).some(key => ["type", "role", "url", "image_url", "detail"].indexOf(key) === -1))) {
      throw new Error("Kling only supports reference images");
    }
    let url = part ? klingField("image_url", part.url, part.image_url) : item;
    if (plainObject(url)) {
      if (Object.keys(url).some(key => key !== "url" && key !== "detail")) throw new Error("Kling only supports reference images");
      url = url.url;
    }
    if (typeof url !== "string" || !/^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(url.trim())) {
      throw new Error("Kling images require HTTPS URLs");
    }
    return url.trim();
  });
}

function normalizeKlingMultiImage(req, modelName, upstreamModel, profile) {
  if (MODEL_PROFILES[modelName] !== profile || (req.model !== undefined && req.model !== modelName) ||
      (upstreamModel && upstreamModel !== modelName && upstreamModel !== profile.route.id)) {
    throw new Error("Conflicting Kling model mapping");
  }
  const allowed = ["model", "prompt", "duration", "seconds", "duration_seconds", "resolution", "aspect_ratio", "ratio",
    "mode", "generate_audio", "generateAudio", "audio", "metadata", "reference_images", "images", "image_urls", "image_url", "image", "input_reference"];
  for (const key of Object.keys(req)) {
    if (allowed.indexOf(key) === -1) throw new Error(key + " is not supported by " + modelName);
  }
  const metadata = req.metadata === undefined ? {} : plainObject(req.metadata);
  if (!metadata) throw new Error("metadata must be an object");
  for (const key of Object.keys(metadata)) {
    if (["mode", "ratio", "resolution", "generate_audio", "content"].indexOf(key) === -1) {
      throw new Error("metadata." + key + " is not supported by " + modelName);
    }
  }
  const prompt = trimmed(req.prompt);
  if (typeof req.prompt !== "string" || !prompt) throw new Error("prompt is required");
  if (Array.from(prompt).length > 22000) throw new Error("prompt exceeds 22000 characters");
  const mode = klingField("mode", req.mode, metadata.mode);
  if (mode !== undefined && mode !== "m2v") throw new Error("Kling multi-image mode must be m2v");
  const duration = klingField("duration", req.duration, req.seconds, req.duration_seconds);
  const resolution = klingField("resolution", req.resolution, metadata.resolution);
  if (resolution !== undefined && typeof resolution !== "string") throw new Error("resolution must be a string");
  const ratio = klingField("aspect_ratio", req.aspect_ratio, req.ratio, metadata.ratio);
  if (ratio !== undefined && profile.route.ratios.indexOf(ratio) === -1) {
    throw new Error("aspect_ratio for " + modelName + " must be one of " + profile.route.ratios.join(", "));
  }
  const audio = klingField("generate_audio", req.generate_audio, req.generateAudio, req.audio, metadata.generate_audio);
  if (audio !== undefined && typeof audio !== "boolean") throw new Error("generate_audio must be a boolean");
  const out = {
    model: modelName, prompt,
    duration: parseIntegerDuration(duration, profile, modelName),
    resolution: parseResolution(resolution, profile, modelName),
    reference_images: klingReferenceImages(req, metadata.content, profile.maxRefImages),
  };
  if (ratio !== undefined) out.aspect_ratio = ratio;
  if (audio !== undefined) out.generate_audio = audio;
  return { action: "image_to_video", requestBody: out };
}

function normalizeClientRequest(req, modelName, upstreamModel) {
  const profile = modelProfile(modelName, upstreamModel);
  if (profile.klingM2V) return normalizeKlingMultiImage(req, modelName, upstreamModel, profile);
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
  // The mapped Wan endpoint lists reference audio URLs, not an output
  // switch. Omitting an explicit false would not guarantee a silent video.
  if (profile === MODEL_PROFILES["wan-3.0"]) {
    const audio = [req.generate_audio, req.generateAudio, req.audio].filter(value => value !== undefined);
    if (audio.length && upstreamModel === route.id) {
      throw new Error("generate_audio is not supported on this video route");
    }
    // Decode can run before model mapping. Never discard an invalid or
    // conflicting switch before the driver sees the selected endpoint.
    if (audio.length > 1 || (audio.length && typeof audio[0] !== "boolean") || req.enable_audio !== undefined ||
        (plainObject(req.metadata) && ["generate_audio", "generateAudio", "audio", "sound"].some(key => hasOwn(req.metadata, key)))) {
      throw new Error("Use a single boolean generate_audio at the top level");
    }
  }
  if (profile.resolutions === KLING_PROMO_RESOLUTIONS) {
    if (modelName !== route.id || (upstreamModel && upstreamModel !== route.id) || (req.model && req.model !== modelName)) {
      throw new Error("Conflicting Kling model mapping");
    }
    if (typeof req.prompt !== "string" || !prompt) throw new Error("prompt is required");
    if ([req.duration, req.seconds, req.duration_seconds].filter(v => v !== undefined).length > 1 ||
        (req.aspect_ratio !== undefined && req.ratio !== undefined)) throw new Error("Conflicting Kling fields");
    if (req.generate_audio != null || req.generateAudio != null || req.audio != null || req.seed != null ||
        req.watermark || req.return_last_frame || req.media_inputs || req.request || req.draft_id || req.draft_task_id) {
      throw new Error("Unsupported Kling parameter");
    }
    for (const url of refImages) {
      if (!/^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(url)) throw new Error("Kling images require HTTPS URLs");
    }
  }
  // The free-reference HappyWan line has a different media contract. Check
  // the selected upstream ID rather than inferring it from a public suffix.
  const seedance = profile === MODEL_PROFILES[FLASH_26] || profile === MODEL_PROFILES[FLAT_26] || profile.outputOnly;
  if (seedance) {
    if (upstreamModel && upstreamModel !== modelName && upstreamModel !== route.id) throw new Error("Conflicting Seedance model mapping");
    if (profile.outputOnly && (req.referenceImages || req.referenceVideos || req.referenceAudios || req.firstFrameUrl || req.lastFrameUrl || req.metadata)) {
      throw new Error("Use flat Seedance media fields instead of metadata or camelCase aliases");
    }
    if (typeof req.prompt !== "string" || !prompt) throw new Error("prompt is required");
    if (!profile.perCall && Array.from(prompt).length > 15000) throw new Error("prompt exceeds 15000 characters");
    if ([req.duration, req.seconds, req.duration_seconds].filter(v => v !== undefined).length > 1 ||
        (req.aspect_ratio !== undefined && req.ratio !== undefined) || (req.model && req.model !== modelName)) {
      throw new Error("Conflicting Seedance fields");
    }
    if (req.seed != null || req.size != null || req.audio != null || req.generateAudio != null ||
        (req.generate_audio !== undefined && typeof req.generate_audio !== "boolean") ||
        req.omni_reference_task_type || req.return_last_frame || req.watermark || req.media_inputs || req.content || req.request) {
      throw new Error("Unsupported Seedance parameter");
    }
    if (profile.outputOnly && (req.reference_video_durations !== undefined || req.referenceVideoDurations !== undefined || req.input_video_seconds !== undefined)) {
      throw new Error("Reference duration fields are not supported by " + modelName);
    }
    if ((profile.perCall || profile.outputOnly) && req.generate_audio !== undefined) {
      throw new Error("generate_audio is not supported by " + modelName);
    }
    for (const url of [firstFrameUrl, lastFrameUrl].concat(refImages, refVideos, refAudios)) {
      if (url && !/^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(url)) throw new Error("Seedance media requires HTTPS URLs");
    }
  }
  if (route && (seedance || profile.resolutions === KLING_PROMO_RESOLUTIONS || route.id === upstreamModel)) {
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

function responsesInput(req, klingM2V) {
  const texts = [];
  const images = [];
  const input = req.input;
  if (klingM2V && input !== undefined && typeof input !== "string" && !Array.isArray(input)) {
    throw new Error("Kling requires text or reference images in input");
  }
  if (typeof input === "string") texts.push(input);
  else if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      const item = input[i];
      if (typeof item === "string") {
        texts.push(item);
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        if (klingM2V) throw new Error("Kling requires text or reference images in input");
        continue;
      }
      const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
      for (let j = 0; j < content.length; j++) {
        const part = content[j];
        if (typeof part === "string") {
          texts.push(part);
          continue;
        }
        if (!part || typeof part !== "object" || Array.isArray(part)) {
          if (klingM2V) throw new Error("Kling requires text or reference images in input");
          continue;
        }
        if ((part.type === "input_text" || part.type === "text") && typeof part.text === "string") {
          texts.push(part.text);
          continue;
        }
        if (klingM2V) {
          if (part.type !== "input_image" && part.type !== "image_url") throw new Error("Kling requires text or reference images in input");
          images.push(part);
          continue;
        }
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
    if (!req.input_video_seconds) throw new Error("a verified source video duration is required before submission");
    const kivoBody = Object.assign({}, req, { model: upstreamToolModel });
    if (canonical === "video-edit") {
      const reservedSec = req.input_video_seconds;
      const engineRates = KIVO_EDIT_RETAIL_PER_SEC[req.engine] || KIVO_EDIT_RETAIL_PER_SEC["seedance-2.5"];
      const rate = engineRates[req.resolution] || 1.04;
      const autoCap = Math.max(100, Math.floor((reservedSec * rate * 100) / 1.06));
      kivoBody.max_price_cents = kivoBody.max_price_cents ? Math.min(kivoBody.max_price_cents, autoCap) : autoCap;
    }
    // Source duration is local pricing metadata, not a vendor parameter.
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

  const seedance = profile === MODEL_PROFILES[FLASH_26] || profile === MODEL_PROFILES[FLAT_26] || profile.outputOnly;
  if (seedance && norm.action !== "text_to_video") {
    if (!ctx.config || ctx.config.seedanceTextOnly !== false) throw new Error("Only text-to-video is enabled on this route");
    if (profile.billsRefVideo && req.reference_videos && !(rawReq.input_video_seconds > 0 && rawReq.input_video_seconds <= 30)) {
      throw new Error("Verified reference video durations are required");
    }
  }
  const isHappywanShort = targetModel === "happywan" && req.duration >= 2 && req.duration <= 3;
  const submitPath = isHappywanShort ? "/v1/video/generations" : "/v1/videos";

  const body = {
    model: seedance || profile.klingM2V ? profile.route.id : targetModel,
    seconds: req.duration,
    resolution: req.resolution,
  };
  // Without m2v the vendor interprets one or two images as keyframes.
  if (profile.klingM2V) body.mode = "m2v";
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
  if (SEEDANCE_OFFERS.indexOf(ctx.model) !== -1) {
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(taskId) || (body.task_id && body.task_id !== taskId) ||
        (body.model && body.model !== MODEL_PROFILES[ctx.model].route.id)) throw new Error("Invalid video task ID or model");
  }
  if (ctx.model === FLASH_26) {
    const req = normalizeClientRequest(ctx.requestBody, ctx.model, ctx.upstreamModel).requestBody;
    result.state = { requestedSeconds: req.duration, hasVideo: Boolean(req.reference_videos) };
  }
  // An accepted Flash job needs its normal query context for the final bill.
  if (mappedStatus === "SUCCESS" && (ctx.model === FLASH_26 || (ctx.model === FLAT_26 && !extractResultUrl(body)))) return result;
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
    if (!req.input_video_seconds) throw new Error("a verified source video duration is required for billing");
    // Only the host's measured body carries input_bytes. normalizeKivoRequest
    // never passes this internal field to the vendor.
    if (!Number.isSafeInteger(rawReq.input_bytes) || rawReq.input_bytes <= 0 || rawReq.input_bytes > 128e9) {
      throw new Error("a verified upload size is required for billing");
    }
    const uploadGB = rawReq.input_bytes / 1e9;
    if (profile.usageKind === "erase_sec") {
      return { seconds: req.input_video_seconds, upload_gb: uploadGB };
    }
    if (profile.usageKind === "upscale_sec_res_mode_fps") {
      const modeTier = req.mode === "cinema" || req.mode === "paz" ? req.mode : "standard";
      const fpsTier = req.fps === 60 ? "60fps" : "std";
      return {
        seconds: Math.max(5, req.input_video_seconds),
        upload_gb: uploadGB,
        resolution: req.resolution,
        mode: modeTier,
        fps: fpsTier,
      };
    }
    if (profile.usageKind === "edit_sec_res") {
      return { seconds: req.input_video_seconds, upload_gb: uploadGB, resolution: req.resolution, engine: req.engine };
    }
    return {
      seconds: req.seconds,
      upload_gb: uploadGB,
      resolution: req.resolution,
      engine: req.engine,
      input_video_seconds: req.input_video_seconds,
    };
  }
  if (profile.perCall) return { calls: 1, resolution: req.resolution };
  const reservedSeconds = req.duration === -1 ? profile.maxDuration : req.duration;
  const facts = {
    seconds: reservedSeconds,
    resolution: req.resolution,
  };
  if (profile === MODEL_PROFILES[FLASH_26]) {
    // Input metering belongs to the host, never to client-supplied duration hints.
    const seconds = rawReq.input_video_seconds;
    if (req.reference_videos && (!Number.isFinite(seconds) || seconds <= 0 || seconds > 30)) {
      throw new Error("Verified reference video durations are required");
    }
    facts.input_video_seconds = req.reference_videos ? seconds : 0;
  } else if (profile.billsRefVideo) {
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
  // The Kivo purchase is fixed at submission. Neither the returned clip nor
  // metadata from an older in-flight job may replace the input quantities.
  if (profile.isKivoTool || profile.perCall) return null;
  if (profile === MODEL_PROFILES[FLASH_26]) {
    const state = taskResult && taskResult.plugin_state;
    const seconds = state && state.billedSeconds;
    if (!taskResult || taskResult.status !== "SUCCESS" || !validFlashSeconds(task, seconds)) return null;
    return { seconds: seconds };
  }
  const facts = {};
  const secCandidates = [root.seconds, root.duration, data.seconds, data.duration, usage.video_seconds, usage.seconds, usage.duration, metadata.seconds, metadata.duration];
  for (let i = 0; i < secCandidates.length; i++) {
    const raw = secCandidates[i];
    if ((profile.klingM2V || profile.outputOnly) && typeof raw !== "number" && typeof raw !== "string") continue;
    const val = Number(raw);
    if ((profile.klingM2V || profile.outputOnly) && val < profile.minDuration) continue;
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

// A completed Flash response normally contains only a URL. Match the vendor's
// final ledger row by task ID, not by amount, prompt or concurrent submit time.
function validFlashSeconds(task, seconds) {
  const requested = task.state && task.state.requestedSeconds;
  return Number.isInteger(requested) && requested >= 4 && requested <= 30 &&
    Number.isFinite(seconds) && seconds >= requested && seconds < requested + 1;
}

function flashBillableSeconds(ctx) {
  if (ctx.baseUrl !== meta.baseUrl || !ctx.apiKey || !ctx.taskId || !ctx.state || ctx.state.hasVideo !== false) return null;
  try {
    const response = utils.fetch({
      url: ctx.baseUrl + "/api/log/token", headers: { Authorization: "Bearer " + ctx.apiKey }, timeoutMs: 3000,
    });
    if (response.status !== 200 || !response.body || response.body.success !== true || !Array.isArray(response.body.data)) return null;
    let found = null;
    for (const row of response.body.data) {
      if (!row || row.type !== 2 || row.model_name !== MODEL_PROFILES[FLASH_26].route.id || !(row.quota > 0)) continue;
      const detail = typeof row.other === "string" ? JSON.parse(row.other) : row.other;
      if (!detail || detail.task_id !== ctx.taskId) continue;
      if (found !== null || !validFlashSeconds(ctx, detail.seconds)) return null;
      found = detail.seconds;
    }
    return found;
  } catch (e) {
    // A missing ledger entry must not discard a delivered video or trigger a resubmit.
    return null;
  }
}

export function parseTaskResult(ctx, body) {
  const root = plainObject(body) || {};
  const data = plainObject(root.data) || {};
  const rawStatus = root.status !== undefined ? root.status : data.status;
  const mapped = mapStatus(rawStatus);
  const result = { status: mapped || "UNKNOWN" };
  if (SEEDANCE_OFFERS.indexOf(ctx.model) !== -1) {
    if (root.id !== ctx.taskId || (root.task_id && root.task_id !== ctx.taskId) || (root.model && root.model !== MODEL_PROFILES[ctx.model].route.id)) return { status: "UNKNOWN" };
    if (mapped === "SUCCESS" && !extractResultUrl(root)) return { status: "UNKNOWN" };
    if (mapped === "SUCCESS" && ctx.model === FLASH_26) {
      const seconds = flashBillableSeconds(ctx);
      if (seconds !== null) result.state = { billedSeconds: seconds };
    }
  }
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
      const klingM2V = model === KLING_MULTI || model === KLING_MULTI_DRAFT;
      const input = responsesInput(req, klingM2V);
      const merged = Object.assign({}, req, {
        model: model,
        prompt: input.prompt || trimmed(req.prompt),
      });
      if (klingM2V) {
        if (req.model !== undefined && req.model !== model) throw new Error("Conflicting Kling model mapping");
        delete merged.input;
        delete merged.stream;
        delete merged.background;
        merged.prompt = klingField("prompt", req.prompt, input.prompt || undefined);
        if (input.images.length) merged.reference_images = klingField("reference_images", req.reference_images, input.images);
      } else if (input.images.length > 0) {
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
      if ((model === LIGHT_26 || model === PLUS_26) && ctx.body.files && ctx.body.files.length) {
        throw new Error("Seedance references require HTTPS URLs, not file uploads");
      }
      if ((model === KLING_MULTI || model === KLING_MULTI_DRAFT) && ctx.body.files && ctx.body.files.length) {
        throw new Error("Kling images require HTTPS URLs, not file uploads");
      }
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
