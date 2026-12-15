import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from 'vitest'

test('UI entry points use styled controls while type imports and shared wrappers remain available', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  const directory = mkdtempSync(join(tmpdir(), 'magirouter-ui-lint-'))
  const files = {
    'features/account/menu.tsx': "export { Menu } from '@base-ui/react/menu'",
    'routes/settings.tsx': "export { Dialog } from '@base-ui/react/dialog'",
    'components/layout/portrait.tsx':
      "export { Avatar } from '@base-ui/react/avatar'",
    'features/account/trigger.tsx':
      "export { Button } from '@/components/ui/button'",
    'features/account/types.tsx':
      "export type { Menu } from '@base-ui/react/menu'",
    'components/user-avatar.tsx':
      "export { Avatar } from '@/components/ui/avatar'",
  }
  try {
    // Overrides match paths relative to the config file.
    const config = JSON.parse(
      readFileSync(join(root, '.oxlintrc.json'), 'utf8')
    )
    for (const plugin of config.jsPlugins) {
      plugin.specifier = resolve(root, plugin.specifier)
    }
    writeFileSync(join(directory, '.oxlintrc.json'), JSON.stringify(config))
    for (const [name, source] of Object.entries(files)) {
      const path = join(directory, 'src', name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, source)
    }
    const result = spawnSync(
      process.execPath,
      [
        join(root, 'node_modules/oxlint/bin/oxlint'),
        '-c',
        '.oxlintrc.json',
        '--format',
        'json',
        'src',
      ],
      { cwd: directory, encoding: 'utf8' }
    )
    expect(result.status, result.stderr).toBe(1)
    const { diagnostics } = JSON.parse(result.stdout) as {
      diagnostics: { filename: string; code: string; severity: string }[]
    }
    const errors = diagnostics.filter((item) => item.severity === 'error')
    expect(errors.map((item) => basename(item.filename)).sort()).toEqual([
      'menu.tsx',
      'portrait.tsx',
      'settings.tsx',
    ])
    for (const error of errors) {
      expect(error.code).toContain('no-restricted-imports')
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
