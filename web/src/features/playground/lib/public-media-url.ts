/** Kolors 和 Omni Edit 只允许域名；端口与根路径查询串仅后者接受。 */
export function isPublicMediaLink(
  raw: unknown,
  protocol: 'kolors' | 'omni-edit'
): raw is string {
  if (typeof raw !== 'string') return false
  const match =
    /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::(\d{1,5}))?([/?][^\s\\#]*)?$/i.exec(
      raw
    )
  if (!match || /\.(?:local|localhost|internal)$/i.test(match[1])) return false
  const [, host, port, path] = match
  if (protocol === 'kolors' && (port || path?.startsWith('?'))) return false
  if (port && (Number(port) < 1 || Number(port) > 65535)) return false
  for (const char of raw) {
    const code = char.charCodeAt(0)
    if (code < 32 || code === 127) return false
  }
  return host
    .split('.')
    .every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        !label.startsWith('-') &&
        !label.endsWith('-')
    )
}
