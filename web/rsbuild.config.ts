import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig, loadEnv } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'
import { tanstackRouter } from '@tanstack/router-plugin/rspack'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ envMode }) => {
  const env = loadEnv({ mode: envMode, prefixes: ['VITE_'] })
  const serverUrl =
    process.env.VITE_REACT_APP_SERVER_URL ||
    env.rawPublicVars.VITE_REACT_APP_SERVER_URL ||
    'http://localhost:3000'

  // Only the local Go gateway needs a separate Agent proxy. A configured
  // remote gateway already routes /api/agent/ for its own accounts.
  const agentUrl =
    process.env.VITE_LOCAL_AGENT_SERVICE_URL ||
    env.rawPublicVars.VITE_LOCAL_AGENT_SERVICE_URL ||
    (/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):3000\/?$/i.test(serverUrl)
      ? 'http://127.0.0.1:3100'
      : serverUrl)

  const isProd = envMode === 'production'
  const isLowMemory = !isProd && process.env.RSBUILD_LOW_MEMORY === '1'
  const devProxy = Object.fromEntries(
    (['/api', '/v1', '/mj', '/pg'] as const).map((key) => [
      key,
      { target: serverUrl, changeOrigin: true },
    ])
  ) as Record<string, { target: string; changeOrigin: boolean }>

  return {
    plugins: [pluginReact(), pluginTailwindcss({ optimize: false })],
    // Rsbuild 2: replaces deprecated `performance.chunkSplit` (RSPack 2 aligned)
    splitChunks: {
      preset: 'default',
      cacheGroups: {
        'vendor-react': {
          test: /node_modules[\\/](react|react-dom)[\\/]/,
          name: 'vendor-react',
          chunks: 'all',
          priority: 0,
          enforce: true,
        },
        'vendor-ui-primitives': {
          test: /node_modules[\\/](@base-ui|@radix-ui)[\\/]/,
          name: 'vendor-ui-primitives',
          chunks: 'all',
          priority: 0,
          enforce: true,
        },
        'vendor-tanstack': {
          test: /node_modules[\\/]@tanstack[\\/]/,
          name: 'vendor-tanstack',
          chunks: 'all',
          priority: 0,
          enforce: true,
        },
      },
    },
    source: {
      entry: {
        index: './src/main.tsx',
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    html: {
      template: './index.html',
      // Served under a MagiRouter-only filename so browsers never reuse a
      // favicon cached from the upstream `/favicon.ico` URL.
      favicon: './public/favicon-mr.ico',
    },
    server: {
      host: '0.0.0.0',
      strictPort: false,
      proxy: {
        '/api/agent/': { target: agentUrl, changeOrigin: true },
        ...devProxy,
      },
    },
    output: {
      // Production optimizations
      minify: isProd,
      target: 'web',
      distPath: {
        root: 'dist',
      },
      ...(isLowMemory ? { sourceMap: false } : {}),
      // Rely on Rsbuild default legalComments ("linked" → per-chunk *.LICENSE.txt) in all modes.
      // Do not set "none" in production: that strips minifier-preserved third-party notices and
      // extracted license files, which some distributions require for open-source compliance.
    },
    performance: {
      // Remove console in production
      removeConsole: isProd ? ['log'] : false,
      buildCache: false,
    },
    tools: {
      rspack: {
        watchOptions: {
          ignored:
            /[\\/](?:node_modules|dist|\.git|\.vitest-cache|local-state)[\\/]/,
        },
        plugins: [
          tanstackRouter({
            target: 'react',
            // Dev: avoid per-route async chunks (reduces white flash on navigation + faster HMR feedback).
            // Prod or low-memory dev: keep route-based code splitting so lazyCompilation only builds visited routes.
            autoCodeSplitting: isProd || isLowMemory,
          }),
        ],
      },
    },
  }
})
