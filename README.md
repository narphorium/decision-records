# Decision Records

A plugin for Claude Code, Codex, and Gemini CLI that keeps decision records: Architecture Decision Records by default, or any kinds of record you configure, each with its own folder, naming scheme, and template.

In all three:

- **Tools for the agent.** `search` finds existing records (to supersede, amend, or avoid repeating), and `new` hands over the next number, file path, filled-in template, and the exact ratify question. Both come from a small MCP server the plugin starts with Node.
- **A skill**, `record-decision`, that walks the agent through the whole flow: find related records, draft one, ask you to ratify it, then write it.

In Claude Code, where the plugin is also a [mod](https://code.claude.com/docs/en/plugins/mods/overview):

- **Ratify before writing.** When Claude writes a new record, the plugin holds the write and asks you `Record ADR-0042: Use Postgres?` with Accept, Propose, Revise, and Don't record. Your answer sets the record's status. Nothing is written without an answer.
- **Checks the record first.** A number another record already holds, or a template section left out, is refused with a reason Claude can act on, before you are asked anything.
- **Recall while you design.** When you're designing or deciding something, the records that bear on it are put in front of Claude with your prompt, along with an instruction to say so if a proposal contradicts one. A row above the prompt shows which records it found.
- **`/records`** opens a pane to search and read your records: filter by kind and status, open one to read it a section at a time, follow links between records, and add one to the prompt.

In Codex and Gemini CLI the skill still asks you before it writes a record, but nothing holds the write if the agent skips the question: see [Other hosts](docs/other-hosts.md).

## Requirements

- **Node.js 22.18 or later**, on the `PATH` the host starts with, for the `search` and `new` tools. There are no packages to install. Without Node the tools are missing; in Claude Code the gate, recall, and pane still work.
- **Claude Code 2.1.287 or later**, for the gate, recall, and pane.

## Install

```bash
claude plugin marketplace add /path/to/decision-records    # or the repository's URL
claude plugin install decision-records@decision-records
```

Or load it for one session while trying it out:

```bash
claude --plugin-dir /path/to/decision-records
```

For Codex and Gemini CLI, see [Other hosts](docs/other-hosts.md).

## Configure

With no configuration, the project keeps one kind of record: ADRs in `docs/adr`, named `ADR-0001-some-title.md`, from the built-in template in [`templates/adr.md`](templates/adr.md).

To change that, write `<project>/.claude/decision-records.json` (or `~/.claude/decision-records.json` for every project). It lists the kinds of record the project keeps:

```jsonc
{
  "kinds": [
    {
      "id": "adr", // a kind with id "adr" starts from the built-in ADR kind
      "dir": "docs/decisions", // so this is all it takes to move the folder
    },
  ],
}
```

[Configuration](docs/configuration.md) covers every field, naming schemes, templates, and turning recall off. [`examples/`](examples) has ready-made configs for MADR, adr-tools, design decisions, and dated RFCs.

## Documentation

- [Configuration](docs/configuration.md): kinds, recall, naming schemes, templates, examples
- [How it works](docs/how-it-works.md): the gate, recall, and their limits
- [The `/records` pane](docs/records-pane.md): what it shows, keys, and where it draws
- [Other hosts](docs/other-hosts.md): installing in Codex and Gemini CLI, and what works there
- [Development](docs/development.md): validating, testing, and the desktop app's bundled engine
