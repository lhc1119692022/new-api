import type { CreationCatalogItem, CreationPreset } from './presets'

export const BUILTIN_CREATION_PRESETS: CreationCatalogItem[] = [
  // ── 1. 电商与产品视觉 (image) ──
  {
    id: 'builtin-product-ad',
    builtin: true,
    featured: true,
    published: true,
    mode: 'image',
    category: '电商与产品视觉',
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
    category: '电商与产品视觉',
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
    id: 'builtin-white-studio-shot',
    builtin: true,
    published: true,
    mode: 'image',
    category: '电商与产品视觉',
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
    id: 'builtin-product-scene-swap',
    builtin: true,
    published: true,
    mode: 'image',
    category: '电商与产品视觉',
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
    id: 'builtin-promo-poster',
    builtin: true,
    published: true,
    mode: 'image',
    category: '电商与产品视觉',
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

  // ── 2. 创意设计与人像 (image) ──
  {
    id: 'builtin-brand-kv',
    builtin: true,
    published: true,
    mode: 'image',
    category: '创意设计与人像',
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
    id: 'builtin-character-sheet',
    builtin: true,
    published: true,
    mode: 'image',
    category: '创意设计与人像',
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
    category: '创意设计与人像',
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
    id: 'builtin-multi-size-expand',
    builtin: true,
    published: true,
    mode: 'image',
    category: '创意设计与人像',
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
    id: 'builtin-art-stylize',
    builtin: true,
    published: true,
    mode: 'image',
    category: '创意设计与人像',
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

  // ── 3. 影视与视频创作 (video) ──
  {
    id: 'builtin-cinematic-video',
    builtin: true,
    featured: true,
    published: true,
    mode: 'video',
    category: '影视与视频创作',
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
    id: 'builtin-product-video-ad',
    builtin: true,
    featured: true,
    published: true,
    mode: 'video',
    category: '影视与视频创作',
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
    id: 'builtin-frame-transition',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视与视频创作',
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
    id: 'builtin-storyboard-video',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视与视频创作',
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
    id: 'builtin-story-short-film',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视与视频创作',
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
    id: 'builtin-ambient-timelapse',
    builtin: true,
    published: true,
    mode: 'video',
    category: '影视与视频创作',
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

  // ── 4. 文本与深度推理 (chat) ──
  {
    id: 'builtin-deep-reasoning-arch',
    builtin: true,
    featured: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '系统架构与深度推理评审',
    description:
      '拆解复杂业务边界、高并发瓶颈、容灾方案与技术选型权衡，给出可执行落地清单。',
    model: 'gpt-6.2-sol',
    recommendedModels: [
      'claude-opus-5.5',
      'gemini-4-neon',
      'deepseek-v4.1-flash',
    ],
    cover_url: '/creation-covers/text-grid.svg',
    tags: ['深度推理', '架构设计', '技术评审'],
    parameters: {
      reasoning_effort: 'high',
      temperature: 0.2,
    },
    prompt:
      '请担任资深系统架构师，围绕以下需求进行深度架构评审：\n1. 核心目标与约束：[填写业务场景、预计 QPS、延迟与成本约束]\n2. 请按以下结构输出：\n- 关键瓶颈与边界假设（指出潜在单点、数据一致性与并发竞争风险）\n- 推荐技术方案与备选方案对比（含组件职责、接口契约与存储选型）\n- 失败退化、限流与回滚策略\n- 分阶段最小可行落地路径与验收指标',
  },
  {
    id: 'builtin-marketing-copy',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '爆款营销文案与卖点提炼',
    description:
      '从产品参数反推用户痛点与情绪价值，一次输出多风格标题钩子与转化文案。',
    model: 'claude-opus-5.5',
    recommendedModels: ['gpt-6.2-sol', 'gemini-4-hydrogen'],
    cover_url: '/creation-covers/text-structure.svg',
    tags: ['营销文案', '卖点提炼', '多平台适配'],
    parameters: {
      temperature: 0.7,
    },
    prompt:
      '请担任资深品牌转化文案策划，为以下产品撰写高转化推广文案：\n- 产品名称与核心参数：[填写产品信息]\n- 目标人群与核心使用场景：[填写人群画像]\n\n请输出：\n1. 3 组不同切入点的黄金标题钩子（痛点共鸣 / 反常识对比 / 结果承诺）\n2. 3 个「功能特性 → 真实体感 → 生活获益」的 F-A-B 卖点段落\n3. 分别适配小红书图文、短视频口播前 5 秒和官网详情首屏的精简版本',
  },
  {
    id: 'builtin-short-drama-script',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '短漫剧剧本与分场大纲',
    description:
      '设计前 3 秒强情绪钩子、人物冲突与反转节奏，自动拆解为可直接生图的分镜表。',
    model: 'claude-opus-5.5',
    recommendedModels: ['gpt-6.2-sol', 'gemini-4-neon'],
    cover_url: '/creation-covers/text-grid.svg',
    tags: ['短漫剧', '剧本分场', '分镜表'],
    workspaceToolPath: '/drama',
    workspaceToolLabel: '短漫剧创作工坊',
    parameters: {
      temperature: 0.75,
    },
    prompt:
      '请把下面这个故事灵感改写成一集 60 秒高张力短漫剧脚本：\n- 故事梗概与设定：[填写故事创意、核心角色与题材类型]\n\n请按以下格式输出：\n1. 核心看点与前 3 秒开篇悬念钩子\n2. 角色小传与视觉一致性特征锚点（外貌、服饰、神态）\n3. 6~8 个连续分镜表：包含「景别与运镜、画面视觉描述（可直接用于文生图）、人物动作与对白、音效/BGM 提示、结尾反转悬念」',
  },
  {
    id: 'builtin-code-review-perf',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '代码审查与性能重构顾问',
    description:
      '定位并发竞态、内存泄漏、慢查询与逻辑漏洞，附带可直接落地的最小修改方案。',
    model: 'gpt-6.2-sol',
    recommendedModels: ['claude-opus-5.5', 'deepseek-v4.1-flash'],
    cover_url: '/creation-covers/text-structure.svg',
    tags: ['代码审查', '性能优化', 'Bug 定位'],
    parameters: {
      reasoning_effort: 'high',
      temperature: 0.1,
    },
    prompt:
      '请以严格的高级工程师视角审查以下代码片段：\n```text\n[在此粘贴你的代码与运行上下文 / 报错信息]\n```\n请按优先级列出：\n1. 阻塞性缺陷（空指针、并发竞态、资源未释放、越权/注入隐患）\n2. 性能与可维护性问题（多余分配、N+1 查询、复杂度瓶颈）\n3. 重构后的完整参考实现与关键单元测试用例建议',
  },
  {
    id: 'builtin-research-brief',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '长文研报结构化提炼',
    description:
      '将长篇行业报告、论文或会议纪要压缩为高密度的决策结论、数据依据与行动项。',
    model: 'gemini-4-neon',
    recommendedModels: ['gpt-6.2-sol', 'claude-opus-5.5'],
    cover_url: '/creation-covers/text-grid.svg',
    tags: ['研报总结', '结构化笔记', '决策简报'],
    parameters: {
      temperature: 0.3,
    },
    prompt:
      '请帮我将下方资料提炼成一页纸高管决策简报：\n[粘贴文章、会议记录或研究资料全文]\n\n输出要求：\n- 一句话核心结论（不超过 40 字）\n- 3~5 条关键事实与量化依据（严格忠于原文，不得编造数字）\n- 被容易忽略的风险点或反向观点\n- 明确责任方与优先级的下一步行动清单',
  },
  {
    id: 'builtin-ecommerce-detail-copy',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '电商详情页逐屏文案策划',
    description:
      '逐屏规划首屏 KV、核心卖点、材质拆解与规格对比结构，方便直接投入排版。',
    model: 'gpt-6.2-sol',
    recommendedModels: ['claude-opus-5.5', 'gemini-4-hydrogen'],
    cover_url: '/creation-covers/text-structure.svg',
    tags: ['详情页', '电商文案', '信息架构'],
    workspaceToolPath: '/ecommerce/detail',
    workspaceToolLabel: '商品详情页编排',
    parameters: {
      temperature: 0.5,
    },
    prompt:
      '请为以下商品设计一套 8 屏高转化电商详情页结构与逐屏文案：\n- 商品名、核心材质与价格定位：[填写商品资料]\n- 目标受众最关心的 3 个问题：[填写痛点]\n\n请逐屏输出：屏序主题、版式建议（深色/浅色/对比表）、主标题（不超过 10 字）、副标题、卖点短句及对应配图拍摄提示。',
  },
  {
    id: 'builtin-localization-polish',
    builtin: true,
    published: true,
    mode: 'chat',
    category: '文本与深度推理',
    title: '多语言地道本地化润色',
    description:
      '消除翻译腔，按目标市场母语语境重构产品 UI、出海营销与商务邮件表达。',
    model: 'claude-opus-5.5',
    recommendedModels: ['gpt-6.2-sol', 'gemini-4-hydrogen'],
    cover_url: '/creation-covers/text-grid.svg',
    tags: ['本地化', '出海文案', '商务英语'],
    parameters: {
      temperature: 0.4,
    },
    prompt:
      '请将以下内容本地化改写为地道自然的[目标语言，如美式英语 / 日语]：\n- 原文：[粘贴需要翻译或润色的内容]\n- 使用场景与语气偏好：[如 SaaS 产品界面 / 独立站官网 / 正式商务邮件]\n\n请提供：\n1. 最地道的一版最终稿（确保长度适配 UI 或阅读习惯）\n2. 一版更简洁有力的替代方案\n3. 针对关键文化/术语取舍的简短说明',
  },

  // ── 5. 音频与语音创作 (audio) ──
  {
    id: 'builtin-brand-voiceover',
    builtin: true,
    featured: true,
    published: true,
    mode: 'audio',
    category: '音频与语音创作',
    title: '品牌宣传与口播配音',
    description:
      '清晰沉稳、富有呼吸感与品牌信任度的商业级旁白，适合产品发布与宣传片配音。',
    model: 'gpt-4o-mini-tts',
    recommendedModels: ['gpt-audio-1.5', 'tts-1-hd', 'tts-1'],
    cover_url: '/creation-covers/audio-waves.svg',
    tags: ['品牌旁白', '宣传片配音', '自然人声'],
    parameters: {
      voice: 'nova',
      audioFormat: 'mp3',
      speed: 1,
      instructions:
        'Warm, confident, modern brand narrator tone with crisp articulation and measured studio pacing.',
    },
    prompt:
      '欢迎来到全新的智能创作时代。无需繁琐的配置切换，只需一把密钥与自然语言，让灵感从文字、画面到有声影像即刻流淌。现在就开始你的第一次创作。',
  },
  {
    id: 'builtin-podcast-intro',
    builtin: true,
    published: true,
    mode: 'audio',
    category: '音频与语音创作',
    title: '科技播客开场与片头导语',
    description:
      '亲切自然且极具谈话感的广播级人声，适用于播客节目开场、周报导读与专栏摘要。',
    model: 'gpt-4o-mini-tts',
    recommendedModels: ['gpt-audio-1.5', 'tts-1-hd', 'tts-1'],
    cover_url: '/creation-covers/audio-resonance.svg',
    tags: ['播客配音', '节目导语', '谈话感'],
    parameters: {
      voice: 'cedar',
      audioFormat: 'mp3',
      speed: 1.05,
      instructions:
        'Conversational, engaging podcast host style with natural warmth, light enthusiasm, and clear pauses between topics.',
    },
    prompt:
      '大家好，欢迎收听本期的「前沿生产力观察」。今天我们不聊空洞的概念，直接拆解三个正在改变独立开发者和内容团队工作流的真实工具。准备好了吗？我们马上开始。',
  },
  {
    id: 'builtin-audiobook-drama',
    builtin: true,
    published: true,
    mode: 'audio',
    category: '音频与语音创作',
    title: '有声故事与短剧旁白演绎',
    description:
      '富有戏剧张力、情绪起伏与叙事停顿的剧情声音，适合短漫剧独白与有声小说。',
    model: 'gpt-4o-mini-tts',
    recommendedModels: ['gpt-audio-1.5', 'tts-1-hd', 'tts-1'],
    cover_url: '/creation-covers/audio-waves.svg',
    tags: ['剧情独白', '有声书', '短剧配音'],
    parameters: {
      voice: 'ash',
      audioFormat: 'mp3',
      speed: 0.95,
      instructions:
        'Cinematic, slightly gravelly narrative voice with deliberate dramatic pauses and atmospheric tension.',
    },
    prompt:
      '午夜两点，雨点打在旧窗框上。他翻开桌角那本早已泛黄的琴谱，却在最后一页的空白处，看见了一行墨迹未干的字——“明天不要上台。”',
  },
  {
    id: 'builtin-product-launch-narration',
    builtin: true,
    published: true,
    mode: 'audio',
    category: '音频与语音创作',
    title: '双语教程与产品演示讲解',
    description:
      '咬字精准、节奏明快的教学讲解声线，适合功能演示录屏、开发者文档导览与客服语音。',
    model: 'gpt-4o-mini-tts',
    recommendedModels: ['gpt-audio-1.5', 'tts-1-hd', 'tts-1'],
    cover_url: '/creation-covers/audio-resonance.svg',
    tags: ['产品演示', '教学讲解', '双语语音'],
    parameters: {
      voice: 'marin',
      audioFormat: 'mp3',
      speed: 1,
      instructions:
        'Clear, friendly, articulate product specialist voice, steady pacing for step-by-step walkthrough.',
    },
    prompt:
      'Step one: select a curated scene template or type your own prompt. Step two: compare parameters in Playground, or send the entire brief straight into Workspace for multi-step production.',
  },
  {
    id: 'builtin-calm-meditation',
    builtin: true,
    published: true,
    mode: 'audio',
    category: '音频与语音创作',
    title: '舒缓正念引导与睡眠旁白',
    description:
      '轻柔平缓、低语速且带有安抚呼吸停顿的放松人声，适合正念练习与夜间伴听。',
    model: 'gpt-4o-mini-tts',
    recommendedModels: ['gpt-audio-1.5', 'tts-1-hd', 'tts-1'],
    cover_url: '/creation-covers/audio-waves.svg',
    tags: ['正念引导', '舒缓人声', '慢节奏'],
    parameters: {
      voice: 'sage',
      audioFormat: 'mp3',
      speed: 0.85,
      instructions:
        'Soft, unhurried, deeply calming mindfulness guide voice with gentle breath pauses.',
    },
    prompt:
      '现在，慢慢把注意力收回当下的呼吸。深吸一口气，感受肩膀随着呼气一点点放松下来。不需要急着回答任何问题，只需静静停留在这几秒钟的宁静里。',
  },
]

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
