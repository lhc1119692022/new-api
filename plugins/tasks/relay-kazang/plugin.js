const RES_720_1080_4K = ["720p", "1080p", "4k"];
const RES_720_1080 = ["720p", "1080p"];
const RES_480_720_1080_4K = ["480p", "720p", "1080p", "4k"];
const RES_480_720_1080 = ["480p", "720p", "1080p"];
const RES_480_720 = ["480p", "720p"];
const RES_480_ONLY = ["480p"];
const RES_720_ONLY = ["720p"];
const RES_1080_ONLY = ["1080p"];
const RES_768_ONLY = ["768p"];
const RES_MINIMAX_H3 = ["480p", "768p", "1080p", "2k", "4k"];
const RES_MINIMAX_LITE = ["480p", "768p"];
const RES_OMNI = ["360p", "720p", "1080p", "4k"];
const RES_RELAYVSR = ["720p", "1080p", "2k", "4k"];
const RES_H3_UPSCALE = ["480p", "720p", "1080p"];
const ALL_RESOLUTIONS = ["360p", "480p", "720p", "768p", "1080p", "2k", "4k"];
const WIDE_RATIOS = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];
const H3_RATIOS = ["21:9", "16:9", "4:3", "3:2", "1:1", "2:3", "3:4", "9:16"];
const GROK_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "5:2"];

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
const EXTRA_REF_IMAGES_FIELD = {
  type: "number",
  unit: "count",
  unitLabel: { en: "image", zh: "张", "zh-TW": "張" },
  description: { en: "Extra reference image unit price", zh: "超额参考图单价" },
};
const CALLS_FIELD = {
  type: "number",
  unit: "count",
  unitLabel: { en: "video", zh: "条", "zh-TW": "條" },
  description: { en: "Video generation unit price", zh: "视频生成单价" },
};
const HAS_REF_VIDEO_FIELD = {
  enum: ["none", "video"],
  enumLabels: {
    none: { en: "No reference video", zh: "无参考视频" },
    video: { en: "With reference video", zh: "有参考视频" },
  },
  description: { en: "Reference video input", zh: "参考视频输入" },
};
const DURATION_TIER_FIELD = {
  enum: ["short", "long"],
  enumLabels: {
    short: { en: "Up to 15s", zh: "15秒及以内" },
    long: { en: "20s or 30s", zh: "20秒或30秒" },
  },
  description: { en: "Duration tier", zh: "时长档位" },
};
const RESOLUTION_DESCRIPTION = { en: "Output video resolution", zh: "输出视频分辨率" };

