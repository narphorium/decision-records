---
name: record-decision
description: Write a decision record (an ADR, or any other kind the project keeps) for a decision made in the conversation. Finds related records, follows the project's template and naming scheme, and asks the user to ratify the record before writing it. Use when the user asks to record, document, or write up a decision, or to supersede or amend an existing record.
---

# Record a decision

A decision record captures one decision: the situation that forced it, what was chosen and why, what was rejected, and what it costs. This project keeps its records with the `decision-records` plugin, which knows the kinds of record (ADRs by default), where each lives, its naming scheme, and its template.

Recording a decision is itself a decision, and it belongs to the user. Draft, show, ask, and write only on their answer.

The plugin's two tools, `search` and `new`, come from its `decision-records` MCP server. Their full names carry a prefix that differs by host (in Claude Code, `mcp__plugin_decision-records_decision-records__search`); use the names the host lists. If a tool asks for `root`, pass the absolute path of the project's root folder.

## 1. Understand the decision

From the conversation, work out what was decided, what problem forced it, which alternatives came up and why they lost, and what follows from it. Read the code the decision touches when that sharpens any of these. Ask the user only for what the conversation and the code cannot tell you.

## 2. Look for related records

Call the `search` tool with words from the decision and `include: "context"`, and again with `status: "Accepted"` if the first search is broad. Decide which of these it is:

- **New**: nothing covers it.
- **Supersedes** an existing record: the new one replaces it. The old record takes the kind's superseded status, and each record names the other.
- **Amends** an existing record: the decision adds to or narrows one. Write a new record that says what it amends. Do not append a new decision to an accepted record.
- **Already recorded**: say so, and stop.

When the project keeps several kinds, the search tool's description says what each is for. Pick the kind whose description fits.

## 3. Plan the record

Call the `new` tool with the title and, if there are several kinds, the `kind`. It returns:

- the reference and file path the record must have (the next free number),
- the ratify question, word for word,
- the template, filled with the title and date.

Use exactly the path, question, and template it gives. In Claude Code the plugin refuses a write whose number is already taken or that leaves out a template section. On a host where nothing checks the write, `new` says so, and keeping to them is up to you.

## 4. Draft it

Follow the template: every `##` section it has, in its order, with nothing added or renamed. Replace the template's guidance comments with the record's text. Keep it short: a few sentences per prose section, one line per alternative or consequence. Put links to related records, documents, and code in the template's references section, if it has one.

Show the draft to the user in the conversation.

## 5. Ask for ratification

Ask the ratify question exactly as `new` gave it. In Claude Code, ask with AskUserQuestion and the header `new` named. On another host, use its tool for asking the user a question if it has one; otherwise ask in the conversation and wait for the answer. Offer these four options:

- **Accept**: write it with the kind's accepted status.
- **Propose**: write it with the kind's proposed status.
- **Revise**: take their notes, re-draft, show it, and ask again.
- **Don't record**: write nothing.

Keep the question's wording. Some projects open it with a marker that other tools file the answer by.

## 6. Write it

On Accept or Propose, write the file at the path `new` gave. In Claude Code the plugin sets the status from the answer; on another host, write the status the answer chose yourself. If the record supersedes another, set the old record's status to the kind's superseded status and point it at the new one in the same turn: one answer covers both files. Spell the status exactly as the list `new` gave spells it (`Superseded`, or `superseded` in a project that keeps its statuses lowercase).

If a write is refused, the refusal says why and what to do. Fix that and write again; do not ask the user a second time for the same record unless they chose Revise.

## Without the plugin

If the `search` and `new` tools are not available, find the records folder yourself (`docs/adr`, `doc/adr`, `docs/decisions`, or files named like `ADR-0001-*.md`), use the next number after the highest, follow the most recent record's structure, and ask "Record ADR-NNNN: {title}?" with the same four options before writing.
