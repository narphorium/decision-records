// decision-records: decision records (ADRs by default) that the user
// ratifies before they are written, recall of the ones that bear on a
// design, and a pane to search and read them. The `search` and `new` tools
// are the MCP server's (`server/`), which other hosts start too.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DecisionRecord } from '../lib/records.ts'
import { setStatus } from '../lib/records.ts'
import {
  checkNewRecord,
  denialFor,
  fillQuestion,
  keyOfQuestion,
  matchNewRecord,
  RATIFY_OPTIONS,
  ratifyHeader,
  readAnswer,
} from '../lib/ratify.ts'
import { JUDGE_SYSTEM, judgePrompt, parseJudgement, rankCandidates, recallContext, recallQuery, termsOf } from '../lib/recall.ts'
import { loadWorkspace, type FsLike, type Workspace } from '../lib/workspace.ts'
import { buildGraph, type Graph } from '../lib/graph.ts'
import { bandTree, listTree, mentionOf, recordTree, type Recalled } from './pane.tsx'
import { desktopListTree, desktopRecordTree } from './pane-desktop.tsx'

const PANE = 'records'

const viewQuery = atom({ plugin: 'decision-records', key: 'query' } as const, '')
const viewKind = atom({ plugin: 'decision-records', key: 'kind' } as const, 'all')
const viewStatus = atom({ plugin: 'decision-records', key: 'status' } as const, 'all')
const viewOpen = atom({ plugin: 'decision-records', key: 'open' } as const, '')
const viewSection = atom({ plugin: 'decision-records', key: 'section' } as const, 0)
const viewMode = atom({ plugin: 'decision-records', key: 'mode' } as const, 'list')
const viewRecalled = atom({ plugin: 'decision-records', key: 'recalled' } as const, [] as Recalled[])

/** The link graph of each loaded workspace, built once per load. */
const graphs = new WeakMap<Workspace, Graph>()
function graphOf(workspace: Workspace): Graph {
  const found = graphs.get(workspace)
  if (found !== undefined) return found
  const made = buildGraph(workspace.records)
  graphs.set(workspace, made)
  return made
}

/** The pane, wide enough for two-line rows and the graph where it docks beside the transcript. */
const PANE_OPEN = { id: PANE, title: 'Records', focus: true, closeOnEscape: true, columns: 64 } as const

/** Parsed records by path, reused while a file's modification time holds. */
const parsed = new Map<string, DecisionRecord>()
let current: { at: number; workspace: Workspace } | null = null

/** Ratify answers to the agent's own questions, by record key, until a write uses one. */
const answered = new Map<string, { answer: string; at: number }>()
const ANSWER_TTL_MS = 60 * 60 * 1000

function takeAnswer(key: string, now: number): string | undefined {
  for (const [k, v] of answered) if (now - v.at > ANSWER_TTL_MS) answered.delete(k)
  const found = answered.get(key)
  answered.delete(key)
  return found?.answer
}

async function readText($: EngineInterface, path: string): Promise<string | null> {
  try {
    const text = await $.fs.read(path)
    return typeof text === 'string' ? text : null
  } catch {
    return null
  }
}

/**
 * The config and the records, read again when the cached copy is older than
 * `maxAgeMs`. The gate passes 0, so it judges a write against the folder as
 * it stands; the pane reuses what the last read found.
 */
async function workspaceOf($: EngineInterface, maxAgeMs: number): Promise<Workspace> {
  const now = await $.clock.now()
  if (current !== null && now - current.at <= maxAgeMs) return current.workspace
  const fs: FsLike = {
    exists: path => $.fs.exists(path),
    read: async path => {
      const text = await $.fs.read(path)
      if (typeof text !== 'string') throw new Error(`${path} read as bytes`)
      return text
    },
    list: path => $.fs.list(path),
  }
  const context = { root: await $.session.root(), home: await $.env.get('HOME'), pluginRoot: $.plugin.root }
  const workspace = await loadWorkspace(fs, context, parsed)
  current = { at: now, workspace }
  return workspace
}

async function mention($: EngineInterface, record: DecisionRecord): Promise<void> {
  const filled = await $.prompt.fill({ text: mentionOf(record.path), mode: 'insert' })
  $.ui.toast(filled.isFilled ? `${record.ref} is in the prompt` : 'The prompt box is not reachable now')
}

/**
 * Asks for the pane to be drawn again after a view value changed. The state
 * write should redraw it by itself; an older engine (the desktop app's) may
 * not, so ask outright.
 */
function redraw($: EngineInterface): void {
  $.ui.invalidate('ui.render')
}

