# 三站组件与验收入口

先按任务的站点查已有实现，再用[交互细则](patterns.md)解决缺失状态。这里记录站点现有约定。跨站有差异的名称、字号和数值分别保留在对应列，避免把一站的 CSS 直接引进另一站。

## 相同用途怎样取值

表中省略自定义属性的 `--` 前缀。每次在组件实际挂载的位置查计算样式，尤其是弹到 `body` 下的内容。

| 角色 | MagiRouter | MagiStudio | MagiCanva |
| --- | --- | --- | --- |
| 页面或工作底 | `background`，公开页另有 `bg-page` 别名 | `bg-page` | `background` 和 `canvas-grid` 分别控制画布与点阵 |
| 面板与悬浮内容 | `card`、`popover`、`menu-surface` | `bg-elevated`、`shadow-md` / `shadow-lg` | `card`、`card-foreground`、菜单或工具条专用外壳 |
| 次级面与高亮 | `muted`、`accent`、`sidebar-accent` | `bg-subtle`、`bg-cream`、`bg-hover` | `muted`、`accent` |
| 文字 | `foreground`、`muted-foreground`，公开页 `ink-strong` / `ink-body` / `ink-muted` | `ink-strong`、`ink-body`、`ink-muted` | `foreground`、`muted-foreground` |
| 边界与焦点 | `border`、`input`、`ring`、`hairline` | `divider-color`、`border-subtle`、`border-strong`、`ink-strong` | `border`、`input`、`ring` |
| 主操作 | `primary` 与 `primary-foreground`，公开页 `btn-primary-bg` / `btn-primary-fg` | `btn-primary-bg` 与 `btn-primary-fg` | `primary` 与 `primary-foreground`，选中与连接沿用画布色 |
| 状态 | `StatusBadge`、`destructive` 等 | `status-ok`、`status-warn`、`status-info` 与对应弱底，账户危险项 `.is-danger` | `destructive`、节点类别与连接状态语义 |
| 字体入口 | `font-body`，默认 Inter Variable、Public Sans 与中文回退 | Outfit Variable、Public Sans Variable 与系统回退 | `font-sans` 系统字体栈 |

普通页默认底色在 Router 和 Studio 为 `#FDFCFC` / `#0C0A09`。Canva 的编辑底色是 `oklch(96% 0 0)` / `oklch(15.5% 0.004 285)`。三站的同名变量可能承担不同任务，例如 Canva 的 `primary` 还用于强调画布选择。上表用于找到本站现有实现。通用菜单的局部需求应在对应组件内处理，避免通过全局变量影响编辑器。

## MagiRouter

在 `MagiRouter/new-api/` 读取 `AGENTS.md`、`web/AGENTS.md`、`.agents/skills/shadcn-ui/SKILL.md`。下列路径相对 `web/src/`。从 `main.tsx` 和 `styles/index.css` 追踪 `theme.css`、`theme-presets.css`、`magirouter.css`、`elevenlabs-spec.css` 的加载顺序。保留非默认主题、字体偏好与局部深色区。

| 场景 | 先读与复用 | 样式及状态 |
| --- | --- | --- |
| 公开页、控制台 | `components/layout/` 下的 `PublicHeader`、`AppSidebar`、`NavGroup`、`SectionPageLayout` 与原页面插槽 | 侧栏项高 32，图标 16。工作页标题 `.console-h1` 28/36 · 400。原页面决定顶栏、公告、标题断行和滚动 |
| 账户 | `components/layout/components/header-account-menu.tsx`、`mobile-drawer.tsx`、`components/user-avatar.tsx` | 桌面账户层宽 272、圆角 12、内距 4，长名称和邮箱可换行。480 及以下检验抽屉。余额与充值使用原分组 |
| 头像 | `UserAvatar`、`hooks/use-user-display.ts`、`lib/avatar.ts` | 显示名去空白后回退用户名，最多两个词取首字，空名 `?`。`nav` / `sm` 24，默认 32，`mobile` 36，`profile` 56。`.user-portrait` 用 `assets/magi-portrait.webp` 加深色底托，`masked` 仅显示灰底 `•`，同时遮蔽旁边标识 |
| 选择与操作 | `components/ui/` 下的 `select`、`combobox`、`dropdown-menu`，`components/multi-select.tsx`，`components/data-table/` 中的 `DataTableRowActionMenu` | 控制台常规字段高 32 起，圆角 10。普通菜单圆角 16，行高 32 起、圆角 8。触发器 `render` 复用 `Button`，危险项走 `variant="destructive"` |
| 设置与弹窗 | `components/ui/titled-card.tsx`、`card.tsx`，`components/dialog.tsx`、`confirm-dialog.tsx`、`ui/sheet`，`styles/identity-settings.css` | 现有卡片标题 15、说明 12.5，账户卡 16 与 13。卡片圆角 16，底色与页面接近时靠 `--card-paper-edge` 的 1px 描边显出轮廓。最多一层卡片：独立模块、对象原本有卡的保留，原本没有面板的内容不加面板；卡片、弹窗、抽屉里的卡片自动去框，规则在 `styles/flat-surfaces.css`，分组用 `.flat-section`、`.flat-rows`、`.flat-grid`、`.flat-table`。卡片内不做头栏、底栏色带，不在同一内容上下各画一条线。确认、焦点、滚动由业务封装负责 |
| 数据与反馈 | `DataTablePage`、`DataTableToolbar`、`MobileCardList`、`LoadingState`、`EmptyState`、`ErrorState`、`StatusBadge` | 金额与数字沿用 `lib/currency`、`lib/format`，图表从 `lib/colors.ts` 与 `lib/use-chart-theme.ts` 取色。检查翻译、筛选、行操作和余额精度 |

