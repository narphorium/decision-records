# The `/records` pane

`/records` opens it; `/records postgres` opens it with a search, and `/records ADR-0042` opens that record.

The pane draws differently in the terminal and in the desktop app's Code tab, since the desktop app sets text in a proportional font with native controls:

| | Terminal | Desktop app |
| --- | --- | --- |
| List | One row per record, columns aligned | Grouped by kind; each record is its reference, status and date, then its whole title |
| Status | Coloured: settled, open, retired | The same, as a badge |
| Record | Title, status, sections as tabs | A header card with status, date, and what it supersedes, amends, or is superseded by; sections as tabs |
| Links | A **Links** tab listing what cites the record and what it cites | The same lists under a drawing of the record's neighbourhood |
| Map | — | **Map** draws every record on one axis with an arc for each link; hover a record to light up its links |

Status colours: Accepted (and active, approved, done) is green; Proposed (and draft, open, revised) is amber; Superseded, Deprecated, Rejected and Withdrawn are grey.

The link graph comes from the records themselves: a link to another record in a record's text is a citation, and `supersedes:`, `superseded_by:`, `amends:` and `amended_by:` in the frontmatter, or a status such as "Superseded by [[ADR-0033]]", are relations, drawn in the accent colour.

## Keys

| In the list | |
| --- | --- |
| Type | Search: every word must appear; a number finds that record |
| Enter | Open the first result |
| `1`–`9` | Open that row (when the search field isn't focused) |
| `m` | Map or list (desktop app) |
| Click a title | Open it (desktop app) |

| Reading a record | |
| --- | --- |
| `1`–`9` | Show that section, or the Links tab |
| `b` or Esc | Back to the list |
| `p` | Add the record to the prompt as an `@` mention |
| `o` | Open the file in its default app |
| Links | Click a link to another record to open it |

## Where it draws

The pane and the recall row draw in the terminal and the Claude desktop app's Code tab. In the VS Code extension's chat panel, `claude -p`, and the Agent SDK, the gate, recall, and tools still work but nothing is drawn.

Codex and Gemini CLI have no pane and no recall row: see [Other hosts](other-hosts.md).