/** Opens a record with the system's default app: `open` on macOS, `xdg-open` elsewhere. */
async function openFile($: EngineInterface, record: DecisionRecord): Promise<void> {
  for (const opener of ['open', 'xdg-open']) {
    try {
      const ran = await $.process.run([opener, record.path])
      if (ran.exitCode === 0) return
    } catch {
      // not on this system; try the next
    }
  }
  $.ui.toast(`Could not open ${record.path}`)
}

async function openRecord($: EngineInterface, path: string): Promise<void> {
  await update($, viewSection, () => 0)
  await update($, viewOpen, () => path)
  redraw($)
}

/** Opens the pane on one record: from the band, where the person pressed it. */
async function showRecord($: EngineInterface, path: string): Promise<void> {
  await openRecord($, path)
  await $.ui.open(PANE_OPEN)
}

/** Records already handed to Claude this conversation, by path: each goes in once. */
const recalledPaths = new Set<string>()
/** Prompts recall answers: the person's own, from the terminal, a phone, or an SDK host. */
const RECALL_ORIGINS = new Set(['composer', 'bridge', 'sdk'])

async function lastReply($: EngineInterface): Promise<string> {
  const messages = await $.session.messages()
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message !== undefined && message.role === 'assistant' && message.text.trim() !== '') return message.text
  }
  return ''
}

/**
 * Finds the recorded decisions that bear on a prompt, when the user is
 * designing or deciding something, and returns what Claude should read with
 * it; null when there is nothing new to say. The band shows what was found.
 */
