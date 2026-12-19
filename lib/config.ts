// What kinds of decision record a project keeps, where, and under which
// names. With no config file the project keeps one kind, ADRs, in
// `docs/adr` as `ADR-0001-some-title.md`.
//
// The first file found wins, whole:
//   <project>/.claude/decision-records.json
//   ~/.claude/decision-records.json
//   the built-in default
//
// A kind whose id is `adr` starts from the built-in ADR kind, so a config
// that only moves the folder is `{ "kinds": [{ "id": "adr", "dir": "decisions" }] }`.
// A config without `kinds` keeps the built-in ADR kind; `recall` tunes the
// lookup of related decisions while the user is designing.

import { compileName, type NamePattern } from './naming.ts'
import { join, resolvePath } from './paths.ts'

export type KindConfig = {
  /** Short key: `adr`. Used by the search tool's `kind` and the pane's filter. */
  id: string
  /** What one record is called in a reference: `ADR` → `ADR-0042`. */
  label: string
  /** The long name: `Architecture Decision Record`. */
  name: string
  /** When to write this kind rather than another. Read by Claude. */
  description: string
  /** The folder the records live in, relative to the project root, `~/`, or absolute. */
  dir: string
  /** The naming scheme. See naming.ts for the tokens. */
  filename: string
  /** A Markdown template, relative to the config file, absolute, or `builtin:<name>` for `templates/<name>.md`. */
  template: string | null
  /** The statuses a record may hold, in the order the pane's filter lists them. */
  statuses: readonly string[]
  /** The status a record is written with when the user answers Accept. */
  acceptStatus: string
  /** The status a record is written with when the user answers Propose. */
  proposeStatus: string
  /** The ratify question. Tokens: {ref}, {title}, {label}, {name}. */
  question: string
  /** Hold a new record's write until the user ratifies it. */
  ratify: boolean
  /** Refuse a new record that leaves out one of the template's `##` sections. */
  checkSections: boolean
}

export type Kind = KindConfig & {
  dirPath: string
  templatePath: string | null
  pattern: NamePattern
}

export type RecallConfig = {
  /** `auto`: look up related decisions when the user seems to be designing. `off`: never. */
  mode: 'auto' | 'off'
  /** The model that judges whether the user is designing, and which records matter. */
  model: string
  /** How many records to hand Claude at most, per prompt. */
  max: number
}

export const DEFAULT_RECALL: RecallConfig = { mode: 'auto', model: 'haiku', max: 5 }

export type Config = {
  kinds: readonly Kind[]
  recall: RecallConfig
  /** The config file the kinds came from, or `built-in defaults`. */
  source: string
  /** What was wrong with the config file; each problem's kind or field was skipped. */
  problems: readonly string[]
}

export type ConfigContext = {
  root: string
  home: string | undefined
  pluginRoot: string
}

export const BUILTIN_SOURCE = 'built-in defaults'

export const BUILTIN_ADR: KindConfig = {
  id: 'adr',
  label: 'ADR',
  name: 'Architecture Decision Record',
  description:
    'A technical choice made under constraints: what was decided, why, the alternatives rejected, and what it costs.',
  dir: 'docs/adr',
  filename: 'ADR-{number:4}-{slug}.md',
  template: 'builtin:adr',
  statuses: ['Proposed', 'Accepted', 'Rejected', 'Deprecated', 'Superseded'],
  acceptStatus: 'Accepted',
  proposeStatus: 'Proposed',
  question: 'Record {ref}: {title}?',
  ratify: true,
  checkSections: true,
}

const GENERIC_DEFAULTS: Omit<KindConfig, 'id' | 'label' | 'name' | 'dir' | 'filename'> = {
  description: '',
  template: null,
  statuses: BUILTIN_ADR.statuses,
  acceptStatus: BUILTIN_ADR.acceptStatus,
  proposeStatus: BUILTIN_ADR.proposeStatus,
  question: BUILTIN_ADR.question,
  ratify: true,
  checkSections: true,
}

export function configLocations(ctx: ConfigContext): string[] {
  const places = [join(ctx.root, '.claude', 'decision-records.json')]
  if (ctx.home !== undefined) places.push(join(ctx.home, '.claude', 'decision-records.json'))
  return places
}

// Drops line and block comments outside strings, so a config can explain itself.
export function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const nextCh = text[i + 1]
    if (inString) {
      out += ch
      if (ch === '\\') {
        out += nextCh ?? ''
        i++
      } else if (ch === '"') inString = false
    } else if (ch === '"') {
      inString = true
      out += ch
    } else if (ch === '/' && nextCh === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (ch === '/' && nextCh === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
    } else out += ch
  }
  return out
}

type Raw = Record<string, unknown>

function pick<T>(raw: Raw, field: string, isType: (v: unknown) => v is T, fallback: T, where: string, problems: string[]): T {
  if (!(field in raw)) return fallback
  const value = raw[field]
  if (isType(value)) return value
  problems.push(`${where}: "${field}" has the wrong type; using ${JSON.stringify(fallback)}`)
  return fallback
}

const isString = (v: unknown): v is string => typeof v === 'string'
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString) && v.length > 0
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string'

