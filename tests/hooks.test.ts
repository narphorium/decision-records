import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { keyOf } from '../hooks/pane.tsx'

const ROOT = '/proj'
const DIR = `${ROOT}/docs/adr`
const TEMPLATE = '---\ndate: {date}\nstatus: {status}\n---\n\n# {title}\n\n## Context\n\n## Decision\n\n## Consequences\n'
const FIRST = `${DIR}/ADR-0001-use-postgres.md`

function draft(title: string): string {
  return `---\ndate: 2026-10-05\nstatus: Proposed\n---\n\n# ${title}\n\n## Context\n\nWhy.\n\n## Decision\n\nWhat.\n\n## Consequences\n\n- More.\n`
}

/**
 * A project with one ADR and no config file, so the built-in ADR kind
 * applies. The test's hooks answer the file system beneath the plugin.
 */
function world(on: On, extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    [FIRST]: '---\ndate: 2026-01-01\nstatus: Accepted\n---\n\n# Use Postgres\n\n## Context\n\nWe need a database.\n',
    ...extra,
  }
  const isTemplate = (path: string) => path.endsWith('/templates/adr.md')
  mock.env(on, { HOME: '/home/me' })
  mock.clock(on, { now: Date.UTC(2026, 9, 5, 12) })
  on('session.root', async () => ({ value: ROOT }))
  on('fs.exists', async ($, e) => ({ value: e.path in files || e.path === DIR || isTemplate(e.path) }))
  on('fs.read', async ($, e) => {
    if (isTemplate(e.path)) return { value: TEMPLATE }
    const text = files[e.path]
    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.list', async ($, e) => ({
    value: Object.keys(files)
      .filter(path => path.startsWith(`${e.path}/`))
      .map(path => ({ name: path.slice(e.path.length + 1), kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })),
  }))
  const written: { file_path: string; content: string }[] = []
  on('tool.call', { tool: 'Write' }, async ($, e) => {
    written.push({ file_path: e.file_path, content: e.content })
    files[e.file_path] = e.content
    return { result: { type: 'create', filePath: e.file_path, content: e.content, structuredPatch: [], originalFile: null } }
  })
  return { files, written }
}

/**
 * What the desktop app's engine accepts: every key letters, digits, `_` and
 * `-`, at most 64 (it rewrites any other), and no Link to anything but https:
 * (it refuses the whole drawing).
 */
function expectSafeKeys(found: readonly { type: string; key: string | undefined; props: Record<string, unknown> }[]) {
  const links = found.filter(one => one.type === 'Link').map(one => String(one.props.href))
  expect(links.filter(href => !href.startsWith('https:'))).toEqual([])
  const keys = found.map(one => one.key).filter(key => key !== undefined)
  expect(keys.length > 0).toBe(true)
  expect(keys.filter(key => !/^[A-Za-z0-9_-]{1,64}$/.test(key))).toEqual([])
}

/** Why a call was refused: a plugin's deny, or the errored result a session would see. */
function refusal(ran: { deny?: string; text?: string }): string | undefined {
  return ran.deny ?? ran.text
}

/** Answers every AskUserQuestion with `answer`, and counts the questions. */
function answerWith(on: On, answer: string | null) {
  const asked: string[] = []
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e) => {
    const question = e.questions[0]?.question ?? ''
    asked.push(question)
    if (answer === null) return { deny: 'no one is here' }
    return { result: { questions: e.questions, answers: { [question]: answer } } }
  })
  return asked
}

