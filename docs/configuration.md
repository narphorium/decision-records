# Configuration

With no configuration, the project keeps one kind of record: ADRs in `docs/adr`, named `ADR-0001-some-title.md`, from the built-in template in [`templates/adr.md`](../templates/adr.md).

To change that, write a config file. The first one found wins:

1. `<project>/.claude/decision-records.json`
2. `~/.claude/decision-records.json`
3. the built-in default

Codex and Gemini CLI read the same file from the same places. Recall, and the enforcement of `ratify` and `checkSections`, are Claude Code only; on [other hosts](other-hosts.md) the `new` tool tells the agent to ask the question and keep the template's sections, and nothing checks that it did.

The file is JSON and may contain `//` comments. It lists the kinds of record the project keeps:

```jsonc
{
  "kinds": [
    {
      "id": "adr",                       // a kind with id "adr" starts from the built-in ADR kind
      "dir": "docs/decisions",           // so this is all it takes to move the folder
    },
  ],
}
```

A config may leave out `kinds` (keeping the built-in ADR kind) and set only `recall`:

```jsonc
{ "recall": { "mode": "off" } }
```

When the config has a problem, the plugin says so in the transcript when the session starts and uses what it could read; the `/records` pane lists the problems too.

## Recall fields

| Field | Default | Meaning |
| --- | --- | --- |
| `mode` | `auto` | `auto` looks up related records for prompts that look like design work; `off` never does. |
| `model` | `haiku` | The model that judges whether you're designing, and which records matter. An alias or a full id. |
| `max` | `5` | How many records Claude gets at most, per prompt. |

## Kind fields

| Field | Default | Meaning |
| --- | --- | --- |
| `id` | required | Short key, lowercase: `adr`. Used by the search tool and the pane's filter. |
| `label` | `ADR`, or the id in capitals | What a record is called in a reference: `ADR` gives `ADR-0042`. |
| `name` | `Architecture Decision Record`, or the label | The long name. |
| `description` | | When to write this kind rather than another. Claude reads it to choose. |
| `dir` | `docs/adr`; required for other kinds | The folder: relative to the project root, `~/…`, or absolute. |
| `filename` | `ADR-{number:4}-{slug}.md`, or `<LABEL>-{number:4}-{slug}.md` | The naming scheme. See below. |
| `template` | `builtin:adr` for `adr`, else none | A Markdown template: relative to the config file, `~/…`, absolute, or one that ships with the plugin (`builtin:adr`, `builtin:design-decision`). `null` for none. |
| `statuses` | `Proposed, Accepted, Rejected, Deprecated, Superseded` | The statuses a record may hold, in the order the pane lists them. |
| `acceptStatus` | `Accepted` | The status written when you answer Accept. |
| `proposeStatus` | `Proposed` | The status written when you answer Propose. |
| `question` | `Record {ref}: {title}?` | The ratify question. Tokens: `{ref}`, `{title}`, `{label}`, `{name}`. |
| `ratify` | `true` | Hold a new record's write until you answer. |
| `checkSections` | `true` | Refuse a new record that leaves out one of the template's `##` sections. |

## Naming schemes

A scheme is a file name with tokens in it. The same pattern finds the existing records in the folder and names the next one.

| Token | Meaning |
| --- | --- |
| `{number}` | The record's number. `{number:4}` pads it to four digits. |
| `{slug}` | The title in kebab case: `use-postgres`. |
| `{date}` | The day it was written: `2026-10-05`. |

A scheme needs `{number}` or `{slug}`. Files in the folder that don't match the scheme are not records and are left alone, so two kinds can share a folder with different prefixes.

Numbers are checked only for taken numbers. Gaps are allowed, since a plan can reserve a number before its record is written.

## Templates

A template is the record's skeleton: frontmatter, an `# H1` title, and `##` sections, with guidance for Claude in between. When Claude plans a record, the plugin fills `{title}`, `{date}`, `{ref}`, `{number}`, and `{status}`, and leaves any other braces for Claude to replace. With `checkSections` on, a new record must keep every `##` section of the template. It may add sections of its own.

Two templates ship with the plugin, in [`templates/`](../templates):

- `builtin:adr`: Context, Decision, Alternatives Rejected, Consequences, References.
- `builtin:design-decision`: Context, Decision, Open Questions, Consequences, References. A design decision records a direction and what it deliberately leaves open: anything not listed under Open Questions is decided.

Status is read from the frontmatter's `status:` line, or from the first line of a `## Status` section (adr-tools writes it that way), and written back to the same place.

## Examples

[`examples/`](../examples) has configs for common layouts:

- [`design-decisions.json`](../examples/design-decisions.json): ADRs plus design decisions in `docs/design-decisions`, both from built-in templates
- [`madr.json`](../examples/madr.json): MADR, `docs/decisions/0001-title.md`, with [`templates/madr.md`](../examples/templates/madr.md)
- [`adr-tools.json`](../examples/adr-tools.json): adr-tools, `doc/adr/0001-title.md`, status in a section
- [`dated-rfcs.json`](../examples/dated-rfcs.json): ADRs plus date-named RFCs with their own statuses, with [`templates/rfc.md`](../examples/templates/rfc.md)

Copy one to `<project>/.claude/decision-records.json`. Template paths in it are relative to that file, so an example that names a template needs that file copied too, from [`examples/templates/`](../examples/templates) to `<project>/.claude/templates/`. These templates are yours to edit once copied; unlike the built-in ones, they don't change when the plugin updates.