const KLING_FIXED = "kling-4.5-样片-16s-按条";
const MODEL_PROFILES = {
  [KLING_FIXED]: {
    id: "kling-v4.5-preview",
    resolutions: RES_480_ONLY,
    defaultResolution: "480p",
    minDuration: 16,
    maxDuration: 16,
    allowedAspectRatios: ["16:9", "9:16", "1:1"],
    maxRefImages: 0,
    maxTotalImages: 1,
    maxRefVideos: 0,
    maxRefAudios: 0,
    firstFrameOnly: true,
    supportsFirstFrame: true,
    supportsLastFrame: false,
    usageKind: "calls_res",
  },
  "seedance-2-6": {
    resolutions: RES_720_1080_4K,
    allowedAspectRatios: WIDE_RATIOS,
    maxTotalMedia: 50,
    maxPromptLength: 15000,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_has_ref",
    billInputResolutions: RES_720_ONLY,
    allowOmniTaskType: true,
    allowReturnLastFrame: true,
  },
  "seedance-2-6-flash": {
    resolutions: RES_480_720_1080,
    allowedAspectRatios: WIDE_RATIOS,
    maxTotalMedia: 20,
    maxPromptLength: 15000,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_has_ref",
    billInputResolutions: RES_480_720,
    allowOmniTaskType: true,
    allowReturnLastFrame: true,
  },
  "seedance-2-5": {
    resolutions: RES_480_720_1080_4K,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_has_ref",
    allowOmniTaskType: true,
    allowReturnLastFrame: true,
  },
  "seedance-2-5-视参免费-受限": {
    route: { id: "S-2.5满血-线路五", supportsFirstFrame: false, supportsLastFrame: false, allowedAspectRatios: WIDE_RATIOS, maxPromptLength: 20000 },
    resolutions: RES_480_720_1080_4K,
    defaultResolution: "720p",
    minDuration: 5,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "seedance-2-5-flash-视参免费": {
    route: { id: "S-2.5-Flash", exclusiveFrames: true, allowedAspectRatios: WIDE_RATIOS, withVideo: { maxRefImages: 10, maxRefAudios: 5 } },
    allowReturnLastFrame: true,
    resolutions: RES_480_720,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 5,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "seedance-2-5-按条-视参免费-受限": {
    route: { id: "S-2.5-线路四", defaultDuration: 4, allowedAspectRatios: WIDE_RATIOS, maxPromptLength: 15000 },
    resolutions: RES_720_1080,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 30,
    maxRefVideos: 10,
    maxRefAudios: 10,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    usageKind: "calls_res",
  },
  "seedance-2-0": {
    resolutions: RES_480_720_1080_4K,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 15,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_has_ref",
  },
  "seedance-2-0-按条-受限": {
    route: {
      id: "S-2.0-官转-线路四", defaultDuration: 4, maxRefVideos: 0, maxPromptLength: 15000,
      supportsFirstFrame: false, supportsLastFrame: false, allowedAspectRatios: ["16:9", "9:16", "1:1", "4:3"],
    },
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 15,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_res",
  },
  "seedance-2-0-fast-视参免费": {
    resolutions: RES_480_720,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 15,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "seedance-2-0-fast-按条-受限": {
    route: {
      id: "S-2.0fast满血-线路四", defaultDuration: 4, maxPromptLength: 15000,
      supportsFirstFrame: false, supportsLastFrame: false, allowedAspectRatios: H3_RATIOS,
    },
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 0,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 0,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_res",
  },
  "seedance-2-0-mini-视参免费": {
    resolutions: RES_480_720,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 15,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "wan-3.0-prime-视参免费": {
    resolutions: RES_480_720_1080,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "kling-4.5-样片-受限": {
    route: { id: "可灵4.5-Preview-线路十一", maxRefImages: 0, exclusiveFrames: true, allowedAspectRatios: WIDE_RATIOS, maxPromptLength: 22000 },
    resolutions: RES_480_ONLY,
    defaultResolution: "480p",
    enforcedResolution: "480p",
    minDuration: 4,
    maxDuration: 45,
    maxRefImages: 2,
    maxTotalImages: 2,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "kling-4.5-受限": {
    route: { id: "可灵4.5-Preview-线路十一", maxRefImages: 0, exclusiveFrames: true, allowedAspectRatios: WIDE_RATIOS, maxPromptLength: 22000 },
    resolutions: RES_1080_ONLY,
    defaultResolution: "1080p",
    enforcedResolution: "1080p",
    minDuration: 4,
    maxDuration: 45,
    maxRefImages: 2,
    maxTotalImages: 2,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "MiniMax-H3": {
    route: {
      id: "minimax_h3", defaultDuration: 4, maxTotalMedia: 12, allowedAspectRatios: WIDE_RATIOS,
      supportsFirstFrame: false, supportsLastFrame: false, h3Resolution: true,
    },
    resolutions: RES_MINIMAX_H3,
    defaultResolution: "768p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 15,
    requiresMediaForHighRes: ["2k", "4k"],
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_ref_extra_img",
    allowPromptEnhance: true,
  },
  "MiniMax-H3-量化版-受限": {
    route: {
      id: "MiniMax-H3-LH", defaultDuration: 4, allowedAspectRatios: H3_RATIOS,
      supportsFirstFrame: false, supportsLastFrame: false, h3Resolution: true,
    },
    allowPromptEnhance: true,
    resolutions: RES_MINIMAX_LITE,
    defaultResolution: "768p",
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 9,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res_extra_img",
  },
  "MiniMax-H3-按条-视参免费": {
    route: {
      id: "minimax-h3-30s", defaultDuration: 15, allowedAspectRatios: ["16:9", "9:16"],
      supportsFirstFrame: false, supportsLastFrame: false, omitResolution: true, h3Templates: true,
    },
    resolutions: RES_768_ONLY,
    defaultResolution: "768p",
    minDuration: 2,
    maxDuration: 30,
    maxRefImages: 9,
    maxRefVideos: 3,
    maxRefAudios: 3,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "calls_dur_tier",
  },
  "magi-2-视参免费-受限": {
    resolutions: RES_1080_ONLY,
    defaultResolution: "1080p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    audioField: "audio",
    usageKind: "sec_res",
  },
  "magi-2-按条-受限": {
    resolutions: RES_1080_ONLY,
    defaultResolution: "1080p",
    minDuration: 4,
    maxDuration: 30,
    maxRefImages: 10,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    supportsFirstFrame: true,
    supportsLastFrame: false,
    usageKind: "calls_res",
  },
  "muse-video-2-视参免费-受限": {
    resolutions: RES_720_ONLY,
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 180,
    maxRefImages: 20,
    maxRefVideos: 5,
    maxRefAudios: 5,
    maxRefVideoTotalSec: 30,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    usageKind: "sec_res",
  },
  "gemini-omni-1.2-flash-受限": {
    defaultDuration: 10,
    resolutions: RES_OMNI,
    defaultResolution: "720p",
    allowedAspectRatios: ["16:9", "9:16"],
    minDuration: 3,
    maxDuration: 15,
    maxRefImages: 14,
    maxRefVideos: 3,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 15,
    supportsFirstFrame: true,
    supportsLastFrame: false,
    allowReasoningEffort: true,
    usageKind: "calls_res_ref_extra_img",
  },
  "gemini-omni-1.1-flash-受限": {
    defaultDuration: 10,
    resolutions: RES_OMNI,
    defaultResolution: "720p",
    allowedAspectRatios: ["16:9", "9:16"],
    minDuration: 3,
    maxDuration: 10,
    maxRefImages: 14,
    maxRefVideos: 3,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 15,
    supportsFirstFrame: true,
    supportsLastFrame: false,
    allowReasoningEffort: false,
    usageKind: "calls_res_ref_extra_img",
  },
  "grok-imagine-video-1.5-受限": {
    resolutions: RES_480_720_1080,
    defaultResolution: "480p",
    defaultDuration: 8,
    allowedAspectRatios: GROK_RATIOS,
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 14,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    disallowFirstFrameWithRefs: true,
    supportsFirstFrame: true,
    supportsLastFrame: true,
    usageKind: "sec_res",
  },
  "grok-imagine-video-1.5-lite-受限": {
    resolutions: RES_480_720_1080,
    defaultResolution: "480p",
    defaultDuration: 6,
    allowedAspectRatios: GROK_RATIOS,
    minDuration: 4,
    maxDuration: 15,
    maxRefImages: 0,
    maxRefVideos: 0,
    maxRefAudios: 0,
    maxRefVideoTotalSec: 0,
    firstFrameOnly: true,
    supportsFirstFrame: true,
    supportsLastFrame: false,
    usageKind: "sec_res",
  },
  "relayvsr-upscale": {
    route: { id: "relayvsr-高质量超分", sourceTool: true },
    requireDuration: true,
    resolutions: RES_RELAYVSR,
    defaultResolution: "1080p",
    minDuration: 1,
    maxDuration: 180,
    maxRefImages: 0,
    maxRefVideos: 1,
    maxRefAudios: 0,
    requireRefVideo: true,
    minBillingSeconds: 3,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    usageKind: "sec_res",
  },
  "MiniMax-H3-upscale": {
    route: { id: "视频超分", sourceTool: true, short1080pOnly: true },
    resolutions: RES_H3_UPSCALE,
    defaultResolution: "720p",
    minDuration: 1,
    maxDuration: 180,
    omitDuration: true,
    maxRefImages: 0,
    maxRefVideos: 1,
    maxRefAudios: 0,
    requireRefVideo: true,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    usageKind: "calls_only",
  },
  "MiniMax-H3-motion": {
    route: { id: "动作迁移", sourceTool: true, motionTransfer: true, omitResolution: true, allowedAspectRatios: ["9:16"] },
    resolutions: RES_H3_UPSCALE,
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 15,
    defaultDuration: 8,
    maxRefImages: 1,
    maxTotalImages: 1,
    maxRefVideos: 1,
    maxRefAudios: 0,
    requireRefImage: true,
    requireRefVideo: true,
    mapFirstImageAsFirstFrame: true,
    supportsFirstFrame: true,
    supportsLastFrame: false,
    usageKind: "calls_only",
  },
};

// 已提交任务保留旧 ID，轮询结算仍须命中原用量规则。
const LEGACY_MODEL_ALIASES = {
  "kling-4.5-draft-受限": "kling-4.5-样片-受限",
  "MiniMax-H3-lite-受限": "MiniMax-H3-量化版-受限",
  "seedance-2-0-按条-视参免费": "seedance-2-0-按条-受限",
  "seedance-2-5-face-视参免费-受限": "seedance-2-5-视参免费-受限",
  "seedance-2-5-face-按条-视参免费-受限": "seedance-2-5-按条-视参免费-受限",
  "seedance-2-0-face-按条-视参免费": "seedance-2-0-按条-受限",
  "seedance-2-0-fast-face-按条-受限": "seedance-2-0-fast-按条-受限",
  "doubao-seedance-2-6": "seedance-2-6",
  "doubao-seedance-2-6-flash": "seedance-2-6-flash",
  "doubao-seedance-2-5": "seedance-2-5",
  "doubao-seedance-2-5-face-freevideo": "seedance-2-5-视参免费-受限",
  "doubao-seedance-2-5-flash-freevideo": "seedance-2-5-flash-视参免费",
  "doubao-seedance-2-5-face-call-freevideo": "seedance-2-5-按条-视参免费-受限",
  "doubao-seedance-2-0": "seedance-2-0",
  "doubao-seedance-2-0-face-call-freevideo": "seedance-2-0-按条-受限",
  "doubao-seedance-2-0-fast-freevideo": "seedance-2-0-fast-视参免费",
  "doubao-seedance-2-0-fast-face-call-novideo": "seedance-2-0-fast-按条-受限",
  "doubao-seedance-2-0-mini-freevideo": "seedance-2-0-mini-视参免费",
  "wan-3.0-prime-freevideo": "wan-3.0-prime-视参免费",
  "kling-4.5-draft": "kling-4.5-样片-受限",
  "kling-4.5": "kling-4.5-受限",
  "MiniMax-H3-lite-novideo": "MiniMax-H3-量化版-受限",
  "MiniMax-H3-call-freevideo": "MiniMax-H3-按条-视参免费",
  "magi-2-freevideo": "magi-2-视参免费-受限",
  "magi-2-call-novideo": "magi-2-按条-受限",
  "muse-video-2-freevideo": "muse-video-2-视参免费-受限",
  "gemini-omni-1.2-flash": "gemini-omni-1.2-flash-受限",
  "gemini-omni-1.1-flash": "gemini-omni-1.1-flash-受限",
  "grok-imagine-video-1.5": "grok-imagine-video-1.5-受限",
  "grok-imagine-video-1.5-lite": "grok-imagine-video-1.5-lite-受限",
};

function canonicalModelName(name) {
  const t = trimmed(name);
  return LEGACY_MODEL_ALIASES[t] || t;
}

export const meta = {
  apiVersion: 1,
  key: "relay-kazang",
  name: { en: "Kazang Relay Video", zh: "卡藏 视频中转" },
  icon: "text:KZ",
  description: {
    en: "Unified video adapter for Kazang video.v1 gateway with flat parameter mapping and media_inputs conversion",
    zh: "卡藏 video.v1 视频统一适配插件，将扁平参数转为 media_inputs 与精确计费事实",
  },
  version: "1.6.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://newapi.prompt-hubs.com",
  models: Object.keys(MODEL_PROFILES),
  relay: [{ incoming_path: "/v1/models", upstream_path: "/v1/models" }],
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  usageSchema: {
    seconds: SECONDS_FIELD,
    calls: CALLS_FIELD,
    resolution: { enum: ALL_RESOLUTIONS, description: RESOLUTION_DESCRIPTION },
    has_reference_video: HAS_REF_VIDEO_FIELD,
    input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
    extra_reference_images: EXTRA_REF_IMAGES_FIELD,
    duration_tier: DURATION_TIER_FIELD,
  },
  usageExamples: [
    {
      label: "Seedance 2.6 720p 5秒",
      facts: { seconds: 5, calls: 0, resolution: "720p", has_reference_video: "none", input_video_seconds: 0, extra_reference_images: 0, duration_tier: "short" },
    },
    {
      label: "MiniMax-H3 2k 5秒 · 含参考视频",
      facts: { seconds: 5, calls: 0, resolution: "2k", has_reference_video: "video", input_video_seconds: 5, extra_reference_images: 1, duration_tier: "short" },
    },
    {
      label: "Omni 1.2 1080p",
      facts: { seconds: 0, calls: 1, resolution: "1080p", has_reference_video: "none", input_video_seconds: 0, extra_reference_images: 0, duration_tier: "short" },
    },
  ],
  usageProfiles: [
    {
      models: ["seedance-2-6"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_720_1080_4K, description: RESOLUTION_DESCRIPTION }, has_reference_video: HAS_REF_VIDEO_FIELD, input_video_seconds: INPUT_VIDEO_SECONDS_FIELD },
      examples: [
        { label: "720p 5秒 · 无参考视频", facts: { seconds: 5, resolution: "720p", has_reference_video: "none", input_video_seconds: 0 } },
        { label: "720p 5秒 · 参考视频3秒", facts: { seconds: 5, resolution: "720p", has_reference_video: "video", input_video_seconds: 3 } },
        { label: "1080p 5秒 · 有参考视频", facts: { seconds: 5, resolution: "1080p", has_reference_video: "video", input_video_seconds: 0 } },
      ],
    },
    {
      models: ["seedance-2-6-flash"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_480_720_1080, description: RESOLUTION_DESCRIPTION }, has_reference_video: HAS_REF_VIDEO_FIELD, input_video_seconds: INPUT_VIDEO_SECONDS_FIELD },
      examples: [
        { label: "480p 5秒 · 无参考视频", facts: { seconds: 5, resolution: "480p", has_reference_video: "none", input_video_seconds: 0 } },
        { label: "480p 5秒 · 参考视频3秒", facts: { seconds: 5, resolution: "480p", has_reference_video: "video", input_video_seconds: 3 } },
        { label: "720p 5秒 · 无参考视频", facts: { seconds: 5, resolution: "720p", has_reference_video: "none", input_video_seconds: 0 } },
        { label: "720p 5秒 · 参考视频3秒", facts: { seconds: 5, resolution: "720p", has_reference_video: "video", input_video_seconds: 3 } },
        { label: "1080p 5秒 · 有参考视频", facts: { seconds: 5, resolution: "1080p", has_reference_video: "video", input_video_seconds: 0 } },
      ],
    },
    {
      models: ["seedance-2-5", "seedance-2-0"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_480_720_1080_4K, description: RESOLUTION_DESCRIPTION }, has_reference_video: HAS_REF_VIDEO_FIELD },
      examples: [
        { label: "720p 5秒 · 无参考视频", facts: { seconds: 5, resolution: "720p", has_reference_video: "none" } },
        { label: "1080p 5秒 · 有参考视频", facts: { seconds: 5, resolution: "1080p", has_reference_video: "video" } },
      ],
    },
    {
      models: ["seedance-2-5-视参免费-受限"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_480_720_1080_4K, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "720p 5秒", facts: { seconds: 5, resolution: "720p" } }],
    },
    {
      models: ["seedance-2-5-flash-视参免费", "seedance-2-0-fast-视参免费", "seedance-2-0-mini-视参免费"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_480_720, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "720p 5秒", facts: { seconds: 5, resolution: "720p" } }],
    },
    {
      models: ["seedance-2-5-按条-视参免费-受限"],
      schema: { calls: CALLS_FIELD, resolution: { enum: RES_720_1080, description: RESOLUTION_DESCRIPTION } },
      examples: [
        { label: "720p", facts: { calls: 1, resolution: "720p" } },
        { label: "1080p", facts: { calls: 1, resolution: "1080p" } },
      ],
    },
    {
      models: ["seedance-2-0-按条-受限", "seedance-2-0-fast-按条-受限"],
      schema: { calls: CALLS_FIELD, resolution: { enum: RES_720_ONLY, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "720p", facts: { calls: 1, resolution: "720p" } }],
    },
    {
      models: ["wan-3.0-prime-视参免费", "grok-imagine-video-1.5-受限", "grok-imagine-video-1.5-lite-受限"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_480_720_1080, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "720p 5秒", facts: { seconds: 5, resolution: "720p" } }],
    },
    {
      models: [KLING_FIXED],
      schema: { calls: CALLS_FIELD, resolution: { enum: RES_480_ONLY, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "480p 16秒", facts: { calls: 1, resolution: "480p" } }],
    },
    {
      models: ["kling-4.5-样片-受限"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_480_ONLY, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "480p 5秒", facts: { seconds: 5, resolution: "480p" } }],
    },
    {
      models: ["kling-4.5-受限", "magi-2-视参免费-受限"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_1080_ONLY, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "1080p 5秒", facts: { seconds: 5, resolution: "1080p" } }],
    },
    {
      models: ["magi-2-按条-受限"],
      schema: { calls: CALLS_FIELD, resolution: { enum: RES_1080_ONLY, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "1080p", facts: { calls: 1, resolution: "1080p" } }],
    },
    {
      models: ["muse-video-2-视参免费-受限"],
      schema: { seconds: SECONDS_FIELD, resolution: { enum: RES_720_ONLY, description: RESOLUTION_DESCRIPTION } },
      examples: [{ label: "720p 5秒", facts: { seconds: 5, resolution: "720p" } }],
    },
    {
      models: ["MiniMax-H3"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RES_MINIMAX_H3, description: RESOLUTION_DESCRIPTION },
        input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
        extra_reference_images: EXTRA_REF_IMAGES_FIELD,
      },
      examples: [
        { label: "768p 5秒", facts: { seconds: 5, resolution: "768p", input_video_seconds: 0, extra_reference_images: 0 } },
        { label: "2k 5秒 · 含参考视频 + 6张参考图", facts: { seconds: 5, resolution: "2k", input_video_seconds: 5, extra_reference_images: 1 } },
      ],
    },
    {
      models: ["MiniMax-H3-量化版-受限"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RES_MINIMAX_LITE, description: RESOLUTION_DESCRIPTION },
        extra_reference_images: EXTRA_REF_IMAGES_FIELD,
      },
      examples: [{ label: "768p 5秒", facts: { seconds: 5, resolution: "768p", extra_reference_images: 0 } }],
    },
    {
      models: ["MiniMax-H3-按条-视参免费"],
      schema: { calls: CALLS_FIELD, duration_tier: DURATION_TIER_FIELD },
      examples: [
        { label: "15秒以内", facts: { calls: 1, duration_tier: "short" } },
        { label: "20–30秒", facts: { calls: 1, duration_tier: "long" } },
      ],
    },
    {
      models: ["gemini-omni-1.2-flash-受限", "gemini-omni-1.1-flash-受限"],
      schema: {
        calls: CALLS_FIELD,
        resolution: { enum: RES_OMNI, description: RESOLUTION_DESCRIPTION },
        input_video_seconds: INPUT_VIDEO_SECONDS_FIELD,
        extra_reference_images: EXTRA_REF_IMAGES_FIELD,
      },
      examples: [
        { label: "720p", facts: { calls: 1, resolution: "720p", input_video_seconds: 0, extra_reference_images: 0 } },
        { label: "4k · 含参考视频", facts: { calls: 1, resolution: "4k", input_video_seconds: 5, extra_reference_images: 0 } },
      ],
    },
    {
      models: ["relayvsr-upscale"],
      schema: {
        seconds: SECONDS_FIELD,
        resolution: { enum: RES_RELAYVSR, description: RESOLUTION_DESCRIPTION },
      },
      examples: [
        { label: "720p 最低3秒", facts: { seconds: 3, resolution: "720p" } },
        { label: "1080p 5秒", facts: { seconds: 5, resolution: "1080p" } },
        { label: "4k 10秒", facts: { seconds: 10, resolution: "4k" } },
      ],
    },
    {
      models: ["MiniMax-H3-upscale", "MiniMax-H3-motion"],
      schema: {
        calls: CALLS_FIELD,
      },
      examples: [{ label: "单次视频", facts: { calls: 1 } }],
    },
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
  const profile = MODEL_PROFILES[canonicalModelName(modelName)] || MODEL_PROFILES[canonicalModelName(upstreamModel)];
  if (!profile) throw new Error("unsupported model: " + (modelName || upstreamModel || ""));
  // A public model can be remapped to another line. Only the selected line's
  // constraints apply; do not mutate the shared profile between requests.
  if (profile.route && profile.route.id === upstreamModel) return Object.assign({}, profile, profile.route);
  return profile;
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
    if (profile.defaultDuration !== undefined) return profile.defaultDuration;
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
  for (const bKey of ["generate_audio", "audio", "generateAudio", "watermark", "return_last_frame", "prompt_enhance"]) {
    if (typeof req[bKey] === "string" && (req[bKey] === "true" || req[bKey] === "false")) {
      req[bKey] = req[bKey] === "true";
    }
  }
  return req;
}

