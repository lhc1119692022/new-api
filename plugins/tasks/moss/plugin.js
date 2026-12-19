export const meta = {
  apiVersion: 1,
  key: "moss",
  name: { en: "MOSS API", zh: "MOSS 开放平台" },
  icon: "text:MS",
  description: {
    en: "Provider adapter for MOSS TTS 2.0 Flash and MOSS Image SFT 1.0 with OpenAI protocol mapping",
    zh: "MOSS 开放平台适配插件，支持 moss-tts-2.0-flash-preview 与 moss-image-sft-1.0",
  },
  version: "1.0.0",
  author: { name: "MagiRouter" },
  baseUrl: "https://api.mosi.cn",
  models: ["moss-tts-2.0-flash-preview", "moss-image-sft-1.0"],
  relay: [
    { incoming_path: "/v1/audio/speech", upstream_path: "/v1/audio/speech", converter: "plugin", models: ["moss-tts-2.0-flash-preview"] },
    { incoming_path: "/v1/images/generations", upstream_path: "/v1/images/generations", converter: "plugin", models: ["moss-image-sft-1.0"] },
  ],
};

const LANGUAGE_MAP = {
  zh: "Chinese",
  "zh-cn": "Chinese",
  "zh-hans": "Chinese",
  "zh-tw": "Chinese",
  "zh-hant": "Chinese",
  chinese: "Chinese",
  en: "English",
  "en-us": "English",
  "en-gb": "English",
  english: "English",
  ja: "Japanese",
  jp: "Japanese",
  japanese: "Japanese",
  ko: "Korean",
  kr: "Korean",
  korean: "Korean",
  fr: "French",
  french: "French",
  de: "German",
  german: "German",
  es: "Spanish",
  spanish: "Spanish",
  it: "Italian",
  italian: "Italian",
  pt: "Portuguese",
  portuguese: "Portuguese",
  ru: "Russian",
  russian: "Russian",
};

function trimmed(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function headerValue(headers, name) {
  if (!headers) return "";
  const target = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) {
      return trimmed(headers[keys[i]]);
    }
  }
  return "";
}

function parseError(status, rawBody) {
  let message = "MOSS upstream error (HTTP " + status + ")";
  let type = "upstream_error";
  let code = "";
  if (typeof rawBody === "string" && trimmed(rawBody)) {
    try {
      const parsed = JSON.parse(rawBody);
      const errObj = plainObject(parsed && parsed.error);
      if (errObj) {
        if (trimmed(errObj.message)) message = trimmed(errObj.message);
        if (trimmed(errObj.type)) type = trimmed(errObj.type);
        if (trimmed(errObj.code)) code = trimmed(errObj.code);
      } else if (parsed && trimmed(parsed.message)) {
        message = trimmed(parsed.message);
      } else if (parsed && trimmed(parsed.detail)) {
        message = trimmed(parsed.detail);
      }
    } catch (e) {
      message = trimmed(rawBody).slice(0, 400);
    }
  }
  const out = { status: status, message: message, type: type };
  if (code) out.code = code;
  return { error: out };
}

function convertSpeechRequest(reqBody, model, stream) {
  const input = reqBody.input !== undefined ? reqBody.input : reqBody.text;
  if (typeof input !== "string" || !trimmed(input)) {
    throw new Error("input text is required for moss-tts-2.0-flash-preview");
  }
  const voiceId = trimmed(reqBody.voice_id !== undefined ? reqBody.voice_id : reqBody.voice);
  if (!voiceId) {
    throw new Error("voice_id (or voice) is required for moss-tts-2.0-flash-preview");
  }
  const isStream = Boolean(stream || reqBody.stream === true);
  if (isStream && (reqBody["async"] === true || trimmed(reqBody.webhook_url))) {
    throw new Error("stream=true cannot be combined with async=true or webhook_url");
  }
  const body = {
    model: model || "moss-tts-2.0-flash-preview",
    input: input,
    voice_id: voiceId,
  };
  if (trimmed(reqBody.language)) {
    const langKey = trimmed(reqBody.language).toLowerCase();
    body.language = LANGUAGE_MAP[langKey] || trimmed(reqBody.language);
  }
  if (isStream) {
    body.stream = true;
    body.response_format = "pcm";
    if (trimmed(reqBody.stream_format)) body.stream_format = trimmed(reqBody.stream_format);
  } else {
    if (trimmed(reqBody.response_format)) body.response_format = trimmed(reqBody.response_format);
    body.delivery_method = trimmed(reqBody.delivery_method) || "audio";
  }
  if (reqBody.speed !== undefined) body.speed = reqBody.speed;
  if (reqBody.expected_duration_sec !== undefined) body.expected_duration_sec = reqBody.expected_duration_sec;
  if (reqBody.sample_rate !== undefined) body.sample_rate = reqBody.sample_rate;
  if (reqBody.aigc_metadata !== undefined) body.aigc_metadata = reqBody.aigc_metadata;
  return {
    path: "/v1/audio/speech",
    body: body,
    stream: isStream,
  };
}