先查业务封装、实际调用、`data-slot` 和主题覆盖。功能页、路由与布局里的常用无样式 Base UI 导入受 `web/.oxlintrc.json` 检查。动态类使用完整静态类名和 `cn()`。专用样式由实际使用方引入，弹出内容的样式挂到浮层本体。

涉及前端代码时，在 `web/` 运行 `bun run lint`、`bun check -b`、`bun run test <受影响路径>`。`components/ui/__tests__/` 有菜单、卡片和弹窗回归，`components/layout/components/__tests__/` 有账户和顶栏用例。主题切换另查 `context/__tests__/`。按仓库约定为可见行为变化补测试。

## MagiStudio

路径相对 `MagiStudio/src/`。主题、顶栏与 `.studio-item` 在 `index.css`。导航项最小 34，图标 16，间距 10，圆角 10，当前页由 `aria-current` 标记。

| 场景 | 先读与复用 | 样式及状态 |
| --- | --- | --- |
| 账户、通知 | `components/layout/HeaderAccountMenu.tsx`、`HeaderNoticeMenu.tsx`，`.studio-header-popover` | 外圆角 16，账户层最大宽度约 320、内距 8，行内距 8 × 10，圆角 10，过渡 120 ms。核对余额入口 22 与菜单 34 的首字、额度加载和访客态 |
| 设置选择器 | `components/common/SettingsSelect.tsx`、`pages/ModelSettingsPage.tsx` 与同名样式 | `.settings-field` 常规高 34。`.settings-options` 间隔 6，内距 5，圆角 12。模型用名称、可用性和勾选，单行至少 36。连接域名等有说明的选项可自然增高。`data-above` 上翻，`data-focused` 与 `aria-activedescendant` 表示活动项，`aria-selected` 与勾表示已选 |
| 设置与生成参数 | `components/common/SettingsModal.tsx`、`ModelParameterFields.tsx` 和同名样式，`ComposerCostBadge.tsx` | 复用实际模型参数提供的值、范围、单位、可用性。检查切换模型时选项、费用、禁用与错误显示 |
| 创作输入区 | `pages/HomePage.tsx`、`pages/HomeComposer.css`，`index.css` 中的 `.composer-box` | 多行壳圆角 16、内距 16 × 20，附件 36、圆角 8。`.home-modes` 底轨内距 4、按钮 36。检查 `aria-pressed`、光标、长文本、进行中和重试 |
| 素材 | `pages/AssetsLibraryPage.tsx` 与同名样式、`.quick-tool-card` | 看 `.asset-thumb`、`.asset-unavailable` 和 `.asset-types`。作品、附件和预览各用自身的取景与回退。检查真实素材的横竖图、透明图、加载、失败和触控操作 |

涉及代码时在仓库根目录查 `package.json`，使用 `npm run typecheck`、`npm run lint`、`npm run build`。同一选择器在设置页、弹窗中分别直达与跳转进入，确认样式加载顺序。

## MagiCanva

先读 `MagiCanva/AGENTS.md` 与 `docs/design-system.md`。以当前工程、实际渲染和本站规范为准。路径相对 `MagiCanva/web/src/`。主题和菜单样式在 `index.css`。下表记录现状，组件均位于 `canvas/components/`。

1. 从用户指定的控件开始。相同需求优先复用本地菜单、选择器或弹窗，按实际交互、宿主空间、主题和缩放适配。现有组件已覆盖需要时，直接复用。
2. 只修复明确缺口。例如导出菜单贴边被裁切，先查挂载层与可用空间。避免用全局改色、统一圆角、改变节点尺寸或套用主站卡片解决局部问题。
3. 节点外壳、图像取景、媒体控制、选中框、连接点、连线、网格和跟随工具条属于本站成熟设计。用户明确指定哪一项，就对照原组件处理该项。通用规范预览用独立控件说明共性，涉及专用样式时以真实工程截图为准。