function h3TemplateLimits(mode, duration, aspectRatio, prompt) {
  if (["standard", "wushu", "dialogue", "atmosphere"].indexOf(mode) === -1) {
    throw new Error("mode must be standard, wushu, dialogue, or atmosphere");
  }
  if (mode !== "standard") {
    if (duration > 15) throw new Error("template duration must be between 2 and 15 seconds");
    if (aspectRatio && aspectRatio !== "16:9") throw new Error("template aspect_ratio must be 16:9");
    if (mode === "dialogue") return { maxRefImages: 3, maxRefVideos: 0, maxRefAudios: 2 };
    return { maxRefImages: 8 };
  }
  if (duration <= 15) return { maxRefImages: 7 };
  if (duration !== 20 && duration !== 30) throw new Error("duration must be 2–15, 20, or 30 seconds");
  const parts = prompt.replace(/\r\n?/g, "\n").split(/\n[ \t]*-------[ \t]*\n/);
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
    throw new Error("20 or 30 seconds requires two prompt sections separated by a line containing -------");
  }
  return { maxRefImages: 9 };
}

function normalizeClientRequest(req, modelName, upstreamModel, decoding) {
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
  const rawDuration = req.duration !== undefined ? req.duration : req.seconds !== undefined ? req.seconds : req.duration_seconds;
  const missingDuration = rawDuration === undefined || rawDuration === null || rawDuration === "";
  if (profile.requireDuration && missingDuration) {
    throw new Error("duration_seconds is required for relayvsr-upscale (1 to 180)");
  }
  const duration = profile.omitDuration && missingDuration ? undefined : parseIntegerDuration(rawDuration, profile, modelName);
  const resolution = parseResolution(req.resolution, profile, modelName);
  const aspectRatio = trimmed(req.aspect_ratio !== undefined ? req.aspect_ratio : req.ratio);
  let firstFrameUrl = trimmed(req.first_frame_url);
  const lastFrameUrl = trimmed(req.last_frame_url);
  let refImages = toStringList([req.reference_images, req.referenceImages, req.images, req.image_urls]);
  if (profile.firstFrameOnly) {
    const frames = toStringList([firstFrameUrl, req.image, req.input_reference]);
    if (frames.length > 1) throw new Error("only one first frame is supported by " + modelName);
    firstFrameUrl = frames[0] || "";
  } else {
    refImages = toStringList([refImages, req.image, req.input_reference]);
  }
  const refVideos = toStringList([req.reference_videos, req.referenceVideos, req.videos, req.video_urls, req.video_url, req.video]);
  const refAudios = toStringList([req.reference_audios, req.referenceAudios, req.audios, req.audio_urls]);
  const refVideoDurations = parseRefVideoDurations(req.reference_video_durations !== undefined ? req.reference_video_durations : req.referenceVideoDurations);

  if (profile === MODEL_PROFILES[KLING_FIXED]) {
    if ((upstreamModel && upstreamModel !== modelName && upstreamModel !== profile.id) ||
        (req.model && req.model !== modelName)) throw new Error("Conflicting Kling model mapping");
    if ([req.duration, req.seconds, req.duration_seconds].filter(v => v !== undefined).length > 1 ||
        (req.aspect_ratio !== undefined && req.ratio !== undefined)) throw new Error("Conflicting Kling fields");
    if (req.generate_audio != null || req.generateAudio != null || req.audio != null || req.seed != null ||
        req.watermark || req.return_last_frame || req.audio_url || req.image_url || req.media_inputs || req.request) {
      throw new Error("Unsupported fixed Kling preview parameter");
    }
    if (firstFrameUrl && !/^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/i.test(firstFrameUrl)) throw new Error("First frame requires an HTTPS URL");
  }
  if (profile.mapFirstImageAsFirstFrame && !firstFrameUrl && refImages.length > 0) {
    firstFrameUrl = refImages[0];
    refImages = refImages.slice(1);
  }
  if (profile.requireRefVideo && refVideos.length < 1) {
    throw new Error("a reference video (video_url or reference_videos) is required for " + modelName);
  }
  if (profile.requireRefImage && !firstFrameUrl && refImages.length < 1) {
    throw new Error("an input image (first_frame_url or reference_images) is required for " + modelName);
  }

  const mode = profile.usageKind === "calls_dur_tier" ? trimmed(req.mode !== undefined ? req.mode : (req.options || {}).mode) : "";
  let limits = profile;
  if (profile.h3Templates) {
    limits = Object.assign({}, profile, h3TemplateLimits(mode || "standard", duration, aspectRatio, prompt));
  } else if (profile.withVideo && refVideos.length > 0) {
    limits = Object.assign({}, profile, profile.withVideo);
  }
  if (profile.id && !profile.sourceTool && !prompt) throw new Error("prompt is required for " + modelName);
  if (profile.maxPromptLength && Array.from(prompt).length > profile.maxPromptLength) {
    throw new Error("prompt exceeds the limit of " + profile.maxPromptLength + " characters for " + modelName);
  }
  if (profile.motionTransfer && prompt) throw new Error("prompt is not supported by " + modelName);
  if (profile.sourceTool && !profile.motionTransfer && aspectRatio) throw new Error("aspect_ratio follows the source video for " + modelName);
  if (profile.sourceTool || profile.h3Templates) {
    if (req.generate_audio !== undefined || req.generateAudio !== undefined || req.audio !== undefined) {
      throw new Error("generate_audio is not supported by " + modelName);
    }
  }
  if (profile.short1080pOnly && resolution === "1080p" && (duration >= 12 || refVideoDurations[0] >= 12)) {
    throw new Error("1080p requires a source video shorter than 12 seconds");
  }
  if (refVideoDurations.length > 0) {
    if (refVideoDurations.length !== refVideos.length) throw new Error("reference_video_durations must match reference_videos");
    const total = refVideoDurations.reduce((sum, value) => sum + value, 0);
    if (profile.maxRefVideoTotalSec && total > profile.maxRefVideoTotalSec) {
      throw new Error("reference_videos total duration exceeds " + profile.maxRefVideoTotalSec + " seconds for " + modelName);
    }
  }
  if (aspectRatio && profile.allowedAspectRatios && profile.allowedAspectRatios.indexOf(aspectRatio) === -1) {
    throw new Error("aspect_ratio " + aspectRatio + " is not supported by " + modelName + " (allowed: " + profile.allowedAspectRatios.join(", ") + ")");
  }
  if (lastFrameUrl && !profile.supportsLastFrame) {
    throw new Error("last_frame_url is not supported by " + modelName);
  }
  if (firstFrameUrl && !profile.supportsFirstFrame) {
    throw new Error("first_frame_url is not supported by " + modelName);
  }
  if (profile.exclusiveFrames && (firstFrameUrl || lastFrameUrl)) {
    if (!firstFrameUrl) throw new Error("last_frame_url requires first_frame_url");
    if (refImages.length || refVideos.length || refAudios.length) throw new Error("first_frame_url cannot be combined with reference media on " + modelName);
  }
  if (refVideos.length > 0 && limits.maxRefVideos === 0) {
    throw new Error("reference_videos is not supported by " + modelName);
  }
  if (refVideos.length > limits.maxRefVideos) {
    throw new Error("reference_videos exceeds limit (" + limits.maxRefVideos + ") for " + modelName);
  }
  if (refAudios.length > 0 && limits.maxRefAudios === 0) {
    throw new Error("reference_audios is not supported by " + modelName);
  }
  if (refAudios.length > limits.maxRefAudios) {
    throw new Error("reference_audios exceeds limit (" + limits.maxRefAudios + ") for " + modelName);
  }
  if (profile.disallowFirstFrameWithRefs && firstFrameUrl && refImages.length > 0) {
    throw new Error("first_frame_url cannot be combined with reference_images on " + modelName);
  }
  const totalImages = refImages.length + (firstFrameUrl ? 1 : 0) + (lastFrameUrl ? 1 : 0);
  if (profile.maxTotalImages !== undefined && totalImages > profile.maxTotalImages) {
    throw new Error("total images exceeds limit (" + profile.maxTotalImages + ") for " + modelName);
  }
  if (refImages.length > limits.maxRefImages) {
    throw new Error("reference_images exceeds limit (" + limits.maxRefImages + ") for " + modelName);
  }
  const totalMedia = totalImages + refVideos.length + refAudios.length;
  if (profile.maxTotalMedia && totalMedia > profile.maxTotalMedia) {
    throw new Error("reference media exceeds the combined limit of " + profile.maxTotalMedia + " for " + modelName);
  }
  const hasMedia = totalMedia > 0;
  if (profile.requiresMediaForHighRes && profile.requiresMediaForHighRes.indexOf(resolution) !== -1 && !hasMedia) {
    throw new Error("resolution " + resolution + " for " + modelName + " requires at least one reference media item");
  }
  if (!prompt && !hasMedia) {
    throw new Error("field prompt or reference media is required");
  }

  // A decoder can run before channel mapping. Keep absent values absent until
  // the driver knows the selected line's defaults; never replace explicit zero.
  const normalized = { model: modelName };
  if (duration !== undefined && (!decoding || !missingDuration)) normalized.duration = duration;
  if (!decoding || trimmed(req.resolution)) normalized.resolution = resolution;
  if (mode) normalized.mode = mode;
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
  if (typeof req.watermark === "boolean") normalized.watermark = req.watermark;
  if (profile.allowReasoningEffort === false && trimmed(req.reasoning_effort)) {
    throw new Error("reasoning_effort is not supported by " + modelName);
  }
  if (profile.allowReasoningEffort && trimmed(req.reasoning_effort)) {
    const effort = trimmed(req.reasoning_effort).toLowerCase();
    if (effort !== "low" && effort !== "high") throw new Error("reasoning_effort must be low or high");
    normalized.reasoning_effort = effort;
  }
  if (profile.allowOmniTaskType && trimmed(req.omni_reference_task_type)) {
    const taskType = trimmed(req.omni_reference_task_type).toLowerCase();
    if (["auto", "reference", "edit", "extend"].indexOf(taskType) === -1) {
      throw new Error("omni_reference_task_type must be auto, reference, edit, or extend");
    }
    if ((taskType === "edit" || taskType === "extend") && !refVideos.length) {
      throw new Error("omni_reference_task_type " + taskType + " requires a reference video");
    }
    normalized.omni_reference_task_type = taskType;
  }
  if (profile.allowReturnLastFrame && typeof req.return_last_frame === "boolean") {
    normalized.return_last_frame = req.return_last_frame;
  }
  if (profile.allowPromptEnhance && typeof req.prompt_enhance === "boolean") {
    normalized.prompt_enhance = req.prompt_enhance;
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
    if (sum > 0) return Math.min(profile.maxRefVideoTotalSec, Math.ceil(sum));
  }
  return profile.maxRefVideoTotalSec;
}