describe('the ratify gate', () => {
  test('asks before a new record is written, and Accept sets the status', async ($, on) => {
    const { written } = world(on)
    const asked = answerWith(on, 'Accept')
    const ran = await $.tool.call({ tool: 'Write', file_path: `${DIR}/ADR-0002-pick-a-queue.md`, content: draft('Pick a queue') })
    expect(ran.isError).toBe(undefined)
    expect(asked).toEqual(['Record ADR-0002: Pick a queue?'])
    expect(written[0]?.content).toContain('status: Accepted')
  })

  test('Revise refuses the write and passes the notes on', async ($, on) => {
    const { written } = world(on)
    answerWith(on, 'Make the context shorter')
    const ran = await $.tool.call({ tool: 'Write', file_path: `${DIR}/ADR-0002-pick-a-queue.md`, content: draft('Pick a queue') })
    expect(refusal(ran)).toMatch(/Make the context shorter/)
    expect(written).toEqual([])
  })

  test('an answer the agent already got is not asked again', async ($, on) => {
    const { written } = world(on)
    const asked = answerWith(on, 'Propose')
    await $.tool.call({
      tool: 'AskUserQuestion',
      questions: [
        {
          question: 'Record ADR-0002: Pick a queue?',
          header: 'Record ADR',
          multiSelect: false,
          options: [
            { label: 'Accept', description: '' },
            { label: 'Propose', description: '' },
          ],
        },
      ],
    })
    await $.tool.call({ tool: 'Write', file_path: `${DIR}/ADR-0002-pick-a-queue.md`, content: draft('Pick a queue') })
    expect(asked.length).toBe(1)
    expect(written[0]?.content).toContain('status: Proposed')
  })

  test('a taken number is refused without a question', async ($, on) => {
    const { written } = world(on)
    const asked = answerWith(on, 'Accept')
    const ran = await $.tool.call({ tool: 'Write', file_path: `${DIR}/ADR-0001-pick-a-queue.md`, content: draft('Pick a queue') })
    expect(refusal(ran)).toMatch(/ADR-0001 is already taken.*ADR-0002/)
    expect(asked).toEqual([])
    expect(written).toEqual([])
  })

  test('a missing template section is refused', async ($, on) => {
    world(on)
    answerWith(on, 'Accept')
    const ran = await $.tool.call({ tool: 'Write', file_path: `${DIR}/ADR-0002-pick-a-queue.md`, content: '# Pick a queue\n\n## Context\n' })
    expect(refusal(ran)).toMatch(/"## Decision", "## Consequences"/)
  })

  test('with nobody to ask, the record is not written', async ($, on) => {
    const { written } = world(on)
    answerWith(on, null)
    const ran = await $.tool.call({ tool: 'Write', file_path: `${DIR}/ADR-0002-pick-a-queue.md`, content: draft('Pick a queue') })
    expect(refusal(ran)).toMatch(/Nobody ratified ADR-0002/)
    expect(written).toEqual([])
  })

  test('other files, and edits to existing records, pass untouched', async ($, on) => {
    const { written } = world(on)
    const asked = answerWith(on, 'Accept')
    await $.tool.call({ tool: 'Write', file_path: `${ROOT}/README.md`, content: '# hi' })
    await $.tool.call({ tool: 'Write', file_path: FIRST, content: draft('Use Postgres') })
    expect(asked).toEqual([])
    expect(written.map(one => one.file_path)).toEqual([`${ROOT}/README.md`, FIRST])
  })
})

/** Answers the judge's model call with `reply`, and keeps the prompts it was sent. */
function judgeSays(on: On, reply: string) {
  const prompts: string[] = []
  on('session.messages', async () => ({ value: [] }))
  on('model.complete', async ($, e) => {
    prompts.push(e.prompt)
    return {
      value: {
        isAnswered: true as const,
        text: reply,
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })
  return prompts
}

/** Keeps the context each submitted prompt carried to the turn. */
function turns(on: On) {
  const seen: (readonly string[])[] = []
  // The band's engine side, beneath the plugin: draws nothing of its own.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e) => $.ui.resolve(e).Box({}))
  on('prompt.submit', async ($, e) => {
    seen.push(e.context ?? [])
    return { text: e.text }
  })
  return seen
}

const DESIGNING = 'How should we change the postgres database layer for the new sync design?'

describe('recall', () => {
  test('a design prompt carries the records the judge picked, once', async ($, on) => {
    world(on)
    const prompts = judgeSays(on, 'ADR-0001')
    const seen = turns(on)
    await $.prompt.submit({ text: DESIGNING, wait: false, origin: { kind: 'composer' } })
    expect(prompts[0]).toContain('ADR-0001 · Use Postgres')
    expect(seen[0]?.[0]).toContain(`- ADR-0001 · Use Postgres · Accepted · ${FIRST}`)
    await $.prompt.submit({ text: `${DESIGNING} Also the database migrations?`, wait: false, origin: { kind: 'composer' } })
    expect(seen[1]).toEqual([])
    const band = await $.ui.mount({ plugin: 'decision-records', surface: 'terminal', component: 'AbovePrompt', props: BAND_PROPS })
    expect((await band.find({ type: 'Button', key: keyOf('recall', FIRST) })) !== undefined).toBe(true)
    expectSafeKeys(await band.findAll({}))
    await band.press({ key: 'recall-dismiss' })
    expect(await band.find({ type: 'Button', key: keyOf('recall', FIRST) })).toBe(undefined)
    await band.unmount()
  })

  test('nothing is added when the judge says NONE, or for prompts that match no record', async ($, on) => {
    world(on)
    const prompts = judgeSays(on, 'NONE')
    const seen = turns(on)
    await $.prompt.submit({ text: DESIGNING, wait: false, origin: { kind: 'composer' } })
    await $.prompt.submit({ text: 'Fix the typo in the README heading', wait: false, origin: { kind: 'composer' } })
    expect(prompts.length).toBe(1)
    expect(seen).toEqual([[], []])
  })

  test('recall can be turned off', async ($, on) => {
    world(on, { [`${ROOT}/.claude/decision-records.json`]: '{ "recall": { "mode": "off" } }' })
    const prompts = judgeSays(on, 'ADR-0001')
    const seen = turns(on)
    await $.prompt.submit({ text: DESIGNING, wait: false, origin: { kind: 'composer' } })
    expect(prompts).toEqual([])
    expect(seen).toEqual([[]])
  })
})

const BAND_PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 3,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 3 },
  view: {},
}

