// Reading decision records: one Markdown file each, with optional YAML
// frontmatter, an `# H1` title and `##` sections. Status is read from the
// frontmatter's `status:` or, failing that, from a `## Status` section, the
// way adr-tools writes it.

import type { Kind } from './config.ts'
import { formatRef, parseName } from './naming.ts'
import { basename, dirname, fileUrl, join } from './paths.ts'

export type Section = { heading: string; body: string }

export type DecisionRecord = {
  kindId: string
  path: string
  file: string
  number: number | null
  /** `ADR-0042`, or the file's stem for a scheme without numbers. */
  ref: string
  slug: string
  title: string
  /** As written: `Accepted (superseded in part by ADR-0033)`. */
  status: string
  /** The first word of the status, for filtering: `Accepted`. */
  statusKey: string
  date: string
  frontmatter: Readonly<Record<string, string>>
  /** What sits between the title and the first `##` section. */
  intro: string
  sections: readonly Section[]
  text: string
  mtimeMs: number
}

type Frontmatter = { data: Record<string, string>; body: string; lines: string[] | null }

export function splitFrontmatter(text: string): Frontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (match === null) return { data: {}, body: text, lines: null }
  const lines = (match[1] ?? '').split(/\r?\n/)
  const data: Record<string, string> = {}
  for (const line of lines) {
    const field = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(line)
    if (field === null) continue
    data[field[1] as string] = unquote((field[2] ?? '').trim())
  }
  return { data, body: text.slice(match[0].length), lines }
}

function unquote(value: string): string {
  const quoted = /^(["'])(.*)\1$/.exec(value)
  return quoted === null ? value : (quoted[2] ?? '')
}

/** The `## ` headings of a document, outside code fences, in order. */
export function headingsOf(markdown: string): string[] {
  return splitSections(markdown).sections.map(section => section.heading)
}

function splitSections(body: string): { head: string; sections: Section[] } {
  const sections: Section[] = []
  const head: string[] = []
  let current: { heading: string; lines: string[] } | null = null
  let fence: string | null = null
  for (const line of body.split(/\r?\n/)) {
    const fenceMark = /^\s*(```+|~~~+)/.exec(line)?.[1]
    if (fenceMark !== undefined) {
      if (fence === null) fence = fenceMark
      else if (fenceMark.startsWith(fence)) fence = null
    }
    const heading = fence === null ? /^##[ \t]+(.+?)[ \t#]*$/.exec(line) : null
    if (heading !== null) {
      if (current !== null) sections.push({ heading: current.heading, body: current.lines.join('\n').trim() })
      current = { heading: (heading[1] as string).trim(), lines: [] }
    } else if (current !== null) current.lines.push(line)
    else head.push(line)
  }
  if (current !== null) sections.push({ heading: current.heading, body: current.lines.join('\n').trim() })
  return { head: head.join('\n'), sections }
}

function stripRefPrefix(title: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return title.replace(new RegExp(`^(?:${escaped}[- ]?)?\\d+\\s*[:.)\\-–—]?\\s+`, 'i'), '').trim()
}

function humanize(slug: string): string {
  const words = slug.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function statusFromSection(sections: readonly Section[]): string {
  const section = sections.find(one => one.heading.toLowerCase() === 'status')
  const line = section?.body.split(/\r?\n/).find(one => one.trim() !== '')
  return line === undefined ? '' : line.replace(/[*_`]/g, '').trim()
}

/** Reads one record; null when the file name does not follow the kind's scheme. */
export function parseRecord(kind: Kind, path: string, text: string, mtimeMs: number): DecisionRecord | null {
  const file = basename(path)
  const name = parseName(kind.pattern, file)
  if (name === null) return null
  const { data, body } = splitFrontmatter(text)
  const titleMatch = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body)
  const afterTitle = titleMatch === null ? body : body.slice((titleMatch.index ?? 0) + titleMatch[0].length)
  const { head, sections } = splitSections(afterTitle)
  const stem = file.replace(/\.[^.]+$/, '')
  const slug = name.slug ?? stem
  const rawTitle = data.title ?? titleMatch?.[1] ?? humanize(slug)
  const status = (data.status ?? statusFromSection(sections)).trim()
  return {
    kindId: kind.id,
    path,
    file,
    number: name.number ?? null,
    ref: name.number === undefined ? stem : formatRef(kind.label, name.number, kind.pattern.numberWidth),
    slug,
    title: stripRefPrefix(rawTitle, kind.label) || humanize(slug),
    status,
    statusKey: /^[A-Za-z]+/.exec(status)?.[0] ?? '',
    date: data.date ?? name.date ?? /^date:\s*(\S+)/im.exec(body)?.[1] ?? '',
    frontmatter: data,
    intro: head.trim(),
    sections,
    text,
    mtimeMs,
  }
}

