// The decision-records MCP server without the wire: JSON-RPC messages in,
// JSON-RPC messages out. `mcp.mjs` gives it stdin, stdout and Node's file
// system; a test gives it files in memory. Every host that loads the plugin
// (Claude Code, Codex, Gemini CLI) starts the same server.

import { isAbsolute, normalize } from '../lib/paths.ts'
import type { DecisionRecord } from '../lib/records.ts'
import { loadWorkspace, type FsLike, type Workspace } from '../lib/workspace.ts'
import { describeKinds, NEW_SCHEMA, newAnswer, SEARCH_SCHEMA, searchAnswer, type HostNotes } from './tools.ts'

export type ServerOptions = {
  version: string
  /** Where the plugin is installed: the built-in templates live there. */
  pluginRoot: string
  home: string | undefined
  /** The project folder the launch itself names (a flag, or the host's environment), or null. */
  root: string | null
  /** The folder the server was started in. */
  cwd: string
  host: HostNotes
  fs: FsLike
  now: () => number
}

export type Message = {
  jsonrpc: '2.0'
  id?: string | number | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

/** The protocol revisions this server answers to, newest first. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const ROOTS_ID = 'roots'
const ROOT_HELP = "The absolute path of the project's root folder: the folder this session is working in."
const NO_ROOT =
  "This host did not say which project is open. Call again with `root`: the absolute path of the project's root folder."

type Dict = Record<string, unknown>
type Schema = { type: 'object'; properties: Dict; required?: readonly string[] }

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`)
}

/** The path a `file:` URI names, or null for any other URI. */
export function pathOfFileUri(uri: string): string | null {
  const match = /^file:\/\/[^/]*(\/.*)$/.exec(uri)
  if (match?.[1] === undefined) return null
  let path: string
  try {
    path = decodeURIComponent(match[1])
  } catch {
    return null
  }
  return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path
}

function withRoot(schema: Schema): Schema {
  return {
    ...schema,
    properties: { ...schema.properties, root: { type: 'string', description: ROOT_HELP } },
    required: [...(schema.required ?? []), 'root'],
  }
}

function reply(id: Message['id'], result: unknown): Message {
  return { jsonrpc: '2.0', id, result }
}

function refuse(id: Message['id'], code: number, message: string): Message {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function textResult(text: string, isError = false): Dict {
  return { content: [{ type: 'text', text }], isError }
}

export function createServer(options: ServerOptions): { handle: (raw: unknown) => Promise<Message[]> } {
  /** Parsed records by path, reused while a file's modification time holds. */
  const parsed = new Map<string, DecisionRecord>()
  let hasClientRoots = false
  let clientRoot: string | null = null

  /**
   * The project folder, when the host says which it is: named at launch,
   * the client's first root, or the folder the server was started in. A
   * host that starts the server inside the plugin (Codex) says nothing, and
   * each call must then carry `root`.
   */
  function knownRoot(): string | null {
    if (options.root !== null) return options.root
    if (clientRoot !== null) return clientRoot
    return isInside(options.cwd, options.pluginRoot) ? null : options.cwd
  }

  function workspaceOf(root: string): Promise<Workspace> {
    return loadWorkspace(options.fs, { root, home: options.home, pluginRoot: options.pluginRoot }, parsed)
  }

  async function listTools(): Promise<Dict[]> {
    const root = knownRoot()
    let kinds = 'The answer lists the kinds of record the project keeps.'
    if (root !== null) {
      try {
        kinds = `The kinds:\n${describeKinds((await workspaceOf(root)).config)}`
      } catch {
        kinds = 'The kinds:\n- adr: Architecture Decision Record (ADR), kept in docs/adr.'
      }
    }
    const schemaOf = (schema: Schema): Schema => (root === null ? withRoot(schema) : schema)
    return [
      {
        name: 'search',
        title: 'Search decision records',
        description:
          "Search this project's decision records (architecture decision records and any other kinds the project keeps). " +
          'Use it before writing a new record, to find one to supersede or amend, and to check what was already decided. ' +
          kinds,
        inputSchema: schemaOf(SEARCH_SCHEMA),
        annotations: { readOnlyHint: true },
      },
      {
        name: 'new',
        title: 'Plan a decision record',
        description:
          'Plan a new decision record: its number, file path, the template to follow, and the exact ratify question to ask the user before writing it. ' +
          'It writes nothing. Call it once the decision and its title are clear; then draft, ask, and write only on Accept or Propose.',
        inputSchema: schemaOf(NEW_SCHEMA),
        annotations: { readOnlyHint: true },
      },
    ]
  }

  async function readTemplate(path: string | null): Promise<string | null> {
    if (path === null) return null
    try {
      return await options.fs.read(path)
    } catch {
      return null
    }
  }

  async function callTool(id: Message['id'], params: Dict): Promise<Message> {
    const name = params.name
    if (name !== 'search' && name !== 'new') return refuse(id, -32602, `Unknown tool: ${String(name)}`)
    const input = isDict(params.arguments) ? params.arguments : {}
    const told = knownRoot()
    let root = told
    if (root === null) {
      if (typeof input.root !== 'string' || !isAbsolute(input.root)) return reply(id, textResult(NO_ROOT, true))
      root = normalize(input.root)
      if (!(await options.fs.exists(root))) return reply(id, textResult(`There is no folder ${root}.`, true))
    }
    try {
      const workspace = await workspaceOf(root)
      if (name === 'search') {
        const found = searchAnswer(workspace, input)
        // Without a root at list time the description could not name the kinds.
        return reply(id, textResult(told === null ? `${found}\n\nKinds:\n${describeKinds(workspace.config)}` : found))
      }
      const kind =
        typeof input.kind === 'string'
          ? workspace.config.kinds.find(one => one.id === input.kind)
          : workspace.config.kinds[0]
      const template = await readTemplate(kind?.templatePath ?? null)
      return reply(id, textResult(newAnswer(workspace, input, template, options.now(), options.host)))
    } catch (err) {
      return reply(id, textResult(`Could not read the records: ${(err as Error).message}`, true))
    }
  }

  /** The client's answer to `roots/list`: its first folder is the project. */
  function takeRoots(result: unknown): Message[] {
    const before = knownRoot()
    const roots = isDict(result) && Array.isArray(result.roots) ? result.roots : []
    clientRoot = null
    for (const one of roots) {
      const path = isDict(one) && typeof one.uri === 'string' ? pathOfFileUri(one.uri) : null
      if (path !== null) {
        clientRoot = normalize(path)
        break
      }
    }
    // The tools were described for another project, or for none.
    return knownRoot() === before ? [] : [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }]
  }

  function askRoots(): Message[] {
    return hasClientRoots && options.root === null ? [{ jsonrpc: '2.0', id: ROOTS_ID, method: 'roots/list' }] : []
  }

  async function handle(raw: unknown): Promise<Message[]> {
    if (!isDict(raw)) return [refuse(null, -32600, 'Invalid Request')]
    const id = raw.id as Message['id']
    const method = raw.method
    if (typeof method !== 'string') {
      // An answer to the one request this server makes.
      return id === ROOTS_ID && 'result' in raw ? takeRoots(raw.result) : []
    }
    const params = isDict(raw.params) ? raw.params : {}
    const isRequest = id !== undefined && id !== null
    switch (method) {
      case 'initialize': {
        if (!isRequest) return []
        const wanted = params.protocolVersion
        const capabilities = isDict(params.capabilities) ? params.capabilities : {}
        hasClientRoots = isDict(capabilities.roots)
        return [
          reply(id, {
            protocolVersion: typeof wanted === 'string' && PROTOCOL_VERSIONS.includes(wanted) ? wanted : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'decision-records', title: 'Decision Records', version: options.version },
            instructions:
              "Finds this project's decision records and plans new ones. Call `search` before writing a record, " +
              'and `new` for its number, file path, template and the question to ask the user first.',
          }),
        ]
      }
      case 'notifications/initialized':
      case 'notifications/roots/list_changed':
        return askRoots()
      case 'ping':
        return isRequest ? [reply(id, {})] : []
      case 'tools/list':
        return isRequest ? [reply(id, { tools: await listTools() })] : []
      case 'tools/call':
        return isRequest ? [await callTool(id, params)] : []
      default:
        return isRequest ? [refuse(id, -32601, `Method not found: ${method}`)] : []
    }
  }

  return { handle }
}
