import { describe, expect, test } from 'claude-code/testing'

import type { FsLike } from '../lib/workspace.ts'
import { createServer, pathOfFileUri, type Message, type ServerOptions } from '../server/protocol.ts'

const ROOT = '/proj'
const PLUGIN = '/plugin'
const TEMPLATE = '---\ndate: {date}\nstatus: {status}\n---\n\n# {title}\n\n## Context\n\n## Decision\n\n## Consequences\n'
const FILES: Record<string, string> = {
  [`${ROOT}/docs/adr/ADR-0001-use-postgres.md`]:
    '---\ndate: 2026-01-01\nstatus: Accepted\n---\n\n# Use Postgres\n\n## Context\n\nWe need a database.\n',
  [`${PLUGIN}/templates/adr.md`]: TEMPLATE,
}

const fs: FsLike = {
  exists: async path => path in FILES || Object.keys(FILES).some(one => one.startsWith(`${path}/`)),
  read: async path => {
    const text = FILES[path]
    if (text === undefined) throw new Error(`ENOENT: ${path}`)
    return text
  },
  list: async path =>
    Object.keys(FILES)
      .filter(one => one.startsWith(`${path}/`) && !one.slice(path.length + 1).includes('/'))
      .map(one => ({ name: one.slice(path.length + 1), kind: 'file', mtimeMs: 1 })),
}

/** A server started the way Claude Code starts it: the project named, the gate beside it. */
function server(over: Partial<ServerOptions> = {}) {
  return createServer({
    version: '1.2.3',
    pluginRoot: PLUGIN,
    home: '/home/me',
    root: ROOT,
    cwd: ROOT,
    host: { askTool: 'AskUserQuestion', gated: true },
    fs,
    now: () => Date.UTC(2026, 9, 5, 12),
    ...over,
  })
}

/** Sends one request and returns the one message that answers it. */
async function ask(made: ReturnType<typeof server>, method: string, params?: unknown): Promise<Message> {
  const out = await made.handle({ jsonrpc: '2.0', id: 1, method, params })
  const first = out[0]
  if (out.length !== 1 || first === undefined) throw new Error(`${method} got ${out.length} messages`)
  return first
}

type Tool = { name: string; description: string; inputSchema: { properties: Record<string, unknown>; required?: string[] } }

async function tools(made: ReturnType<typeof server>): Promise<Tool[]> {
  return ((await ask(made, 'tools/list')).result as { tools: Tool[] }).tools
}

async function call(made: ReturnType<typeof server>, name: string, args: Record<string, unknown>) {
  const result = (await ask(made, 'tools/call', { name, arguments: args })).result as {
    content: { text: string }[]
    isError: boolean
  }
  return { text: result.content[0]?.text ?? '', isError: result.isError }
}

