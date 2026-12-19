import type { CreationCatalogItem, CreationPreset } from './presets'

export interface CreationSceneCategoryMeta {
  key: string
  heading: string
  subtitle: string
  order: number
}

export const CREATION_SCENE_CATEGORIES: readonly CreationSceneCategoryMeta[] = [
  {
    key: '电商产品',
    heading: '电商与产品',
    subtitle: '商品主图、场景图与产品短片',
    order: 0,
  },
  {
    key: '人像时尚',
    heading: '人像与时尚',
    subtitle: '写真、换装与人像动态',
    order: 1,
  },
  {
    key: '摄影镜头',
    heading: '专业摄影与镜头',
    subtitle: '机位、运镜与电影级画面',
    order: 2,
  },
  {
    key: '图片编辑',
    heading: '图片编辑与增强',
    subtitle: '换背景、局部编辑与扩图改图',
    order: 3,
  },
  {
    key: '广告设计',
    heading: '广告与平面设计',
    subtitle: '海报、主视觉与品牌物料',
    order: 4,
  },
  {
    key: '影视创作',
    heading: '影视与视频创作',
    subtitle: '文生、图生与剧情短片',
    order: 5,
  },
  {
    key: '动漫艺术',
    heading: '动漫与艺术风格',
    subtitle: '动漫设定、3D 手办与插画',
    order: 6,
  },
]

