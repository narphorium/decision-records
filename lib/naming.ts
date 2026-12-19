// Naming schemes: a filename pattern such as `ADR-{number:4}-{slug}.md`,
// read in both directions. Parsing tells which files in a folder are records
// and what number each holds; formatting names the next one.
//
// Tokens:
//   {number}    the record's number; {number:4} pads it to four digits
//   {slug}      the title in kebab case
//   {date}      the day it was written, YYYY-MM-DD
// Everything else in the pattern is matched literally.

export type NameToken = 'number' | 'slug' | 'date'

export type NamePattern = {
  source: string
  regex: RegExp
  tokens: readonly NameToken[]
  /** Zero-padding of `{number:N}`; 0 for an unpadded `{number}`. */
  numberWidth: number
  hasNumber: boolean
}

export type ParsedName = {
  number?: number
  slug?: string
  date?: string
}

const TOKEN = /\{(\w+)(?::(\d+))?\}/g

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function compileName(pattern: string): NamePattern {
  const tokens: NameToken[] = []
  let numberWidth = 0
  let regex = ''
  let last = 0
  for (const match of pattern.matchAll(TOKEN)) {
    const [whole, name, width] = match
    const at = match.index ?? 0
    regex += escapeRegex(pattern.slice(last, at))
    last = at + whole.length
    if (name !== 'number' && name !== 'slug' && name !== 'date') {
      throw new Error(`unknown token {${name}} in "${pattern}" (use {number}, {number:4}, {slug} or {date})`)
    }
    if (tokens.includes(name)) throw new Error(`{${name}} appears twice in "${pattern}"`)
    tokens.push(name)
    if (name === 'number') {
      numberWidth = width === undefined ? 0 : Number(width)
      regex += '(\\d+)'
    } else if (name === 'date') {
      regex += '(\\d{4}-\\d{2}-\\d{2})'
    } else {
      regex += '(.+?)'
    }
  }
  regex += escapeRegex(pattern.slice(last))
  if (!tokens.includes('number') && !tokens.includes('slug')) {
    throw new Error(`"${pattern}" needs {number} or {slug}, or two records could share a name`)
  }
  if (pattern.includes('/')) throw new Error(`"${pattern}" is a file name; put folders in "dir"`)
  return {
    source: pattern,
    regex: new RegExp(`^${regex}$`),
    tokens,
    numberWidth,
    hasNumber: tokens.includes('number'),
  }
}

export function parseName(pattern: NamePattern, filename: string): ParsedName | null {
  const match = pattern.regex.exec(filename)
  if (match === null) return null
  const parsed: ParsedName = {}
  pattern.tokens.forEach((token, i) => {
    const value = match[i + 1]
    if (value === undefined) return
    if (token === 'number') parsed.number = Number(value)
    else if (token === 'slug') parsed.slug = value
    else parsed.date = value
  })
  return parsed
}

export function padNumber(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

export function formatName(pattern: NamePattern, parts: Required<ParsedName>): string {
  return pattern.source.replace(TOKEN, (_whole, name: string) => {
    if (name === 'number') return padNumber(parts.number, pattern.numberWidth)
    if (name === 'date') return parts.date
    return parts.slug
  })
}

/** `Use VS Code's URI parts` → `use-vs-codes-uri-parts`. */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '')
}

/** The short name a record goes by in prose: `ADR-0042`. */
export function formatRef(label: string, number: number, width: number): string {
  return `${label}-${padNumber(number, width > 0 ? width : 4)}`
}

export function isoDate(ms: number): string {
  const day = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
}