function validateImageSize(rawSize) {
  const size = trimmed(rawSize) || "1024x1024";
  const match = size.match(/^(\d+)x(\d+)$/i);
  if (!match) {
    throw new Error("size must be in WxH format (e.g. 1024x1024)");
  }
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (w < 256 || w > 2048 || h < 256 || h > 2048) {
    throw new Error("image width and height must each be between 256 and 2048");
  }
  if (w % 16 !== 0 || h % 16 !== 0) {
    throw new Error("image width and height must be multiples of 16");
  }
  if (w * h > 2097152) {
    throw new Error("image pixel count must not exceed 2,097,152");
  }
  return w + "x" + h;
}

function convertImageRequest(reqBody, model) {
  const prompt = trimmed(reqBody.prompt);
  if (!prompt) throw new Error("prompt is required for moss-image-sft-1.0");
  if (prompt.length > 4000) throw new Error("prompt exceeds 4000 characters");
  if (reqBody.n !== undefined && reqBody.n !== null && Number(reqBody.n) !== 1) {
    throw new Error("moss-image-sft-1.0 only supports n=1");
  }
  const body = {
    model: model || "moss-image-sft-1.0",
    prompt: prompt,
    size: validateImageSize(reqBody.size),
    n: 1,
    response_format: "url",
  };
  if (plainObject(reqBody.output_watermark)) {
    body.output_watermark = reqBody.output_watermark;
  } else {
    body.output_watermark = { enabled: false };
  }
  if (typeof reqBody.negative_prompt === "string" && trimmed(reqBody.negative_prompt)) {
    body.negative_prompt = reqBody.negative_prompt;
  }
  if (typeof reqBody.prompt_enhance === "boolean") body.prompt_enhance = reqBody.prompt_enhance;
  if (reqBody.seed !== undefined && reqBody.seed !== null) body.seed = reqBody.seed;
  if (reqBody.steps !== undefined && reqBody.steps !== null) body.steps = reqBody.steps;
  if (reqBody.cfg_scale !== undefined && reqBody.cfg_scale !== null) body.cfg_scale = reqBody.cfg_scale;
  return {
    path: "/v1/images/generations",
    body: body,
  };
}

export function convertRequest(ctx, request) {
  const body = plainObject(request && request.body) || {};
  const path = trimmed(ctx && ctx.path);
  const model = trimmed((request && request.model) || body.model);
  if (path === "/v1/audio/speech") {
    return convertSpeechRequest(body, model, Boolean(request && request.stream));
  }
  if (path === "/v1/images/generations") {
    return convertImageRequest(body, model);
  }
  throw new Error("unsupported MOSS route: " + path);
}

export function convertResponse(ctx, response) {
  const status = Number((response && response.status) || 500);
  const contentType = headerValue(response && response.headers, "content-type");
  if (status >= 400) {
    return parseError(status, response && response.body);
  }
  if (response && response.bodyBase64 !== undefined) {
    return {
      bodyBase64: response.bodyBase64,
      contentType: contentType || "audio/mpeg",
    };
  }
  return {
    body: response && response.body !== undefined ? response.body : "",
    contentType: contentType || "application/json",
  };
}

export function convertStreamEvent(ctx, input) {
  if (!input || input.done) return {};
  if (input.dataBase64 !== undefined) {
    return { chunks: [{ bodyBase64: input.dataBase64 }] };
  }
  const ev = { data: input.data !== undefined ? input.data : "" };
  if (trimmed(input.event)) ev.event = trimmed(input.event);
  return { events: [ev] };
}