function computeExtraRefImages(req) {
  const refImages = Array.isArray(req.reference_images) ? req.reference_images.length : 0;
  const total = refImages + (req.first_frame_url ? 1 : 0) + (req.last_frame_url ? 1 : 0);
  return Math.max(0, Math.min(128, total - 5));
}

function buildMediaInputs(req) {
  const items = [];
  if (req.first_frame_url) items.push({ kind: "image", role: "first_frame", url: req.first_frame_url });
  if (req.last_frame_url) items.push({ kind: "image", role: "last_frame", url: req.last_frame_url });
  if (req.reference_images) {
    for (let i = 0; i < req.reference_images.length; i++) {
      items.push({ kind: "image", role: "reference", url: req.reference_images[i] });
    }
  }
  if (req.reference_videos) {
    for (let i = 0; i < req.reference_videos.length; i++) {
      items.push({ kind: "video", role: "reference", url: req.reference_videos[i] });
    }
  }
  if (req.reference_audios) {
    for (let i = 0; i < req.reference_audios.length; i++) {
      items.push({ kind: "audio", role: "audio_reference", url: req.reference_audios[i] });
    }
  }
  return items;
}

export function buildSubmitRequest(ctx) {
  const rawReq = plainObject(ctx.requestBody) || {};
  const modelName = trimmed(ctx.model || rawReq.model);
  const targetModel = trimmed(ctx.upstreamModel || modelName);
  const profile = modelProfile(modelName, targetModel);
  const norm = normalizeClientRequest(rawReq, modelName, targetModel);
  const req = norm.requestBody;
  const outRes = profile.enforcedResolution || req.resolution;

  const body = { version: "video.v1", model: modelName === KLING_FIXED ? profile.id : targetModel };
  if (!profile.omitResolution) {
    // The public API and usage facts keep 768p / 2k / 4k. H3's vendor enum
    // spells these values differently, including a bare 768.
    body.resolution = profile.h3Resolution ? ({ "768p": "768", "2k": "2K", "4k": "4K" }[outRes] || outRes) : outRes;
  }
  if (profile.h3Templates && req.mode) body.options = { mode: req.mode };
  if (!profile.omitDuration) {
    body.duration_seconds = req.duration;
  }
  if (req.prompt) body.prompt = req.prompt;
  if (req.aspect_ratio && !profile.motionTransfer) body.aspect_ratio = req.aspect_ratio;
  // Motion transfer uses a target portrait as a reference, not a timed frame.
  const mediaInputs = profile.motionTransfer
    ? [{ kind: "image", role: "reference", url: req.first_frame_url }, { kind: "video", role: "reference", url: req.reference_videos[0] }]
    : buildMediaInputs(req);
  if (mediaInputs.length > 0) body.media_inputs = mediaInputs;
  if (!profile.sourceTool && !profile.h3Templates && req.reference_video_durations && req.reference_video_durations.length > 0) {
    body.referenceVideoDurations = req.reference_video_durations;
  }
  if (typeof req.generate_audio === "boolean") {
    if (profile.audioField === "audio" || targetModel === "MAGI2-1080-官方") {
      body.audio = req.generate_audio;
    } else {
      body.generate_audio = req.generate_audio;
    }
  }
  if (hasOwn(req, "seed")) body.seed = req.seed;
  if (typeof req.watermark === "boolean") body.watermark = req.watermark;
  if (req.reasoning_effort) body.reasoning_effort = req.reasoning_effort;
  if (req.omni_reference_task_type) body.omni_reference_task_type = req.omni_reference_task_type;
  if (typeof req.return_last_frame === "boolean") body.return_last_frame = req.return_last_frame;
  if (typeof req.prompt_enhance === "boolean") body.prompt_enhance = req.prompt_enhance;

  return {
    url: ctx.baseUrl + "/v1/videos",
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
  const hasRefVideo = Array.isArray(req.reference_videos) && req.reference_videos.length > 0;

  if (profile.usageKind === "calls_only") {
    return { calls: 1 };
  }
  if (profile.usageKind === "sec_res_has_ref") {
    const facts = {
      seconds: req.duration,
      resolution: req.resolution,
      has_reference_video: hasRefVideo ? "video" : "none",
    };
    // An unmeasured reference is not free. Leave the fact missing until
    // the gateway has verified every input on separately billed tiers.
    if (profile.billInputResolutions) {
      const billInput = hasRefVideo && profile.billInputResolutions.indexOf(req.resolution) !== -1;
      if (!billInput) facts.input_video_seconds = 0;
      else if (req.reference_video_durations) facts.input_video_seconds = computeInputVideoSeconds(req, profile);
    }
    return facts;
  }
  if (profile.usageKind === "sec_res") {
    const billedSec = profile.minBillingSeconds ? Math.max(profile.minBillingSeconds, Math.ceil(req.duration)) : req.duration;
    return {
      seconds: billedSec,
      resolution: req.resolution,
    };
  }
  if (profile.usageKind === "calls_res") {
    return {
      calls: 1,
      resolution: req.resolution,
    };
  }
  if (profile.usageKind === "sec_res_ref_extra_img") {
    return {
      seconds: req.duration,
      resolution: req.resolution,
      input_video_seconds: computeInputVideoSeconds(req, profile),
      extra_reference_images: computeExtraRefImages(req),
    };
  }
  if (profile.usageKind === "sec_res_extra_img") {
    return {
      seconds: req.duration,
      resolution: req.resolution,
      extra_reference_images: computeExtraRefImages(req),
    };
  }
  if (profile.usageKind === "calls_dur_tier") {
    return {
      calls: 1,
      duration_tier: req.duration <= 15 ? "short" : "long",
    };
  }
  if (profile.usageKind === "calls_res_ref_extra_img") {
    return {
      calls: 1,
      resolution: req.resolution,
      input_video_seconds: computeInputVideoSeconds(req, profile),
      extra_reference_images: computeExtraRefImages(req),
    };
  }
  return { seconds: req.duration, resolution: req.resolution };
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
  if (profile.usageKind === "calls_only" || profile === MODEL_PROFILES[KLING_FIXED]) return null;
  if (profile.usageKind.indexOf("sec_") === 0) {
    const secCandidates = [root.duration_seconds, root.seconds, root.duration, data.seconds, data.duration, usage.video_seconds, usage.seconds, usage.duration, metadata.seconds, metadata.duration];
    for (let i = 0; i < secCandidates.length; i++) {
      const val = Number(secCandidates[i]);
      if (Number.isFinite(val) && val > 0 && val <= profile.maxDuration) {
        facts.seconds = profile.minBillingSeconds ? Math.max(profile.minBillingSeconds, Math.ceil(val)) : val;
        break;
      }
    }
  }
  if (profile.usageKind !== "calls_dur_tier") {
    const resCandidates = [root.resolution, data.resolution, metadata.resolution];
    for (let i = 0; i < resCandidates.length; i++) {
      const raw = trimmed(resCandidates[i]).toLowerCase();
      const res = profile.h3Resolution && raw === "768" ? "768p" : raw;
      if (profile.resolutions.indexOf(res) !== -1) {
        facts.resolution = res;
        break;
      }
    }
  }
  const meteredTier = profile.billInputResolutions && (!facts.resolution || profile.billInputResolutions.indexOf(facts.resolution) !== -1);
  if (meteredTier || profile.usageKind === "sec_res_ref_extra_img" || profile.usageKind === "calls_res_ref_extra_img") {
    const refSecCandidates = [usage.reference_video_seconds, usage.input_video_seconds, usage.input_seconds, metadata.reference_video_seconds, root.reference_video_seconds];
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
      const input = responsesInput(req);
      const merged = Object.assign({}, req, {
        model: model,
        prompt: input.prompt || trimmed(req.prompt),
      });
      const upstream = trimmed(ctx.upstreamModel || model);
      if (input.images.length > 0) {
        if (modelProfile(model, upstream).firstFrameOnly) merged.input_reference = toStringList([req.input_reference, input.images]);
        else merged.reference_images = toStringList([req.reference_images, req.images, req.input_reference, req.image, input.images]);
      }
      const norm = normalizeClientRequest(merged, model, upstream, true);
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
        metadata: { vendor: "relay-kazang" },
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
      const norm = normalizeClientRequest(rawReq, model, trimmed(ctx.upstreamModel || model), true);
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
