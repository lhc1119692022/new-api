// Pass directly to page.evaluate so the checks run in the rendered document.
export async function inspectUI(request = []) {
  const { site = 'router', selectors = [] } = Array.isArray(request)
    ? { selectors: request }
    : request
  await document.fonts.ready
  const root = document.documentElement
  const body = getComputedStyle(document.body)
  const issues = []
  const samples = []
  const tokens = {
    router: [
      '--background',
      '--foreground',
      '--primary',
      '--primary-foreground',
      '--card',
      '--popover',
      '--font-body',
      '--radius',
      '--rounded-card',
      '--menu-surface',
      '--menu-shadow',
      '--hairline',
    ],
    studio: [
      '--bg-page',
      '--bg-elevated',
      '--bg-cream',
      '--ink-strong',
      '--ink-body',
      '--ink-muted',
      '--border-subtle',
      '--btn-primary-bg',
      '--btn-primary-fg',
      '--shadow-md',
    ],
    canva: [
      '--background',
      '--foreground',
      '--card',
      '--muted',
      '--border',
      '--primary',
      '--ring',
      '--canvas-grid',
    ],
  }
  if (!Object.hasOwn(tokens, site)) {
    throw new Error('site 应为 router、studio 或 canva')
  }
  for (const token of tokens[site]) {
    if (!body.getPropertyValue(token).trim()) {
      issues.push(`缺少主题变量 ${token}`)
    }
  }
  const dark = root.classList.contains('dark')
  if (site === 'router' && dark !== (root.dataset.theme === 'dark')) {
    issues.push('html 的主题类和 data-theme 不一致')
  }
  if (root.scrollWidth > innerWidth + 1) {
    issues.push('页面横向溢出')
  }
  if (
    [...document.images].some((image) =>
      /\/avatars\/\d+\.\w+(?:[?#]|$)/i.test(image.currentSrc || image.src)
    )
  ) {
    issues.push('页面引用了模板头像')
  }

  const menus = new Set([
    'dropdown-menu-content',
    'dropdown-menu-sub-content',
    'context-menu-content',
    'context-menu-sub-content',
    'combobox-content',
    'select-content',
  ])
  const overlays = new Set([
    'popover-content',
    'sheet-content',
    'drawer-content',
    'dialog-content',
    'alert-dialog-content',
  ])
  const rows = {
    router: [
      '.nav-menu-item, [data-slot="dropdown-menu-item"], [data-slot="context-menu-item"], [data-slot="select-item"], [data-slot="combobox-item"]',
      32,
    ],
    studio: ['.settings-options [role="option"]', 36],
    canva: ['.cnote-menu-item', 40],
  }
  const [rowSelector, minimumHeight] = rows[site]
  const visibleOverlays = new Map()
  function isClear(css) {
    return (
      css.backgroundColor === 'rgba(0, 0, 0, 0)' &&
      css.backgroundImage === 'none'
    )
  }

  function checkAvatar(el, label) {
    const face = el.matches('[data-canvas-user-avatar="true"]')
      ? el.querySelector(':scope > span')
      : el
    if (
      !face ||
      (!face.textContent.trim() && !face.querySelector('svg, img'))
    ) {
      issues.push(`${label} 缺少头像内容`)
      return
    }
    const rect = face.getBoundingClientRect()
    const css = getComputedStyle(face)
    if (
      Math.abs(rect.width - rect.height) > 1 ||
      Number.parseFloat(css.borderRadius) === 0
    ) {
      issues.push(`${label} 头像比例或圆角异常`)
    }
    if (isClear(css)) {
      issues.push(`${label} 头像底色透明`)
    }
    if (face.matches('.user-portrait') && css.backgroundImage === 'none') {
      issues.push(`${label} 账户头像缺少品牌纹理`)
    }
    if (
      site === 'router' &&
      face.closest('.nav-user-avatar, .identity-hero') &&
      !face.matches('.user-portrait') &&
      face.textContent.trim() !== '•'
    ) {
      issues.push(`${label} 检查是否绕过 UserAvatar`)
    }
  }
  for (const selector of selectors) {
    const elements = [...document.querySelectorAll(selector)].filter((el) => {
      const rect = el.getBoundingClientRect()
      return (
        rect.width &&
        rect.height &&
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
    })
    if (!elements.length) {
      issues.push(`${selector} 未显示`)
    }
    for (const [index, el] of elements.entries()) {
      const css = getComputedStyle(el)
      const rect = el.getBoundingClientRect()
      const slot = el.getAttribute('data-slot')
      const menu =
        menus.has(slot) ||
        el.matches(
          '.header-account-popover, .studio-header-popover, .settings-options, .cnote-menu-surface'
        )
      const overlay = menu || overlays.has(slot)
      const surface =
        overlay || slot === 'card' || el.matches('.cnote-toolbar-surface')
      const label = `${selector} [${index + 1}]`
      const clear = isClear(css)
      if (clear && surface) {
        issues.push(`${label} 底色透明`)
      }
      if (css.color === css.backgroundColor && css.backgroundImage === 'none') {
        issues.push(`${label} 文字与底色相同`)
      }
      if (overlay) {
        if (
          rect.left < -1 ||
          rect.right > innerWidth + 1 ||
          rect.top < -1 ||
          rect.bottom > innerHeight + 1
        ) {
          issues.push(`${label} 浮层超出视口`)
        } else {
          visibleOverlays.set(el, label)
        }
        if (el.scrollWidth > el.clientWidth + 1) {
          issues.push(`${label} 浮层内容横向溢出`)
        }
      }
      if (menu && css.boxShadow === 'none' && css.borderWidth === '0px') {
        issues.push(`${label} 菜单缺少描边和投影`)
      }
      if (menu && Number.parseFloat(css.borderRadius) === 0) {
        issues.push(`${label} 检查菜单圆角与主题设置`)
      }
      if (el.matches(rowSelector) && rect.height < minimumHeight - 1) {
        issues.push(`${label} 选项实际高度小于 ${minimumHeight}px`)
      }
      if (
        site === 'router' &&
        el.matches('.console-h1') &&
        css.fontSize !== '28px'
      ) {
        issues.push(`${label} 控制台标题字号偏离 28px 基线`)
      }
      if (
        slot === 'avatar-fallback' ||
        el.matches(
          '.user-portrait, .studio-balance-avatar, .studio-account-avatar, [data-canvas-user-avatar="true"]:not([data-auth-state="guest"])'
        )
      ) {
        checkAvatar(el, label)
      }
      const nativeBorder =
        css.appearance === 'auto' &&
        ['inset', 'outset'].includes(css.borderStyle)
      const bareControl =
        clear &&
        css.padding === '0px' &&
        css.borderWidth === '0px' &&
        css.boxShadow === 'none' &&
        css.borderRadius === '0px' &&
        !el.querySelector('svg, img')
      if (
        el.matches('button, input, textarea, select') &&
        (nativeBorder || bareControl)
      ) {
        issues.push(`${label} 检查原生控件是否缺少样式`)
      }
      samples.push({
        selector,
        index: index + 1,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        color: css.color,
        background: css.backgroundColor,
        backdrop: css.backdropFilter,
        hasArtwork: css.backgroundImage !== 'none',
        font: css.fontFamily,
        fontSize: css.fontSize,
        weight: css.fontWeight,
        lineHeight: css.lineHeight,
        padding: css.padding,
        gap: css.gap,
        radius: css.borderRadius,
        border: css.borderWidth,
        shadow: css.boxShadow,
        outline: css.outline,
        state: {
          focusVisible: el.matches(':focus-visible'),
          hovered: el.matches(':hover'),
          highlighted: el.matches('[data-highlighted], [data-focused="true"]'),
          current: el.matches('[aria-current]:not([aria-current="false"])'),
          selected: el.matches(
            ':checked, [aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], [data-active="true"]'
          ),
          expanded: el.matches('[aria-expanded="true"]'),
          disabled: el.matches(
            ':disabled, [aria-disabled="true"], [data-disabled]'
          ),
          invalid: el.matches('[aria-invalid="true"]'),
          busy: el.matches('[aria-busy="true"]'),
        },
      })
    }
  }
  // The browser accounts for clipping ancestors, transforms and portalled menus.
  if (visibleOverlays.size) {
    await new Promise((resolve) => {
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const { target, intersectionRect, boundingClientRect } = entry
          if (
            intersectionRect.width + 1 < boundingClientRect.width ||
            intersectionRect.height + 1 < boundingClientRect.height
          ) {
            issues.push(`${visibleOverlays.get(target)} 浮层被上层容器裁切`)
          }
          observer.unobserve(target)
          visibleOverlays.delete(target)
        }
        if (!visibleOverlays.size) {
          observer.disconnect()
          resolve()
        }
      })
      for (const el of visibleOverlays.keys()) {
        observer.observe(el)
      }
    })
  }
  return {
    site,
    theme: dark || body.colorScheme === 'dark' ? 'dark' : 'light',
    viewport: [innerWidth, innerHeight],
    issues,
    samples,
  }
}