/**
 * Writes `status` into a record: the frontmatter's `status:` line, a new
 * one in an existing frontmatter block, or the first line of `## Status`.
 * A record with none of the three is left as it is.
 */
export function setStatus(text: string, status: string): { text: string; isChanged: boolean } {
  const front = /^(---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(text)
  if (front !== null) {
    const inner = front[2] ?? ''
    const next = /^status:.*$/m.test(inner)
      ? inner.replace(/^status:.*$/m, `status: ${status}`)
      : `${inner}\nstatus: ${status}`
    return { text: `${front[1]}${next}${front[3]}${text.slice(front[0].length)}`, isChanged: next !== inner }
  }
  const section = /^##[ \t]+Status[ \t]*\r?\n(\s*\r?\n)*([^\r\n]*)/im.exec(text)
  if (section !== null) {
    const line = section[2] ?? ''
    const start = (section.index ?? 0) + section[0].length - line.length
    return { text: text.slice(0, start) + status + text.slice(start + line.length), isChanged: line !== status }
  }
  return { text, isChanged: false }
}

/** The template's `##` sections the record leaves out, compared without case. */
export function missingSections(template: string, record: string): string[] {
  const have = new Set(headingsOf(splitFrontmatter(record).body).map(h => h.toLowerCase()))
  return headingsOf(splitFrontmatter(template).body)
    .filter(heading => !heading.includes('{'))
    .filter(heading => !have.has(heading.toLowerCase()))
}

/** Fills a template's `{title}`, `{date}`, `{ref}`, `{number}` and `{status}`; leaves other braces alone. */
export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(title|date|ref|number|status)\}/g, (whole, name: string) => values[name] ?? whole)
}

/** Finds the record a wikilink or a relative link names. */
export function resolveLink(
  target: string,
  fromDir: string,
  records: readonly DecisionRecord[],
): DecisionRecord | undefined {
  const clean = decodeURIComponent(target.replace(/#.*$/, '')).trim()
  if (clean === '') return undefined
  if (clean.endsWith('.md') && !clean.includes('://')) {
    const path = clean.startsWith('/') ? clean : join(fromDir, clean)
    const byPath = records.find(one => one.path === path)
    if (byPath !== undefined) return byPath
  }
  const stem = basename(clean).replace(/\.md$/, '').toLowerCase()
  return (
    records.find(one => one.file.replace(/\.md$/, '').toLowerCase() === stem) ??
    records.find(one => one.ref.toLowerCase() === stem)
  )
}

/**
 * Turns links between records into `file:` links a pane can follow:
 * `[[ADR-0056-title|label]]` and `[label](ADR-0056-title.md)`. A wikilink to
 * something that is not a record becomes its label as plain text.
 */
export function linkRecords(
  markdown: string,
  from: DecisionRecord,
  records: readonly DecisionRecord[],
): { text: string; targets: Map<string, DecisionRecord> } {
  const targets = new Map<string, DecisionRecord>()
  const fromDir = dirname(from.path)
  const link = (label: string, record: DecisionRecord) => {
    const href = fileUrl(record.path)
    targets.set(href, record)
    return `[${label.replace(/[[\]]/g, '')}](${href})`
  }
  // `\|` is how a wikilink inside a Markdown table escapes its pipe.
  const withWiki = markdown.replace(/\[\[([^\]|]+?)\\?(?:\|([^\]]*))?\]\]/g, (_whole, target: string, label?: string) => {
    const record = resolveLink(target, fromDir, records)
    const shown = label?.trim() || target.replace(/#.*$/, '').trim()
    return record === undefined ? shown : link(shown, record)
  })
  const text = withWiki.replace(/\[([^\]]+)\]\(([^)\s]+\.md(?:#[^)\s]*)?)\)/g, (whole, label: string, href: string) => {
    if (/^[a-z]+:/i.test(href)) return whole
    const record = resolveLink(href, fromDir, records)
    return record === undefined ? whole : link(label, record)
  })
  return { text, targets }
}