const PANE_PROPS = {
  title: 'Records',
  isFocused: true,
  bodyColumns: 100,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows: 30 },
  view: {},
}

describe('the records pane', () => {
  const CACHING = `${DIR}/ADR-0002-caching.md`
  const extra = {
    [CACHING]: '---\nstatus: Proposed\nsupersedes: ADR-0001\n---\n\n# Caching\n\n## Context\n\nSee [[ADR-0001-use-postgres]].\n\n## Decision\n\nCache it.\n',
  }

  test('the terminal lists, filters, opens and goes back', async ($, on) => {
    world(on, extra)
    const ui = await $.ui.mount({ plugin: 'decision-records', surface: 'terminal', component: 'Pane', requestId: 'records', props: PANE_PROPS })
    expect((await ui.find({ type: 'Text', text: /2 of 2 records/ })) !== undefined).toBe(true)
    await ui.input({ key: 'query', text: 'cach', kind: 'change' })
    expect((await ui.find({ type: 'Text', text: /1 of 2 records/ })) !== undefined).toBe(true)
    expectSafeKeys(await ui.findAll({}))
    await ui.press({ key: keyOf('open', CACHING) })
    expect((await ui.find({ type: 'Text', text: 'ADR-0002 · Caching' })) !== undefined).toBe(true)
    expectSafeKeys(await ui.findAll({}))
    const body = await ui.find({ type: 'Markdown' })
    expect(String(body?.props.text)).toContain(`[ADR-0001-use-postgres](file://${FIRST})`)
    await ui.press({ key: 'tab-2' })
    expect((await ui.find({ type: 'Text', text: 'Cites (1)' })) !== undefined).toBe(true)
    await ui.press({ key: keyOf('out', FIRST) })
    expect((await ui.find({ type: 'Text', text: 'ADR-0001 · Use Postgres' })) !== undefined).toBe(true)
    await ui.press({ key: 'back' })
    expect((await ui.find({ type: 'Input', key: 'query' })) !== undefined).toBe(true)
    await ui.unmount()
  })

  test('the desktop app groups the list, opens a record from its title, and draws the link graph', async ($, on) => {
    world(on, extra)
    const ui = await $.ui.mount({ plugin: 'decision-records', surface: 'desktop', component: 'Pane', requestId: 'records', props: PANE_PROPS })
    expect((await ui.find({ type: 'Text', text: '2 records' })) !== undefined).toBe(true)
    expect((await ui.find({ type: 'Text', text: 'Architecture Decision Records' })) !== undefined).toBe(true)
    expect((await ui.find({ type: 'Text', text: 'Proposed' }))?.props.color).toBe('warning')
    expectSafeKeys(await ui.findAll({}))

    await ui.press({ key: keyOf('title', CACHING), link: { href: `file://${CACHING}` } })
    expect((await ui.find({ type: 'Text', text: 'Caching' }))?.props.bold).toBe(true)
    expect((await ui.find({ type: 'Text', text: 'Supersedes' })) !== undefined).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'tab-0' }))?.props.variant).toBe('primary')
    expectSafeKeys(await ui.findAll({}))

    await ui.press({ key: 'tab-2' })
    const graph = await ui.find({ type: 'Svg' })
    expect(String(graph?.props.source)).toContain('ADR-0001')
    expect(String(graph?.props.alt)).toBe('ADR-0002 is cited by 0 records and cites 1.')
    await ui.press({ key: keyOf('relto', `Supersedes${FIRST}`) })
    expect((await ui.find({ type: 'Text', text: 'Use Postgres' }))?.props.bold).toBe(true)
    expect((await ui.find({ type: 'Text', text: 'Superseded by' })) !== undefined).toBe(true)

    await ui.press({ key: 'back' })
    await ui.press({ key: 'mode' })
    const map = await ui.find({ type: 'Svg' })
    expect(String(map?.props.alt)).toBe('A map of 2 records and the 1 links between them.')
    expectSafeKeys(await ui.findAll({}))
    await ui.unmount()
  })
})