describe('the MCP server', () => {
  test('initialize keeps a protocol version it knows and offers its own for one it does not', async () => {
    const known = (await ask(server(), 'initialize', { protocolVersion: '2025-06-18', capabilities: {} })).result as Record<string, unknown>
    expect(known.protocolVersion).toBe('2025-06-18')
    expect(known.serverInfo).toEqual({ name: 'decision-records', title: 'Decision Records', version: '1.2.3' })
    const unknown = (await ask(server(), 'initialize', { protocolVersion: '2099-01-01', capabilities: {} })).result as Record<string, unknown>
    expect(unknown.protocolVersion).toBe('2025-11-25')
  })

  test('the tools are listed with the kinds the project keeps', async () => {
    const listed = await tools(server())
    expect(listed.map(one => one.name)).toEqual(['search', 'new'])
    expect(listed[0]?.description).toMatch(/- adr: Architecture Decision Record \(ADR\), kept in \/proj\/docs\/adr/)
    expect(Object.keys(listed[0]?.inputSchema.properties ?? {}).includes('root')).toBe(false)
  })

  test('search finds a record by a word', async () => {
    const ran = await call(server(), 'search', { query: 'database', include: 'context' })
    expect(ran.isError).toBe(false)
    expect(ran.text).toMatch(/1 of 1 records match "database"/)
    expect(ran.text).toMatch(/ADR-0001 · Use Postgres · Accepted/)
    expect(ran.text).toMatch(/Context: We need a database\./)
  })

  test('new names the next record and the question to ask', async () => {
    const ran = await call(server(), 'new', { title: 'Pick a queue' })
    expect(ran.text).toMatch(/Next ADR: ADR-0002/)
    expect(ran.text).toContain(`${ROOT}/docs/adr/ADR-0002-pick-a-queue.md`)
    expect(ran.text).toContain('ask this with AskUserQuestion, header "Record ADR"')
    expect(ran.text).toContain('  Record ADR-0002: Pick a queue?')
    expect(ran.text).toContain('The decision-records plugin checks the write')
    expect(ran.text).toContain('# Pick a queue')
  })

  test('on a host with no gate, new says the write is unchecked and the status is the agent’s to set', async () => {
    const ran = await call(server({ host: { askTool: null, gated: false } }), 'new', { title: 'Pick a queue' })
    expect(ran.text).toContain('ask the user this question, exactly as written')
    expect(ran.text).toContain('  Record ADR-0002: Pick a queue?')
    expect(ran.text).toContain('Nothing checks the write on this host')
    expect(ran.text.includes('AskUserQuestion')).toBe(false)
  })

  test('started inside the plugin with no project named, each call must carry root', async () => {
    const made = server({ root: null, cwd: PLUGIN })
    const listed = await tools(made)
    expect(listed[0]?.inputSchema.required).toEqual(['root'])
    expect(listed[1]?.inputSchema.required).toEqual(['title', 'root'])

    const without = await call(made, 'search', { query: 'database' })
    expect(without.isError).toBe(true)
    expect(without.text).toMatch(/Call again with `root`/)

    const missing = await call(made, 'search', { query: 'database', root: '/nowhere' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toBe('There is no folder /nowhere.')

    const found = await call(made, 'search', { query: 'database', root: ROOT })
    expect(found.isError).toBe(false)
    expect(found.text).toMatch(/ADR-0001 · Use Postgres/)
    expect(found.text).toMatch(/Kinds:\n- adr: /)
  })

  test('started outside the plugin, the folder it was started in is the project', async () => {
    const ran = await call(server({ root: null, cwd: ROOT }), 'search', {})
    expect(ran.text).toMatch(/1 of 1 records match/)
  })

  test('a client that has roots is asked for them, and its first folder becomes the project', async () => {
    const made = server({ root: null, cwd: PLUGIN })
    await ask(made, 'initialize', { protocolVersion: '2025-11-25', capabilities: { roots: { listChanged: true } } })
    const asked = await made.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(asked).toEqual([{ jsonrpc: '2.0', id: 'roots', method: 'roots/list' }])

    const told = await made.handle({ jsonrpc: '2.0', id: 'roots', result: { roots: [{ uri: 'file:///proj', name: 'proj' }] } })
    expect(told).toEqual([{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }])
    expect(Object.keys((await tools(made))[0]?.inputSchema.properties ?? {}).includes('root')).toBe(false)
    expect((await call(made, 'search', { query: 'database' })).text).toMatch(/ADR-0001/)
  })

  test('a client without roots is not asked, and a project named at launch needs no asking', async () => {
    const plain = server({ root: null, cwd: PLUGIN })
    await ask(plain, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} })
    expect(await plain.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual([])

    const named = server()
    await ask(named, 'initialize', { protocolVersion: '2025-11-25', capabilities: { roots: {} } })
    expect(await named.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual([])
  })

  test('unknown methods and tools are refused, and notifications get no answer', async () => {
    expect((await ask(server(), 'resources/list')).error?.code).toBe(-32601)
    expect((await ask(server(), 'tools/call', { name: 'delete', arguments: {} })).error?.code).toBe(-32602)
    expect(await server().handle({ jsonrpc: '2.0', method: 'notifications/cancelled' })).toEqual([])
    expect((await ask(server(), 'ping')).result).toEqual({})
  })

  test('file URIs become paths', () => {
    expect(pathOfFileUri('file:///proj/my%20app')).toBe('/proj/my app')
    expect(pathOfFileUri('file:///C:/proj')).toBe('C:/proj')
    expect(pathOfFileUri('https://example.com/proj')).toBe(null)
  })
})
