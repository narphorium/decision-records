// Path helpers for a hooks module, which has no Node `path`. POSIX
// separators only: Claude Code's tools hand absolute POSIX paths on macOS
// and Linux, and a Windows path is compared as written.

export function isAbsolute(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)
}

/** Collapses `//`, `.` and `..` segments; keeps a leading `/`. */
export function normalize(path: string): string {
  const isRooted = path.startsWith('/')
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else if (!isRooted) out.push('..')
      continue
    }
    out.push(part)
  }
  const joined = out.join('/')
  return isRooted ? `/${joined}` : joined || '.'
}

export function join(...parts: readonly string[]): string {
  return normalize(parts.filter(part => part !== '').join('/'))
}

export function dirname(path: string): string {
  const cut = path.lastIndexOf('/')
  if (cut < 0) return '.'
  if (cut === 0) return '/'
  return path.slice(0, cut)
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * Resolves a configured path: `~/` against the home directory, an absolute
 * path as written, anything else against `base`.
 */
export function resolvePath(path: string, base: string, home: string | undefined): string {
  if (path === '~' || path.startsWith('~/')) {
    if (home === undefined) throw new Error(`cannot expand ${path}: HOME is not set`)
    return join(home, path.slice(1))
  }
  if (isAbsolute(path)) return normalize(path)
  return join(base, path)
}

/** A `file:` URL for an absolute path, as a Markdown link writes it. */
export function fileUrl(path: string): string {
  return `file://${encodeURI(path)}`
}