async function recall($: EngineInterface, text: string): Promise<string | null> {
  const workspace = await workspaceOf($, 30_000)
  const settings = workspace.config.recall
  if (settings.mode === 'off' || workspace.records.length === 0 || termsOf(text).length < 2) return null
  const before = await lastReply($)
  const candidates = rankCandidates(workspace.records, recallQuery(text, before), 15)
  if (candidates.length === 0) return null
  $.ui.status('checking related decisions…')
  const reply = await $.model.complete({
    model: settings.model,
    system: JUDGE_SYSTEM,
    prompt: judgePrompt(text, before, candidates, settings.max),
    maxTokens: 80,
    effort: 'low',
    timeoutMs: 8000,
  })
  $.ui.status(undefined)
  if (!reply.isAnswered) {
    $.ui.log(`decision-records: recall skipped: ${reply.reason}`, { to: 'debug' })
    return null
  }
  const chosen = parseJudgement(reply.text, candidates, settings.max)
  await update($, viewRecalled, () =>
    chosen.map(one => ({ ref: one.ref, title: one.title, status: one.status, path: one.path })),
  )
  const fresh = chosen.filter(one => !recalledPaths.has(one.path))
  if (fresh.length === 0) return null
  for (const one of fresh) recalledPaths.add(one.path)
  return recallContext(fresh, chosen.filter(one => !fresh.includes(one)))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'records',
      description: 'Search and read decision records',
      argumentHint: '[words or a reference]',
      immediate: true,
    })
    try {
      const workspace = await workspaceOf($, 0)
      for (const problem of workspace.config.problems) $.ui.log(`decision-records: ${problem}`)
    } catch (err) {
      $.ui.log(`decision-records: could not read the records: ${(err as Error).message}`)
    }
    return next(e)
  })

  // Recall: put the decisions that bear on a design conversation in front of Claude.
  on('prompt.submit', async ($, e, next) => {
    if (!RECALL_ORIGINS.has(e.origin.kind)) return next(e)
    let context: string | null = null
    try {
      context = await recall($, e.text)
    } catch (err) {
      $.ui.status(undefined)
      $.ui.log(`decision-records: recall failed: ${(err as Error).message}`, { to: 'debug' })
    }
    return context === null ? next(e) : next({ ...e, context: [...(e.context ?? []), context] })
  })

  on('session.end', async ($, e, next) => {
    recalledPaths.clear()
    await update($, viewRecalled, () => [])
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const recalled = await read($, viewRecalled)
    if (recalled.length === 0 || (e.surface !== 'terminal' && e.surface !== 'desktop')) return next(e)
    const mine = bandTree($.ui.resolve(e), recalled, e.props.bodyColumns, {
      open: path => void showRecord($, path),
      dismiss: () => void update($, viewRecalled, () => []).then(() => redraw($)),
    })
    // Keep what other mods draw in the band, above this row.
    const theirs = await next(e)
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {theirs}
        {mine}
      </Box>
    )
  })

  on('command.run', { command: 'records' }, async ($, e) => {
    const query = e.args.trim()
    const workspace = await workspaceOf($, 0)
    const exact = workspace.records.find(one => one.ref.toLowerCase() === query.toLowerCase())
    await update($, viewQuery, () => (exact === undefined ? query : ''))
    await update($, viewSection, () => 0)
    await update($, viewOpen, () => exact?.path ?? '')
    $.ui.invalidate('ui.render')
    await $.ui.open(PANE_OPEN)
    return {}
  })

  // Esc on a record goes back to the list; Esc on the list closes the pane.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind !== 'person' || (await read($, viewOpen)) === '') return next(e)
    await update($, viewOpen, () => '')
    redraw($)
    return { value: undefined }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    if (e.surface !== 'terminal' && e.surface !== 'desktop') {
      const { Text } = $.ui.resolve(e)
      return <Text>Open /records in the terminal or the desktop app.</Text>
    }
    const workspace = await workspaceOf($, Number.POSITIVE_INFINITY)
    const graph = graphOf(workspace)
    const columns = e.props.bodyColumns
    const width = Math.max(30, columns - 1)
    const openPath = await read($, viewOpen)
    const record = openPath === '' ? undefined : workspace.records.find(one => one.path === openPath)
    if (record !== undefined) {
      const section = await read($, viewSection)
      const actions = {
        back: () => void update($, viewOpen, () => '').then(() => redraw($)),
        mention: () => void mention($, record),
        openFile: () => void openFile($, record),
        showSection: (index: number) => void update($, viewSection, () => index).then(() => redraw($)),
        open: (path: string) => void openRecord($, path),
      }
      if (e.surface === 'desktop') {
        return desktopRecordTree($.ui.resolve(e), { workspace, graph, record, section, columns }, actions)
      }
      return recordTree($.ui.resolve(e), { workspace, graph, record, section, width }, actions)
    }
    const filters = {
      workspace,
      query: await read($, viewQuery),
      kind: await read($, viewKind),
      status: await read($, viewStatus),
    }
    const actions = {
      setQuery: (value: string) => void update($, viewQuery, () => value).then(() => redraw($)),
      setKind: (value: string) => void update($, viewKind, () => value).then(() => redraw($)),
      setStatus: (value: string) => void update($, viewStatus, () => value).then(() => redraw($)),
      open: (path: string) => void openRecord($, path),
    }
    if (e.surface === 'desktop') {
      return desktopListTree(
        $.ui.resolve(e),
        { ...filters, graph, mode: await read($, viewMode), columns },
        { ...actions, setMode: (mode: string) => void update($, viewMode, () => mode).then(() => redraw($)) },
      )
    }
    return listTree($.ui.resolve(e), { ...filters, width }, actions)
  })

  // The agent's own ratify question: file its answer under the record it names.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true || ran.result === undefined) return ran
    const answers = (ran.result as { answers?: Record<string, unknown> }).answers ?? {}
    const workspace = await workspaceOf($, Number.POSITIVE_INFINITY)
    const now = await $.clock.now()
    for (const question of e.questions) {
      const answer = answers[question.question]
      if (typeof answer !== 'string') continue
      for (const kind of workspace.config.kinds) {
        const key = keyOfQuestion(kind, question.question)
        if (key !== null) answered.set(key, { answer, at: now })
      }
    }
    return ran
  })

  // The gate: a new record is checked, ratified, and written with the status the answer chose.
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    let workspace: Workspace
    try {
      workspace = await workspaceOf($, 0)
    } catch (err) {
      $.ui.log(`decision-records: could not read the records, so this write was not checked: ${(err as Error).message}`)
      return next(e)
    }
    const record = matchNewRecord(workspace.config, e.file_path, e.content)
    if (record === null || (await $.fs.exists(e.file_path))) return next(e)

    const template = record.kind.templatePath === null ? null : await readText($, record.kind.templatePath)
    const problem = checkNewRecord(record, workspace.records, e.content, template)
    if (problem !== null) return { deny: problem }
    if (!record.kind.ratify) return next(e)

    const question = fillQuestion(record.kind, record.ref, record.title)
    let answer = takeAnswer(record.key, await $.clock.now())
    if (answer === undefined) {
      try {
        answer = await $.ui.ask(question, { header: ratifyHeader(record.kind), options: RATIFY_OPTIONS })
      } catch {
        return { deny: `Nobody ratified ${record.ref}, so it was not written. Show the user the draft and ask "${question}" first.` }
      }
      answered.delete(record.key)
    }

    const verdict = readAnswer(record.kind, answer)
    if (verdict.kind !== 'accept' && verdict.kind !== 'propose') return { deny: denialFor(record, verdict) }
    const ran = await next({ ...e, content: setStatus(e.content, verdict.status).text })
    if (ran.deny === undefined && ran.isError !== true) {
      await workspaceOf($, 0)
      $.ui.invalidate('ui.render')
      $.ui.toast(`${record.ref} recorded as ${verdict.status}`)
    }
    return ran
  })
}
