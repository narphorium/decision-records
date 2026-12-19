// What the MCP server's two tools answer: `search` lists records, `new`
// names the next one and hands over its template and ratify question.

import type { Config, Kind } from '../lib/config.ts'
import { isoDate } from '../lib/naming.ts'
import { fillTemplate } from '../lib/records.ts'
import { fillQuestion, planNewRecord, RATIFY_OPTIONS, ratifyHeader } from '../lib/ratify.ts'
import { searchRecords } from '../lib/search.ts'
import type { Workspace } from '../lib/workspace.ts'

export const SEARCH_SCHEMA = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'Words to find; a record matches when it holds every one. A bare number finds that record number. Leave out to list all.',
    },
    kind: { type: 'string', description: 'A kind id; every kind when left out.' },
    status: { type: 'string', description: 'Only records whose status starts with this word, such as Accepted.' },
    include: {
      type: 'string',
      enum: ['summary', 'context', 'full'],
      description: 'summary (default): a line and a snippet each. context: the Context section too. full: the whole record.',
    },
    limit: { type: 'number', description: 'How many records at most (default 25).' },
  },
} as const

export const NEW_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'The decision in a short sentence, as the record title.' },
    kind: { type: 'string', description: 'A kind id; the first kind when left out.' },
  },
  required: ['title'],
} as const

/**
 * What the host does around a new record: the tool that asks the user a
 * question, if it has one, and whether the plugin's gate checks the write
 * (it does under Claude Code, where the hooks module runs).
 */
export type HostNotes = { askTool: string | null; gated: boolean }

export function describeKinds(config: Config): string {
  return config.kinds
    .map(kind => {
      const about = kind.description === '' ? '' : ` ${kind.description}`
      return `- ${kind.id}: ${kind.name} (${kind.label}), kept in ${kind.dirPath} as ${kind.filename}.${about}`
    })
    .join('\n')
}

function sectionOf(text: string, heading: string, max: number): string | null {
  const match = new RegExp(`^##[ \\t]+${heading}[ \\t]*$([\\s\\S]*?)(?=^##[ \\t]|(?![\\s\\S]))`, 'im').exec(text)
  const body = match?.[1]?.trim()
  if (body === undefined || body === '') return null
  return body.length > max ? `${body.slice(0, max)}…` : body
}

export function searchAnswer(workspace: Workspace, input: Record<string, unknown>): string {
  const query = typeof input.query === 'string' ? input.query : ''
  const kind = typeof input.kind === 'string' ? input.kind : undefined
  const status = typeof input.status === 'string' ? input.status : undefined
  const include = input.include === 'context' || input.include === 'full' ? input.include : 'summary'
  const limit = typeof input.limit === 'number' && input.limit > 0 ? Math.floor(input.limit) : 25
  if (kind !== undefined && !workspace.config.kinds.some(one => one.id === kind)) {
    return `There is no kind "${kind}". The kinds are:\n${describeKinds(workspace.config)}`
  }
  const hits = searchRecords(workspace.records, { query, kind, status })
  const shown = hits.slice(0, limit)
  const what = [query && `"${query}"`, kind && `kind ${kind}`, status && `status ${status}`].filter(Boolean).join(', ')
  const lines = [
    `${hits.length} of ${workspace.records.length} records match${what === '' ? '' : ` ${what}`}${hits.length > shown.length ? `; the first ${shown.length}` : ''}.`,
  ]
  for (const { record, snippet } of shown) {
    lines.push('', `${record.ref} · ${record.title} · ${record.status || 'no status'}${record.date === '' ? '' : ` · ${record.date}`}`, `  ${record.path}`)
    if (include === 'full') lines.push('', record.text.trim())
    else if (include === 'context') lines.push(`  Context: ${sectionOf(record.text, 'Context', 1200) ?? '(none)'}`)
    else if (snippet !== '') lines.push(`  ${snippet}`)
  }
  if (workspace.problems.length > 0) lines.push('', 'Problems:', ...workspace.problems.map(one => `- ${one}`))
  return lines.join('\n')
}

export function newAnswer(
  workspace: Workspace,
  input: Record<string, unknown>,
  template: string | null,
  nowMs: number,
  host: HostNotes,
): string {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (title === '') return 'Give the record a title.'
  const kindId = typeof input.kind === 'string' ? input.kind : undefined
  const kind: Kind | undefined =
    kindId === undefined ? workspace.config.kinds[0] : workspace.config.kinds.find(one => one.id === kindId)
  if (kind === undefined) return `There is no kind "${kindId}". The kinds are:\n${describeKinds(workspace.config)}`
  const today = isoDate(nowMs)
  const plan = planNewRecord(kind, title, workspace.records, today)
  const question = fillQuestion(kind, plan.ref, title)
  const lines = [
    `Next ${kind.label}: ${plan.ref}, "${title}".`,
    `Write it to: ${plan.path}`,
    `Statuses: ${kind.statuses.join(', ')}.`,
  ]
  if (kind.ratify) {
    const ask =
      host.askTool === null
        ? 'Then ask the user this question, exactly as written, and wait for their answer:'
        : `Then ask this with ${host.askTool}, header "${ratifyHeader(kind)}", exactly as written:`
    lines.push(
      '',
      `Show the user the draft first. ${ask}`,
      `  ${question}`,
      `Options: ${RATIFY_OPTIONS.join(', ')}. Accept writes status "${kind.acceptStatus}", Propose writes "${kind.proposeStatus}". Write the file only on Accept or Propose; on Revise, re-draft and ask again.`,
      host.gated
        ? 'The decision-records plugin checks the write: a number already taken, a template section left out, or a record nobody ratified is refused.'
        : 'Nothing checks the write on this host: set the status their answer chose yourself, keep every template section, and make sure no other record holds the number.',
    )
  }
  if (template === null) {
    lines.push('', kind.templatePath === null ? `${kind.label} has no template.` : `The template ${kind.templatePath} could not be read.`)
  } else {
    lines.push(
      '',
      `Template (${kind.templatePath}). Keep every "##" section, in its order; replace the guidance with the record:`,
      '',
      fillTemplate(template, {
        title,
        date: today,
        ref: plan.ref,
        number: plan.number === null ? '' : String(plan.number),
        status: kind.proposeStatus,
      }),
    )
  }
  return lines.join('\n')
}