function readKind(raw: unknown, index: number, problems: string[]): KindConfig | null {
  const where = `kinds[${index}]`
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    problems.push(`${where} is not an object; skipped`)
    return null
  }
  const entry = raw as Raw
  const id = entry.id
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) {
    problems.push(`${where}: "id" must be lowercase letters, digits, - or _; skipped`)
    return null
  }
  const isBuiltin = id === BUILTIN_ADR.id
  if (!isBuiltin && typeof entry.dir !== 'string') {
    problems.push(`${where} (${id}): "dir" is required; skipped`)
    return null
  }
  const label = pick(entry, 'label', isString, isBuiltin ? BUILTIN_ADR.label : id.toUpperCase(), where, problems)
  const base: KindConfig = isBuiltin
    ? BUILTIN_ADR
    : {
        ...GENERIC_DEFAULTS,
        id,
        label,
        name: label,
        dir: '',
        filename: `${label}-{number:4}-{slug}.md`,
      }
  return {
    id,
    label,
    name: pick(entry, 'name', isString, base.name, where, problems),
    description: pick(entry, 'description', isString, base.description, where, problems),
    dir: pick(entry, 'dir', isString, base.dir, where, problems),
    filename: pick(entry, 'filename', isString, base.filename, where, problems),
    template: pick(entry, 'template', isNullableString, base.template, where, problems),
    statuses: pick(entry, 'statuses', isStrings, base.statuses, where, problems),
    acceptStatus: pick(entry, 'acceptStatus', isString, base.acceptStatus, where, problems),
    proposeStatus: pick(entry, 'proposeStatus', isString, base.proposeStatus, where, problems),
    question: pick(entry, 'question', isString, base.question, where, problems),
    ratify: pick(entry, 'ratify', isBool, base.ratify, where, problems),
    checkSections: pick(entry, 'checkSections', isBool, base.checkSections, where, problems),
  }
}

function resolveKind(kind: KindConfig, configDir: string, ctx: ConfigContext, problems: string[]): Kind | null {
  let pattern: NamePattern
  try {
    pattern = compileName(kind.filename)
  } catch (err) {
    problems.push(`${kind.id}: ${(err as Error).message}; skipped`)
    return null
  }
  try {
    const templatePath =
      kind.template === null
        ? null
        : kind.template.startsWith('builtin:')
          ? join(ctx.pluginRoot, 'templates', `${kind.template.slice('builtin:'.length)}.md`)
          : resolvePath(kind.template, configDir, ctx.home)
    return { ...kind, dirPath: resolvePath(kind.dir, ctx.root, ctx.home), templatePath, pattern }
  } catch (err) {
    problems.push(`${kind.id}: ${(err as Error).message}; skipped`)
    return null
  }
}

export function defaultConfig(ctx: ConfigContext): Config {
  const problems: string[] = []
  const kind = resolveKind(BUILTIN_ADR, ctx.root, ctx, problems)
  return { kinds: kind === null ? [] : [kind], recall: DEFAULT_RECALL, source: BUILTIN_SOURCE, problems }
}

function readRecall(raw: unknown, problems: string[]): RecallConfig {
  if (raw === undefined) return DEFAULT_RECALL
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    problems.push('"recall" is not an object; using the defaults')
    return DEFAULT_RECALL
  }
  const entry = raw as Raw
  const isMode = (v: unknown): v is RecallConfig['mode'] => v === 'auto' || v === 'off'
  const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 20
  return {
    mode: pick(entry, 'mode', isMode, DEFAULT_RECALL.mode, 'recall', problems),
    model: pick(entry, 'model', isString, DEFAULT_RECALL.model, 'recall', problems),
    max: pick(entry, 'max', isCount, DEFAULT_RECALL.max, 'recall', problems),
  }
}

/**
 * Builds the config from a file's text. A file that does not parse, or
 * leaves no usable kind, falls back to the default with its problems listed.
 */
export function parseConfig(path: string, text: string, ctx: ConfigContext): Config {
  const problems: string[] = []
  let raw: unknown
  try {
    raw = JSON.parse(stripJsonComments(text))
  } catch (err) {
    return { ...defaultConfig(ctx), problems: [`${path} is not valid JSON: ${(err as Error).message}`] }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...defaultConfig(ctx), problems: [`${path} is not a JSON object`] }
  }
  const recall = readRecall((raw as Raw).recall, problems)
  const kinds = (raw as Raw).kinds
  if (kinds === undefined) return { ...defaultConfig(ctx), recall, source: path, problems }
  if (!Array.isArray(kinds) || kinds.length === 0) {
    return { ...defaultConfig(ctx), recall, problems: [...problems, `${path}: "kinds" must be a list with at least one kind`] }
  }
  const configDir = path.slice(0, path.lastIndexOf('/')) || '/'
  const seen = new Set<string>()
  const resolved: Kind[] = []
  kinds.forEach((entry, index) => {
    const kind = readKind(entry, index, problems)
    if (kind === null) return
    if (seen.has(kind.id)) {
      problems.push(`kinds[${index}]: a second kind with id "${kind.id}"; skipped`)
      return
    }
    seen.add(kind.id)
    const done = resolveKind(kind, configDir, ctx, problems)
    if (done !== null) resolved.push(done)
  })
  if (resolved.length === 0) return { ...defaultConfig(ctx), recall, problems: [...problems, `${path} left no usable kind`] }
  return { kinds: resolved, recall, source: path, problems }
}
