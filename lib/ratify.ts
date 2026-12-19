// The ratify gate's decisions, apart from the hooks that act on them.
//
// Recording a decision is itself a decision, and it is the user's. A new
// record is written only after the user has answered the ratify question,
// and the answer sets its status: Accept → the kind's acceptStatus, Propose
// → its proposeStatus. The question may come from the agent (the
// record-decision skill asks it) or, when the agent skipped it, from the
// gate itself.

import type { Config, Kind } from './config.ts'
import { formatName, formatRef, slugify } from './naming.ts'
import { basename, dirname } from './paths.ts'
import { missingSections, type DecisionRecord } from './records.ts'

export const OPTION_ACCEPT = 'Accept'
export const OPTION_PROPOSE = 'Propose'
export const OPTION_REVISE = 'Revise'
export const OPTION_DECLINE = "Don't record"
export const RATIFY_OPTIONS = [OPTION_ACCEPT, OPTION_PROPOSE, OPTION_REVISE, OPTION_DECLINE] as const

export type NewRecord = {
  kind: Kind
  path: string
  file: string
  number: number | null
  ref: string
  title: string
  /** What an answered question is filed under: `adr:42`, or `adr:<slug>` without numbers. */
  key: string
}

export type Verdict =
  | { kind: 'accept' | 'propose'; status: string }
  | { kind: 'revise'; notes: string | null }
  | { kind: 'decline' }

function titleOf(content: string, fallbackSlug: string): string {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/, '')
  const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body)?.[1]
  return heading ?? fallbackSlug.replace(/-/g, ' ')
}

function stripRef(title: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return title.replace(new RegExp(`^(?:${escaped}[- ]?)?\\d+\\s*[:.)\\-–—]?\\s+`, 'i'), '').trim()
}

/** The kind a path is a record of, and what its name says. Null for any other file. */
export function matchNewRecord(config: Config, filePath: string, content: string): NewRecord | null {
  const dir = dirname(filePath)
  const file = basename(filePath)
  for (const kind of config.kinds) {
    if (kind.dirPath !== dir) continue
    const match = kind.pattern.regex.exec(file)
    if (match === null) continue
    const numberAt = kind.pattern.tokens.indexOf('number')
    const slugAt = kind.pattern.tokens.indexOf('slug')
    const number = numberAt < 0 ? null : Number(match[numberAt + 1])
    const slug = slugAt < 0 ? file.replace(/\.[^.]+$/, '') : (match[slugAt + 1] ?? '')
    const title = stripRef(titleOf(content, slug), kind.label)
    return {
      kind,
      path: filePath,
      file,
      number,
      ref: number === null ? file.replace(/\.[^.]+$/, '') : formatRef(kind.label, number, kind.pattern.numberWidth),
      title,
      key: number === null ? `${kind.id}:${slugify(title)}` : `${kind.id}:${number}`,
    }
  }
  return null
}

export function nextNumber(kind: Kind, records: readonly DecisionRecord[]): number {
  let highest = 0
  for (const record of records) {
    if (record.kindId === kind.id && record.number !== null) highest = Math.max(highest, record.number)
  }
  return highest + 1
}

/** Where the next record of a kind goes, and what it is called. */
export function planNewRecord(
  kind: Kind,
  title: string,
  records: readonly DecisionRecord[],
  today: string,
): { number: number | null; ref: string; file: string; path: string } {
  const number = kind.pattern.hasNumber ? nextNumber(kind, records) : null
  const file = formatName(kind.pattern, { number: number ?? 0, slug: slugify(title), date: today })
  return {
    number,
    ref: number === null ? file.replace(/\.[^.]+$/, '') : formatRef(kind.label, number, kind.pattern.numberWidth),
    file,
    path: `${kind.dirPath}/${file}`,
  }
}

/**
 * What is wrong with a new record before anyone is asked to ratify it: a
 * number another record already holds, or a template section left out.
 * Gaps in the numbering are allowed, since plans can reserve numbers ahead.
 */
export function checkNewRecord(
  record: NewRecord,
  records: readonly DecisionRecord[],
  content: string,
  template: string | null,
): string | null {
  if (record.number !== null) {
    const holder = records.find(
      one => one.kindId === record.kind.id && one.number === record.number && one.path !== record.path,
    )
    if (holder !== undefined) {
      const next = formatRef(record.kind.label, nextNumber(record.kind, records), record.kind.pattern.numberWidth)
      return `${record.ref} is already taken by ${holder.file}. Use the next free number, ${next}, and name the file to match.`
    }
  }
  if (record.kind.checkSections && template !== null) {
    const missing = missingSections(template, content)
    if (missing.length > 0) {
      return `${record.ref} leaves out the template's ${missing.map(one => `"## ${one}"`).join(', ')} section${missing.length === 1 ? '' : 's'}. Follow the ${record.kind.label} template: every "##" section it has, in its order.`
    }
  }
  return null
}

/** The question dialog's chip, which holds 12 characters. */
export function ratifyHeader(kind: Kind): string {
  return `Record ${kind.label}`.slice(0, 12)
}

export function fillQuestion(kind: Kind, ref: string, title: string): string {
  return kind.question.replace(/\{(ref|title|label|name)\}/g, (_whole, token: string) =>
    token === 'ref' ? ref : token === 'title' ? title : token === 'label' ? kind.label : kind.name,
  )
}

/**
 * Recognizes an answered ratify question of this kind, by its template or
 * by naming one of its references beside the word "record". Returns the key
 * the answer is filed under, or null.
 */
export function keyOfQuestion(kind: Kind, question: string): string | null {
  const parts = kind.question.split(/(\{(?:ref|title|label|name)\})/)
  const pattern = parts
    .map(part => {
      if (part === '{ref}') return '(?<ref>\\S+?)'
      if (part === '{title}') return '(?<title>.+?)'
      const literal = part === '{label}' ? kind.label : part === '{name}' ? kind.name : part
      return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    })
    .join('')
  const exact = new RegExp(`^\\s*${pattern}\\s*$`, 'i').exec(question)
  const label = kind.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (kind.pattern.hasNumber) {
    const ref = exact?.groups?.ref ?? (/\brecord\b/i.test(question) ? new RegExp(`\\b${label}-(\\d+)\\b`, 'i').exec(question)?.[0] : undefined)
    const number = ref === undefined ? undefined : /(\d+)/.exec(ref)?.[1]
    return number === undefined ? null : `${kind.id}:${Number(number)}`
  }
  const title = exact?.groups?.title
  return title === undefined ? null : `${kind.id}:${slugify(stripRef(title, kind.label))}`
}

export function readAnswer(kind: Kind, answer: string): Verdict {
  const said = answer.trim()
  if (said === OPTION_ACCEPT) return { kind: 'accept', status: kind.acceptStatus }
  if (said === OPTION_PROPOSE) return { kind: 'propose', status: kind.proposeStatus }
  if (said === OPTION_DECLINE) return { kind: 'decline' }
  if (said === OPTION_REVISE) return { kind: 'revise', notes: null }
  return { kind: 'revise', notes: said }
}

export function denialFor(record: NewRecord, verdict: Verdict): string {
  if (verdict.kind === 'decline') {
    return `The user chose not to record ${record.ref}. Do not write it; carry on without the record.`
  }
  if (verdict.kind === 'revise') {
    const notes = verdict.notes === null ? 'Ask what they want changed.' : `They said: "${verdict.notes}".`
    return `The user wants ${record.ref} revised before it is recorded. ${notes} Re-draft it, show the draft, and ask "${fillQuestion(record.kind, record.ref, record.title)}" again.`
  }
  return ''
}
