# Other hosts

The repository is a plugin for three hosts at once. Each reads its own manifest, and all three start the same MCP server and load the same skill.

| Host | Manifest | Tools (`search`, `new`) | Skill | Gate, recall, `/records` pane |
| --- | --- | --- | --- | --- |
| Claude Code | `.claude-plugin/plugin.json` | Yes | Yes | Yes |
| Codex, and Codex in the ChatGPT desktop app | `plugin.json`, `mcp.json` | Yes | Yes | No |
| Gemini CLI | `gemini-extension.json` | Yes | Yes | No |

The gate, recall, and the pane are the Claude Code [mod](https://code.claude.com/docs/en/plugins/mods/overview) in `hooks/`, and the other hosts have nothing that runs it. There, the `record-decision` skill still shows you the draft and asks the ratify question before it writes, but nothing holds the write if the agent skips the question, and the agent sets the record's status itself.

The MCP server needs Node 22.18 or later on your `PATH`. It has no other dependencies.

## Codex

```bash
codex plugin marketplace add narphorium/decision-records
codex plugin add decision-records@decision-records
```

Codex starts the server inside the plugin's folder and does not tell it which project is open, so there the tools take one more argument, `root`, and the agent passes the project's folder with each call.

## Gemini CLI

```bash
gemini extensions install https://github.com/narphorium/decision-records
```

Gemini CLI asks you to confirm before it installs. While working on the plugin, `gemini extensions link /path/to/decision-records` loads it from a local clone instead of a copy.

## Configuration

Every host reads the same [config file](configuration.md): `<project>/.claude/decision-records.json`, then `~/.claude/decision-records.json`. The `.claude` folder is only where the file lives; Codex and Gemini CLI read it through the server.

## Running the server yourself

Any MCP client that starts a local server can use it:

```bash
node /path/to/decision-records/server/mcp.mjs --root=/path/to/project
```

Without `--root`, the project is the client's first root if it reports roots, and otherwise the folder the server was started in.
