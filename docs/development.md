# Development

```bash
claude plugin validate .     # what the module hooks and calls, and anything the engine would refuse
claude plugin test .         # tests/*.test.ts
claude --plugin-dir .        # reloads on save
```

The Claude desktop app bundles its own Claude Code, often a few releases behind the terminal's, and that older engine can be stricter: 2.1.286 refuses a pane that holds a `Link` to anything but `https:`. Run the tests with its binary too:

```bash
"$HOME/Library/Application Support/Claude/claude-code/<version>/<build>/claude.app/Contents/MacOS/claude" plugin test .
```

The desktop app also runs an installed plugin from the copy made when it was installed, so after a change, bump the version in `.claude-plugin/plugin.json`, uninstall and install again, and start a new Code session.

`tsconfig.json` extends the declarations Claude Code writes into `.claude-plugin/types/` when it loads the plugin from a folder (`--plugin-dir`, or hot reloading), so `tsc -p .` type-checks once it has loaded once.

## Layout

- `lib/`: the parsing, naming, config, search, recall, and gate logic. Plain TypeScript with no mods API and no Node imports, so the mod and the MCP server both use it.
- `hooks/`: the Claude Code mod. `hooks/register.tsx` is the only file that talks to Claude Code.
- `server/`: the MCP server every host starts. `protocol.ts` turns JSON-RPC messages into answers and is tested in `tests/server.test.ts`; `mcp.mjs` gives it stdin, stdout, and Node's file system.

## Other hosts

`plugin.json`, `mcp.json`, and `.agents/plugins/marketplace.json` are for Codex; `gemini-extension.json` is for Gemini CLI. See [Other hosts](other-hosts.md). The version is written in three places and they should agree: `.claude-plugin/plugin.json`, `plugin.json`, and `gemini-extension.json`.

`hooks/hooks.json` keeps an empty `hooks` object beside `modules` because Gemini CLI reads the same file and warns when `hooks` is missing. `plugin.json` sets `extensions.com.openai.hooks` to an empty object so Codex does not read that file at all.

To try the server without a host, send it JSON-RPC lines from a project folder:

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search","arguments":{}}}' | node /path/to/decision-records/server/mcp.mjs
```
