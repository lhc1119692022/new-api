const DEFAULT_MEDIA_CDN_BASE_URL = 'https://media.magirouter.com'

export const MEDIA_CDN_BASE_URL = (
  import.meta.env.VITE_MEDIA_CDN_BASE_URL || DEFAULT_MEDIA_CDN_BASE_URL
)
  .trim()
  .replace(/\/+$/, '')

export function siteMediaUrl(path: string): string {
  return `${MEDIA_CDN_BASE_URL}/v1/${path.replace(/^\/+/, '')}`
}