| 场景 | 先读与复用 | 样式及状态 |
| --- | --- | --- |
| 导出格式 | `CanvasToolbar.tsx` 的导出格式菜单 | 触发器高 40，菜单与触发器间隔 6。选项为 JSON、导出 PNG、完整备份，已选项使用弱底、加粗和勾选。预览仅演示格式选择 |
| 添加、筛选、账户菜单 | `CanvasAddMenu.tsx`、`CanvasNodePanel.tsx`、`CanvasUserMenu.tsx` | `.cnote-menu-surface` 圆角 14、内距 6、1 px 边与柔影。`.cnote-menu-item` 至少 40，内距 8 × 12，图文距 10，圆角 10，字 12，选中 `data-active` 弱底配 600。访客入口和已登录头像分开验证 |
| 节点与工具条 | `CanvasToolbar.tsx`、`NodeHoverToolbar.tsx`，`canvas/toolbar-placement.ts` | `.cnote-toolbar-surface` 胶囊，图标动作 32，提供可访问名称和提示。单选与多选沿用各自工具条。核实缩放补偿和原锚点 |
| 浮层定位 | `CanvasAddMenu.tsx`、`canvas/node-menu-placement.ts` | 点击菜单按可用空间避让边缘，检查末行与子菜单。节点跟随工具条按选中对象定位，单独验收 |
| 生成与预览 | `CanvasAgentPanel.tsx`、`MediaLightboxModal.tsx` | 验证输入、附件、运行、失败、放大预览与键盘退出。视频悬停控件按原行为显示，移出后核对播放连续性 |

涉及画布定位或缩放时，用同一工程检查 50%、100%、200% 缩放和贴边操作。点阵节距 60 世界像素、直径 4，屏幕节距低于 20 才隐藏。检查 `lib/flow/node-dimensions.ts` 中的尺寸约定，避免样式触发保存几何变化。涉及桌面端时对照窗口拖动区、浏览器节点与 Web 端各自的产品约定。

涉及代码时在 `web/` 运行 `npm run test:canvas-release`。涉及画布交互或性能时结合 `npm run test:canvas-optimization` 和实际工程验收。

## 渲染检查

用浏览器打开真实入口，等待样式、字体和入场动画稳定。下面是放在 `MagiRouter/new-api/web/` 下的 Playwright 脚本中的调用方式。跨仓库用同一文件的实际路径。一次选择当前打开的一组，`site` 可取 `router`、`studio`、`canva`。原有 `page.evaluate(inspectUI, selectors)` 默认主站。

```js
import { inspectUI } from '../.agents/skills/magirouter-ui/scripts/inspect-ui.mjs'

const targets = {
  router: [
    '.nav-user-avatar [data-slot="avatar-fallback"]',
    '.header-account-popover',
    '.header-account-popover .nav-menu-item',
  ],
  studio: ['.settings-field', '.settings-options', '.settings-options [role="option"]'],
  canva: ['[data-canvas-add-menu]', '[data-canvas-add-menu] > .cnote-menu-item'],
}

// 例如打开 Studio 的设置选择器后
const site = 'studio'
await page.locator('.settings-options').waitFor()
const report = await page.evaluate(inspectUI, { site, selectors: targets[site] })
```

`issues` 提示缺失变量、未显示目标、疑似原生样式、模板头像、透明面、菜单尺寸、视口越界和祖先裁切。`samples` 返回实际文字样式、背景、尺寸、边线、阴影与当前状态。用选择器定位，避免在选择器里包含账户信息。报告只覆盖传入元素和当次渲染。图片是否成功加载、实际对比度、遮挡、触控和焦点返回需要额外检查。

| 场景 | 操作 | 通过条件 |
| --- | --- | --- |
| 结构边界 | 取同一数据、宽度和主题，比较修改前后 | 模块、对齐方式、入口、显隐条件和滚动关系符合原始页面与用户要求 |
| 冷启动与切换 | 清缓存直达，再从其他页面跳入，展开中切主题 | 字体、头像、表面在两条路径一致。主题预设与挂载到外层的菜单同步 |
| 宽窄与长内容 | 1280、390 各测浅深色，按实际断点补相邻宽度 | 可见操作可达，长名称、金额、单位与末项未裁切。画布按屏幕坐标测工具 |
| 选择状态 | 已选 A，悬停或键盘移到 B，Esc，再打开 | 高亮和已选可区分，取消后原值保留，焦点按组件机制归还 |
| 异常与回退 | 逐项模拟空数据、慢请求、失败、无权限、破图、隐私 | 保留已有提示与恢复入口，无样式丢失或示例头像回流 |
