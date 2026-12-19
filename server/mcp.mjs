#!/usr/bin/env node
// Starts the decision-records MCP server on stdin and stdout. Claude Code,
// Codex and Gemini CLI each launch this file from their own manifest.
//
//   node server/mcp.mjs [--host=claude] [--root=/path/to/project]
//
// It has no dependencies. Node runs the TypeScript in `server/` and `lib/`
// as written, which takes Node 22.18 or later.

import { access, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

let createServer
try {
  ;({ createServer } = await import('./protocol.ts'))
} catch (err) {
  process.stderr.write(
    `decision-records: the MCP server could not start on Node ${process.versions.node}; it needs Node 22.18 or later.\n${err?.message ?? err}\n`,
  )
  process.exit(1)
}

function flag(name) {
  const prefix = `--${name}=`
  const found = process.argv.slice(2).find(arg => arg.startsWith(prefix))
  return found === undefined ? undefined : found.slice(prefix.length)
}

async function version() {
  try {
    return String(JSON.parse(await readFile(join(pluginRoot, 'plugin.json'), 'utf8')).version ?? '0.0.0')
  } catch {
    return '0.0.0'
  }
}

/** Node's file system, as the record library reads it. */
const fs = {
  exists: async path => {
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  },
  read: path => readFile(path, 'utf8'),
  list: async path => {
    const entries = []
    for (const entry of await readdir(path, { withFileTypes: true })) {
      let info
      try {
        info = await stat(join(path, entry.name)) // follows a link to what it names
      } catch {
        continue // a link to nothing
      }
      entries.push({
        name: entry.name,
        kind: info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other',
        mtimeMs: info.mtimeMs,
        isLink: entry.isSymbolicLink() && info.isFile(),
      })
    }
    return entries
  },
}

// Under Claude Code the plugin's hooks module runs beside this server: it
// checks a new record's write and files the answer to AskUserQuestion.
const isClaude = flag('host') === 'claude'
const named = flag('root') ?? (isClaude ? process.env.CLAUDE_PROJECT_DIR : undefined)

const server = createServer({
  version: await version(),
  pluginRoot,
  home: homedir(),
  root: named === undefined || named === '' ? null : resolve(named),
  cwd: process.cwd(),
  host: isClaude ? { askTool: 'AskUserQuestion', gated: true } : { askTool: null, gated: false },
  fs,
  now: () => Date.now(),
})

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

createInterface({ input: process.stdin }).on('line', line => {
  if (line.trim() === '') return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }
  server.handle(message).then(
    out => out.forEach(send),
    err => {
      if (message?.id !== undefined && message?.id !== null) {
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: String(err?.message ?? err) } })
      }
    },
  )
})