export const CREATION_TOOL_PRESETS: CreationCatalogItem[] = [
  {
    id: 'tool-doc-qa',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本推理',
    title: '文档问答',
    description: '围绕文件与资料提炼要点、精准追问',
    model: 'gpt-6.2-sol',
    recommendedModels: [
      'claude-opus-5.5',
      'gemini-4-neon',
      'deepseek-v4.1-flash',
    ],
    cover_url: '/creation-covers/text-grid.svg',
    tags: ['文件询问', '文档分析', '要点提炼'],
    parameters: {
      reasoning_effort: 'medium',
      temperature: 0.2,
    },
    prompt:
      '请严格基于我附带或粘贴的文件内容回答以下问题，不要编造文件中不存在的事实或数字：\n\n我的问题：[填写你想追问的具体问题，例如：核心结论、关键风险或行动项]\n\n回答要求：\n1. 先用一句话给出直接结论\n2. 分点列出关键依据，并尽可能标注对应的原文段落、章节标题或页码\n3. 如果文件中没有提及相关信息，请明确说明「原文未提及」\n4. 最后补充 2 条值得进一步核实或追问的方向',
  },
  {
    id: 'tool-image-edit',
    builtin: true,
    published: true,
    mode: 'image',
    category: '图片编辑',
    title: '图片编辑',
    description: '更改背景、局部修饰与画面细节精修',
    model: 'nano-banana-2',
    recommendedModels: [
      'gpt-image-2.6-sunburst',
      'gpt-image-2.6-flare',
      'seedream-5.5',
    ],
    cover_url: '/creation-covers/viral.jpg',
    tags: ['图片编辑', '背景替换', '局部修图'],
    parameters: {
      imageTask: 'edit',
      aspectRatio: '4:3',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Edit the uploaded reference image according to [具体修改需求，例如：替换为暖色洞石台面与柔和窗影背景 / 移除多余杂物 / 调整光影氛围], strictly preserving the primary subject identity, shape, proportions, label typography, and core material textures. Match realistic contact shadows, ambient color bounce, and crisp commercial studio finish.',
  },
  {
    id: 'tool-video-i2v',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视创作',
    title: '首帧生成视频',
    description: '从你的参考图片开始生成动态视频',
    model: 'seedance-2.5',
    recommendedModels: ['kling-4.0', 'veo-3.1', 'minimax-h3'],
    cover_url: '/showcase-media/video-poster.webp',
    tags: ['首帧生视频', '图生视频', '运镜控制'],
    parameters: {
      videoTask: 'i2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      nativeAudio: false,
    },
    prompt:
      'Start smoothly from the uploaded first frame image and animate [主体动作与场景变化，例如：微风轻拂发丝与衣角，人物自然回头微笑，海面波光轻柔起伏]. Keep subject appearance, outfit, lighting direction, and environment consistent throughout. Execute a steady cinematic slow dolly-in camera movement with natural physics and 24fps motion blur.',
  },
  {
    id: 'tool-audio-tts',
    builtin: true,
    published: true,
    mode: 'audio',
    category: '语音配音',
    title: '语音合成',
    description: '输入文本与音色指令，生成自然人声',
    model: 'gpt-4o-mini-tts',
    recommendedModels: ['gpt-audio-1.5', 'tts-1-hd', 'tts-1'],
    cover_url: '/showcase-media/audio-poster.webp',
    tags: ['语音合成', 'TTS', '人声配音'],
    parameters: {
      voice: 'nova',
      audioFormat: 'mp3',
      speed: 1,
      instructions:
        'Warm, clear, natural studio voice with balanced pacing and crisp articulation.',
    },
    prompt:
      '欢迎使用智能语音合成工作台。输入你的脚本内容，选择合适的音色、语速与输出格式，即可在数秒内生成清晰自然的棚拍级人声配音。',
  },
]

export const BUILTIN_CREATION_PRESETS: CreationCatalogItem[] = [
  // ── 首批 20 项：覆盖全部 4 模态与 9 分类，相邻封面不重复 ──
  {
    id: 'builtin-product-ad',
    builtin: true,
    featured: true,
    published: true,
    mode: 'image',
    category: '电商产品',
    title: '商品创意广告图',
    description:
      '商业级光影构图与质感表达，自动预留标题排版空间，适用于首屏主图与投放广告。',
    model: 'gpt-image-2.6-sunburst',
    recommendedModels: [
      'gpt-image-2.6-flare',
      'gpt-image-2.5',
      'seedream-5.5',
      'nano-banana-2',
      'flux-3-klein',
    ],
    cover_url: '/creation-covers/commerce-skin.jpg',
    tags: ['商品主图', '商业广告', '质感棚拍'],
    workspaceToolPath: '/ecommerce',
    workspaceToolLabel: '电商主图工作台',
    parameters: {
      imageTask: 'generate',
      aspectRatio: '1:1',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'High-end commercial product advertising photography for [商品名称/品类], centered-left hero composition with clean generous negative space on the upper-right for headline copy. Sculptural natural side lighting highlighting brushed metallic and matte textures, resting on a warm travertine stone pedestal with subtle water droplets and soft caustic reflections. Ultra-crisp focus, editorial luxury campaign aesthetic, 8k studio finish.',
  },
  {
    id: 'builtin-virtual-tryon',
    builtin: true,
    featured: true,
    published: true,
    mode: 'image',
    category: '人像时尚',
    title: '模特换装与穿搭实拍',
    description:
      '锁定服装面料纹理、剪裁版型与印花细节，快速输出电商真实上身穿搭效果。',
    model: 'nano-banana-2',
    recommendedModels: ['gpt-image-2.6-sunburst', 'seedream-5.5'],
    cover_url: '/creation-covers/tryon.jpg',
    tags: ['虚拟换装', '服饰实拍', '电商转化'],
    workspaceToolPath: '/ecommerce/tryon',
    workspaceToolLabel: '模特换装工具',
    parameters: {
      imageTask: 'edit',
      aspectRatio: '3:4',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Full-body fashion lookbook editorial photograph of a confident model wearing [服装款式与面料描述], strictly preserving exact garment tailoring, fabric weave, stitching, and print details. Soft natural daylight in a minimalist architectural courtyard, candid relaxed stride, natural skin texture, shallow depth of field, commercial e-commerce lifestyle photography.',
  },
  {
    id: 'builtin-image-to-video-fast',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视创作',
    title: '图片一键生成视频',
    description: '上传一张静态图片，自动延展出自然流畅的动态运镜视频。',
    model: 'seedance-2.5',
    recommendedModels: ['kling-4.0', 'veo-3.1', 'minimax-h3'],
    cover_url: '/creation-covers/forest-glide.jpg',
    tags: ['图生视频', '动态延展', '影视短片'],
    parameters: {
      videoTask: 'i2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      nativeAudio: false,
    },
    prompt:
      'Transform the uploaded image into a fluid cinematic 5-second video clip with gentle atmospheric motion, subtle parallax depth, drifting morning mist, and steady gimbal forward camera glide. Keep original color palette, composition, and scene details faithful.',
  },
  {
    id: 'builtin-promo-poster',
    builtin: true,
    published: true,
    mode: 'image',
    category: '广告设计',
    title: '电商促销与新品海报',
    description:
      '支持版式层级规划与文字排版留白，快速制作活动大促、新品首发视觉海报。',
    model: 'gpt-image-2.6-sunburst',
    recommendedModels: ['seedream-5.5', 'nano-banana-2'],
    cover_url: '/creation-covers/poster.jpg',
    tags: ['促销海报', '版式设计', '品牌推广'],
    workspaceToolPath: '/tools/poster',
    workspaceToolLabel: 'AI 海报复刻',
    parameters: {
      imageTask: 'generate',
      aspectRatio: '3:4',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Modern commercial promotional poster layout featuring [核心产品或活动主题] as the lower-center focal subject, bold Swiss typographic grid composition with generous top margin for headline hierarchy. High-contrast warm ivory and obsidian studio backdrop with subtle geometric glass light accents, premium brand campaign aesthetic.',
  },
  {
    id: 'builtin-bg-changer',
    builtin: true,
    published: true,
    mode: 'image',
    category: '图片编辑',
    title: '智能换背景',
    description: '精准保留前景主体轮廓，一键替换为自然协调的新场景背景。',
    model: 'gpt-image-2.6-flare',
    recommendedModels: ['nano-banana-2', 'seedream-5.5'],
    cover_url: '/creation-covers/scene.jpg',
    tags: ['换背景', '光影匹配', '图片编辑'],
    workspaceToolPath: '/ecommerce/scene',
    workspaceToolLabel: '商品场景替换',
    parameters: {
      imageTask: 'edit',
      aspectRatio: '4:3',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Keep the main subject from the uploaded image completely unchanged in shape, texture, and typography, and seamlessly replace the background with [新背景场景，如： sunlit coastal limestone steps overlooking the blue sea]. Relight edges subtly with realistic ambient bounce and natural contact shadow.',
  },
  {
    id: 'builtin-product-video-ad',
    builtin: true,
    featured: true,
    published: true,
    mode: 'video',
    category: '电商产品',
    title: '产品高光广告短片',
    description:
      '围绕产品主体做弧线环绕运镜与材质扫光，将静态产品图一键升级为商业展示片。',
    model: 'kling-4.0',
    recommendedModels: ['seedance-2.5', 'veo-3.1', 'minimax-h3'],
    cover_url: '/creation-covers/commerce-bottle.jpg',
    tags: ['产品广告', '图生视频', '商业短片'],
    parameters: {
      videoTask: 'i2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      nativeAudio: false,
    },
    prompt:
      'Smooth slow-motion orbital camera arc around [商品名称], subtle warm specular light sweeping slowly across the glass and brushed metal surface, delicate mist droplets drifting in the dark luxury studio background, razor-sharp product silhouette kept intact.',
  },
  {
    id: 'builtin-art-stylize',
    builtin: true,
    published: true,
    mode: 'image',
    category: '动漫艺术',
    title: '3D 潮玩与盲盒手办质感',
    description:
      '将人物、宠物或品牌 IP 转化为磨砂软胶与半透明树脂风格的 3D 立体渲染形象。',
    model: 'seedream-5.5',
    recommendedModels: ['gpt-image-2.6-sunburst', 'nano-banana-2'],
    cover_url: '/creation-covers/render-3d.jpg',
    tags: ['3D 手办', 'IP 形象', 'C4D 渲染'],
    parameters: {
      imageTask: 'generate',
      aspectRatio: '1:1',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Cute collectible 3D designer vinyl toy figurine of [角色或宠物特征与配饰], smooth matte PVC and subtle translucent resin materials, clean studio softbox lighting, subtle pastel-cream backdrop, Octane render quality, charming rounded proportions, crisp edge highlights.',
  },
  {
    id: 'builtin-camera-angle',
    builtin: true,
    published: true,
    mode: 'image',
    category: '摄影镜头',
    title: '镜头视角切换',
    description: '同一画面自由切换俯拍、仰拍与侧逆光电影机位，拓展视觉叙事。',
    model: 'nano-banana-2',
    recommendedModels: ['gpt-image-2.6-sunburst', 'seedream-5.5'],
    cover_url: '/creation-covers/cinema-realism.jpg',
    tags: ['机位切换', '电影摄影', '视角重构'],
    parameters: {
      imageTask: 'edit',
      aspectRatio: '16:9',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Reframe the scene from the reference image into a [目标机位，如：low-angle wide cinematic street shot / overhead flat-lay perspective], keeping the exact architecture, lighting mood, clothing, and subject identity consistent while recalculating realistic perspective and depth of field.',
  },
  {
    id: 'builtin-white-studio-shot',
    builtin: true,
    published: true,
    mode: 'image',
    category: '电商产品',
    title: '商品白底棚拍主图',
    description:
      '三点柔光商业静物棚拍质感，轮廓清晰干净，适合平台白底首图与详情页拆解。',
    model: 'seedream-5.5',
    recommendedModels: ['gpt-image-2.6-sunburst', 'nano-banana-2'],
    cover_url: '/creation-covers/commerce-headphones.jpg',
    tags: ['白底棚拍', '电商主图', '静物精修'],
    workspaceToolPath: '/ecommerce',
    workspaceToolLabel: '电商棚拍主图',
    parameters: {
      imageTask: 'generate',
      aspectRatio: '1:1',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Clean commercial studio packshot of [商品名称与材质] on a seamless pure warm-white infinity backdrop (#FAFAFA), three-point diffused softbox lighting creating crisp specular edge highlights and subtle natural contact shadow beneath the product. Zero props, razor-sharp material fidelity, centered balanced composition.',
  },
  {
    id: 'builtin-social-thumb',
    builtin: true,
    published: true,
    mode: 'image',
    category: '广告设计',
    title: '社媒与视频封面',
    description:
      '高辨识度构图与杂志级光线，为社媒帖子、专栏与视频制作吸睛封面。',
    model: 'gpt-image-2.6-sunburst',
    recommendedModels: ['seedream-5.5', 'nano-banana-2'],
    cover_url: '/showcase-media/image.webp',
    tags: ['社媒封面', '视觉排版', '品牌内容'],
    parameters: {
      imageTask: 'generate',
      aspectRatio: '4:5',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Editorial lifestyle cover photograph for [主题或产品内容], warm natural window light across a textured plaster wall and travertine table with clean generous negative space on the left for bold title typography. Serene minimalist composition, tactile botanical and glass accents, magazine-quality color grading.',
  },
  {
    id: 'builtin-animated-portrait',
    builtin: true,
    published: true,
    mode: 'video',
    category: '人像时尚',
    title: '人像动态写真',
    description: '让人像照片呈现自然的眼神流转、微风发丝与轻松呼吸感动态。',
    model: 'kling-4.0',
    recommendedModels: ['seedance-2.5', 'veo-3.1', 'minimax-h3'],
    cover_url: '/showcase-media/video-poster.webp',
    tags: ['人像动态', '图生视频', '时尚氛围'],
    parameters: {
      videoTask: 'i2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      nativeAudio: false,
    },
    prompt:
      'Animate the portrait photograph naturally: soft coastal breeze gently moving hair and linen shirt, subject turning slowly toward the camera with a relaxed authentic smile, warm golden-hour rim light shimmering across the water behind, subtle handheld filmic motion.',
  },
  {
    id: 'builtin-multi-size-expand',
    builtin: true,
    published: true,
    mode: 'image',
    category: '图片编辑',
    title: '智能扩图与全渠道比例适配',
    description:
      '保持中心画面不变，自然向外延展场景，一键适配横屏、竖屏与方形投放位。',
    model: 'nano-banana-2',
    recommendedModels: ['gpt-image-2.6-sunburst', 'seedream-5.5'],
    cover_url: '/creation-covers/multi-size.jpg',
    tags: ['智能扩图', '比例适配', '画面延展'],
    workspaceToolPath: '/tools/multi-size',
    workspaceToolLabel: '图片多尺寸工具',
    parameters: {
      imageTask: 'edit',
      aspectRatio: '16:9',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Outpaint and seamlessly extend the environment around the existing subject to fit a wide 16:9 composition, matching exact perspective, ambient lighting direction, depth of field, and natural architectural or landscape textures without altering the original central subject.',
  },
  {
    id: 'builtin-character-sheet',
    builtin: true,
    published: true,
    mode: 'image',
    category: '动漫艺术',
    title: '角色三视图定妆设定卡',
    description:
      '一次性产出正面、侧面、背面一致性全身设定，适合短漫剧与游戏角色锁定。',
    model: 'nano-banana-2',
    recommendedModels: ['seedream-5.5', 'gpt-image-2.6-sunburst'],
    cover_url: '/creation-covers/anime-cel.jpg',
    tags: ['三视图', '角色设定', '一致性'],
    workspaceToolPath: '/drama',
    workspaceToolLabel: '短漫剧角色设定',
    parameters: {
      imageTask: 'generate',
      aspectRatio: '16:9',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Clean character turnaround reference sheet showing front view, side profile, and back view of [角色外貌、年龄、发型与服装细节], arranged neatly side-by-side on a neutral light warm-gray studio background. Consistent proportions, outfit seams, color palette, and accessories across all three views, crisp cel-shaded anime concept art, zero text labels.',
  },
  {
    id: 'builtin-social-cover',
    builtin: true,
    published: true,
    mode: 'image',
    category: '图片编辑',
    title: '爆款风格复刻与视觉改图',
    description:
      '保留参考图的商业光影与构图情绪，快速替换为你的产品主体或视觉元素。',
    model: 'gpt-image-2.6-flare',
    recommendedModels: ['nano-banana-2', 'seedream-5.5'],
    cover_url: '/creation-covers/viral.jpg',
    tags: ['视觉复刻', '图生图', '风格迁移'],
    workspaceToolPath: '/ecommerce/viral',
    workspaceToolLabel: '电商爆款复刻',
    parameters: {
      imageTask: 'edit',
      aspectRatio: '3:4',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Recreate the dramatic lighting, color grading, and dynamic studio composition of the reference artwork while seamlessly replacing the central subject with [新主体描述]. Keep crisp material textures, natural reflections, and balanced visual hierarchy with clean negative space.',
  },
  {
    id: 'builtin-story-short-film',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视创作',
    title: '霓虹都市剧情短片',
    description:
      '自带情绪氛围与音画同步节奏，适合赛博夜景、悬疑短漫剧与叙事片段生成。',
    model: 'minimax-h3',
    recommendedModels: ['seedance-2.5', 'kling-4.0', 'veo-3.1'],
    cover_url: '/creation-covers/drama-night.jpg',
    tags: ['剧情短片', '音画同步', '夜景氛围'],
    workspaceToolPath: '/drama',
    workspaceToolLabel: '短漫剧工坊',
    parameters: {
      videoTask: 't2v',
      aspectRatio: '9:16',
      resolution: '720p',
      duration: 6,
      nativeAudio: true,
    },
    prompt:
      'Moody rain-slicked neon city alley at night, a lone trench-coat detective turns slowly under glowing amber streetlights as soft rain ripples in foreground puddles, shallow anamorphic lens bokeh, cinematic atmospheric soundscape.',
  },
  {
    id: 'builtin-storyboard-video',
    builtin: true,
    published: true,
    mode: 'video',
    category: '摄影镜头',
    title: '分镜走位与运镜控制',
    description:
      '结合运镜轨迹与景别变化，精准调度推拉摇移节奏，适合导演级可控镜头生成。',
    model: 'veo-3.1',
    recommendedModels: ['seedance-2.5', 'kling-4.0'],
    cover_url: '/creation-covers/storyboard-draft.jpg',
    tags: ['运镜控制', '分镜短片', '导演调度'],
    workspaceToolPath: '/tools/storyboard-draft',
    workspaceToolLabel: '分镜草稿工具',
    parameters: {
      videoTask: 't2v',
      aspectRatio: '16:9',
      resolution: '720p',
      duration: 5,
      cameraFixed: false,
    },
    prompt:
      'Follow the storyboard framing precisely: start from a medium wide establishing shot of [核心场景与人物], execute a smooth dolly-in transition toward an expressive close-up while subtle ambient lighting shifts gently, 24fps natural cinema motion.',
  },
  {
    id: 'builtin-brand-kv',
    builtin: true,
    published: true,
    mode: 'image',
    category: '广告设计',
    title: '品牌主视觉 KV 概念设计',
    description:
      '构建富有戏剧张力与雕塑质感的品牌大片级主视觉，适用于官网头图与发布会。',
    model: 'gpt-image-2.6-sunburst',
    recommendedModels: ['seedream-5.5', 'flux-3-klein', 'nano-banana-2'],
    cover_url: '/creation-covers/product-bottle.jpg',
    tags: ['品牌 KV', '主视觉', '极简美学'],
    parameters: {
      imageTask: 'generate',
      aspectRatio: '16:9',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Minimalist luxury brand key visual artwork representing [品牌名称或核心概念], sculptural smoked glass monoliths interacting with warm amber and obsidian light reflections in serene architectural space. Crisp studio rim lighting, subtle atmospheric depth, clean uncluttered focal hierarchy suitable for hero web banner, 8k editorial photography.',
  },
  {
    id: 'builtin-ambient-timelapse',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视创作',
    title: '自然风光延时与氛围壁纸',
    description:
      '云海流动、山脊光影渐变与宁静节奏，适合动态背景、官网视觉和冥想内容。',
    model: 'seedance-2.5',
    recommendedModels: ['veo-3.1', 'kling-4.0'],
    cover_url: '/creation-covers/landscape-mist.jpg',
    tags: ['风光延时', '动态背景', '光影流动'],
    parameters: {
      videoTask: 't2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      cameraFixed: true,
    },
    prompt:
      'Locked tripod atmospheric time-lapse of alpine mountain peaks emerging above slow-flowing sea of clouds at twilight, warm amber horizon light gradually shifting to deep indigo dusk, serene natural motion, ultra-clean 4k texture.',
  },

  // ── 展开项（21–36） ──
  {
    id: 'builtin-product-scene-swap',
    builtin: true,
    published: true,
    mode: 'image',
    category: '电商产品',
    title: '商品真实使用场景融图',
    description:
      '保持商品外观不变，将产品自然融入桌面、厨房、露营等高转化生活场景。',
    model: 'gpt-image-2.6-flare',
    recommendedModels: ['nano-banana-2', 'seedream-5.5'],
    cover_url: '/creation-covers/scene.jpg',
    tags: ['场景替换', '光影融图', '生活方式'],
    workspaceToolPath: '/ecommerce/scene',
    workspaceToolLabel: '商品场景替换',
    parameters: {
      imageTask: 'edit',
      aspectRatio: '4:3',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Place [商品名称] naturally onto a sunlit minimalist oak kitchen countertop or outdoor morning camp table, preserving the product shape, label typography, and material finish identically. Warm morning window light casting realistic soft shadows and ambient color bounce onto the product surface, candid lifestyle photography, 50mm f/2.0.',
  },
  {
    id: 'builtin-product-multi-angle',
    builtin: true,
    published: true,
    mode: 'image',
    category: '电商产品',
    title: '商品多角度展示',
    description: '基于单张商品图延展出正面、侧面与细节特写等多机位电商展示图。',
    model: 'seedream-5.5',
    recommendedModels: ['gpt-image-2.6-sunburst', 'nano-banana-2'],
    cover_url: '/creation-covers/commerce-bottle.jpg',
    tags: ['多角度', '商品详情', '一致质感'],
    parameters: {
      imageTask: 'edit',
      aspectRatio: '4:5',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Generate a clean commercial studio angle showing [商品名称] from a three-quarter rear and close-up side perspective, strictly preserving the exact silhouette, matte color, cap geometry, and material finish of the reference product on a seamless neutral studio sweep.',
  },
  {
    id: 'builtin-ai-headshot',
    builtin: true,
    published: true,
    mode: 'image',
    category: '人像时尚',
    title: 'AI 职业写真',
    description:
      '柔和棚拍布光与自然神态，快速生成适合简历、官网团队页与社交主页的形象照。',
    model: 'nano-banana-2',
    recommendedModels: ['gpt-image-2.6-sunburst', 'seedream-5.5'],
    cover_url: '/creation-covers/tryon.jpg',
    tags: ['职业写真', '形象照', '棚拍人像'],
    parameters: {
      imageTask: 'generate',
      aspectRatio: '3:4',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Polished studio headshot portrait of a poised professional wearing a tailored warm-beige linen blazer over an ivory silk top, natural relaxed expression, soft diffused window light against a subtly textured warm-gray plaster backdrop, crisp eyes, realistic skin texture, 85mm f/2.2 lens.',
  },
  {
    id: 'builtin-cinematic-video',
    builtin: true,
    featured: true,
    published: true,
    mode: 'video',
    category: '影视创作',
    title: '电影感运镜短片',
    description:
      '平滑推进、穿林跟踪与自然光影呼吸感，适合氛围片头、情绪短片与背景视觉。',
    model: 'seedance-2.5',
    recommendedModels: ['veo-3.1', 'kling-4.0', 'minimax-h3'],
    cover_url: '/creation-covers/forest-glide.jpg',
    tags: ['电影运镜', '文生视频', '氛围大片'],
    parameters: {
      videoTask: 't2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      nativeAudio: true,
    },
    prompt:
      'Cinematic wide anamorphic tracking shot gliding slowly forward through a misty ancient pine forest at dawn, golden volumetric sunbeams filtering gently through soft morning fog, subtle wind rustling leaves in slow motion, rich filmic contrast, steady gimbal camera movement.',
  },
  {
    id: 'builtin-frame-transition',
    builtin: true,
    published: true,
    mode: 'video',
    category: '摄影镜头',
    title: '首尾帧无缝转场镜头',
    description:
      '精准锚定起始画面与终点构图，实现场景日夜变换或一镜到底视觉转场。',
    model: 'seedance-2.5',
    recommendedModels: ['kling-4.0', 'veo-3.1'],
    cover_url: '/creation-covers/cinema-realism.jpg',
    tags: ['首尾帧', '一镜到底', '转场特效'],
    parameters: {
      videoTask: 'i2v',
      aspectRatio: '16:9',
      resolution: '1080p',
      duration: 5,
      nativeAudio: false,
    },
    prompt:
      'Seamless single-take cinematic transition from the opening composition to the ending frame, camera pushing smoothly through warm golden interior light into crisp twilight atmosphere while preserving spatial continuity and natural motion physics.',
  },
  {
    id: 'builtin-storybook-art',
    builtin: true,
    published: true,
    mode: 'image',
    category: '动漫艺术',
    title: '插画与绘本场景',
    description:
      '温暖细腻的几何构成与艺术笔触，适合绘本插画、装饰画与品牌专栏配图。',
    model: 'gpt-image-2.6-sunburst',
    recommendedModels: ['seedream-5.5', 'nano-banana-2'],
    cover_url: '/creation-covers/poster.jpg',
    tags: ['插画艺术', '几何绘本', '温暖配色'],
    parameters: {
      imageTask: 'generate',
      aspectRatio: '4:5',
      quality: 'high',
      imageCount: 1,
    },
    prompt:
      'Warm mid-century editorial illustration artwork featuring [插画主题或故事情节], harmonious terracotta, cobalt blue, ochre, and cream geometric shapes with subtle matte paper grain texture, clean balanced composition ideal for storybook spread or framed art print.',
  },
]

export function findBuiltinCreationPreset(
  id: string
): CreationCatalogItem | undefined {
  return (
    CREATION_TOOL_PRESETS.find((item) => item.id === id) ??
    BUILTIN_CREATION_PRESETS.find((item) => item.id === id)
  )
}

export function mergeCreationCatalog(
  published: CreationPreset[]
): CreationCatalogItem[] {
  const seenIds = new Set(published.map((item) => item.id))
  return [
    ...published.map((item): CreationCatalogItem => ({
      ...item,
      builtin: false,
    })),
    ...BUILTIN_CREATION_PRESETS.filter((item) => !seenIds.has(item.id)),
  ]
}
