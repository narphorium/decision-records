// The `/records` pane's drawing: a search field and filters over a list of
// records, and a reader that shows one record a section at a time. Pure:
// the hooks module reads the state and hands in what to draw and what each
// control does.

import type { Elements } from 'claude-code'

import { neighborsOf, type Graph } from '../lib/graph.ts'
import { basename } from '../lib/paths.ts'
import { linkRecords, type DecisionRecord } from '../lib/records.ts'
import { searchRecords } from '../lib/search.ts'
import type { Workspace } from '../lib/workspace.ts'

// No `Link`: the desktop app's engine refuses a Link whose href is not
// https:, and a record is a file. "Open file" is a Button instead.
export type Kit = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Input' | 'Select' | 'Markdown'>

/** `Markdown` draws at most 10,000 characters. */
const MARKDOWN_LIMIT = 9_500
const LIST_LIMIT = 200

/**
 * An element key for a record: short and made of letters, digits, `_` and
 * `-`. The desktop app rewrites any other key into that alphabet and cuts it
 * at 64 characters, so a key built from a path stops matching its handler.
 */
export function keyOf(prefix: string, path: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < path.length; i++) {
    hash ^= path.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${prefix}-${hash.toString(36)}`
}

/** The theme colour a status reads in: settled green, open amber, retired grey. */
export function statusColor(statusKey: string): string | undefined {
  const key = statusKey.toLowerCase()
  if (/^(accepted|active|approved|done)$/.test(key)) return 'success'
  if (/^(proposed|draft|open|revised|planning)$/.test(key)) return 'warning'
  if (/^(superseded|deprecated|rejected|withdrawn)$/.test(key)) return 'inactive'
  return undefined
}

function clip(text: string, width: number): string {
  if (width <= 1) return ''
  return text.length <= width ? text : `${text.slice(0, width - 1)}…`
}

/** An `@` mention of a file for the prompt box, quoted when the path has spaces. */
export function mentionOf(path: string): string {
  return /\s/.test(path) ? `@"${path}" ` : `@${path} `
}

export type SectionTab = { label: string; body: string }

/** The tabs the reader shows: the text above the first section, then each `##` section. */
export function tabsOf(record: DecisionRecord): SectionTab[] {
  const tabs = record.sections.map(section => ({ label: section.heading, body: section.body }))
  return record.intro === '' ? tabs : [{ label: 'Summary', body: record.intro }, ...tabs]
}

export function statusOptions(workspace: Workspace): { value: string; label: string }[] {
  const seen = new Map<string, string>()
  for (const kind of workspace.config.kinds) {
    for (const status of kind.statuses) if (!seen.has(status.toLowerCase())) seen.set(status.toLowerCase(), status)
  }
  for (const record of workspace.records) {
    const key = record.statusKey.toLowerCase()
    if (key !== '' && !seen.has(key)) seen.set(key, record.statusKey)
  }
  return [{ value: 'all', label: 'All' }, ...[...seen].map(([value, label]) => ({ value, label }))]
}

export type ListModel = {
  workspace: Workspace
  query: string
  kind: string
  status: string
  width: number
}

export type ListActions = {
  setQuery: (value: string) => void
  setKind: (value: string) => void
  setStatus: (value: string) => void
  open: (path: string) => void
}

export function listTree(kit: Kit, model: ListModel, act: ListActions) {
  const { Box, Text, Button, Input, Select } = kit
  const { workspace, query, kind, status, width } = model
  const hits = searchRecords(workspace.records, { query, kind, status })
  const shown = hits.slice(0, LIST_LIMIT)
  const refWidth = Math.max(0, ...shown.map(hit => hit.record.ref.length))
  const statusWidth = Math.min(12, Math.max(0, ...shown.map(hit => hit.record.statusKey.length)))
  const titleWidth = width - refWidth - statusWidth - 6
  const source = workspace.config.source.startsWith('/') ? basename(workspace.config.source) : workspace.config.source
  return (
    <Box flexDirection="column">
      <Input
        key="query"
        label="Search"
        placeholder="words, a number, or a reference"
        value={query}
        submitLabel="open first"
        autoFocus
        onInput={value => act.setQuery(value)}
        onSubmit={value => {
          const first = searchRecords(workspace.records, { query: value, kind, status, limit: 1 })[0]
          if (first !== undefined) act.open(first.record.path)
        }}
      />
      <Box flexDirection="row" columnGap={3}>
        {workspace.config.kinds.length > 1 && (
          <Select
            key="kind"
            label="Kind"
            value={kind}
            options={[
              { value: 'all', label: 'All' },
              ...workspace.config.kinds.map(one => ({ value: one.id, label: one.label })),
            ]}
            onSelect={value => act.setKind(value)}
          />
        )}
        <Select
          key="status"
          label="Status"
          value={status}
          options={statusOptions(workspace)}
          onSelect={value => act.setStatus(value)}
        />
      </Box>
      <Text dimColor>{clip(`${hits.length} of ${workspace.records.length} records · ${source}`, width)}</Text>
      {shown.length === 0 && (
        <Text dimColor>
          {workspace.records.length === 0
            ? clip(`No records yet in ${workspace.config.kinds.map(one => one.dirPath).join(', ')}`, width)
            : 'Nothing matches.'}
        </Text>
      )}
      {shown.map((hit, i) => (
        <Box key={keyOf('row', hit.record.path)} flexDirection="row" columnGap={1}>
          {i < 9 ? (
            <Button
              key={keyOf('open', hit.record.path)}
              plain
              label={hit.record.ref.padEnd(refWidth)}
              hotkey={String(i + 1)}
              onPress={() => act.open(hit.record.path)}
            />
          ) : (
            <Button
              key={keyOf('open', hit.record.path)}
              plain
              label={`   ${hit.record.ref.padEnd(refWidth)}`}
              onPress={() => act.open(hit.record.path)}
            />
          )}
          <Text>{clip(hit.record.title, titleWidth).padEnd(Math.max(0, titleWidth))}</Text>
          <Text color={statusColor(hit.record.statusKey)}>{clip(hit.record.statusKey, statusWidth)}</Text>
        </Box>
      ))}
      {hits.length > shown.length && <Text dimColor>{`… and ${hits.length - shown.length} more; narrow the search`}</Text>}
      {workspace.problems.map((problem, i) => (
        <Text key={`problem-${i}`} color="yellow">
          {clip(`! ${problem}`, width)}
        </Text>
      ))}
    </Box>
  )
}

export type RecordModel = {
  workspace: Workspace
  graph: Graph
  record: DecisionRecord
  section: number
  width: number
}

export type RecordActions = {
  back: () => void
  mention: () => void
  openFile: () => void
  showSection: (index: number) => void
  open: (path: string) => void
}

export function recordTree(kit: Kit, model: RecordModel, act: RecordActions) {
  const { Box, Text, Button, Markdown } = kit
  const { workspace, record, width } = model
  const tabs = tabsOf(record)
  const linksTab = tabs.length
  const at = Math.min(model.section, linksTab)
  const tab = tabs[at]
  const { outgoing, incoming } = neighborsOf(model.graph, record, workspace.records)
  const linked = linkRecords(tab?.body ?? '', record, workspace.records)
  const body =
    linked.text.length > MARKDOWN_LIMIT
      ? `${linked.text.slice(0, MARKDOWN_LIMIT)}\n\n*… cut short here; open the file for the rest.*`
      : linked.text
  const relations = ['supersedes', 'superseded_by', 'amends', 'amended_by']
    .map(key => [key, record.frontmatter[key] ?? ''] as const)
    .filter(([, value]) => value !== '' && value !== 'null')
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={3}>
        <Button key="back" plain hotkey="b" label="Back" onPress={() => act.back()} />
        <Button key="mention" plain hotkey="p" label="Add to prompt" onPress={() => act.mention()} />
        <Button key="open-file" plain hotkey="o" label="Open file" onPress={() => act.openFile()} />
      </Box>
      <Text bold>{clip(`${record.ref} · ${record.title}`, width)}</Text>
      <Text dimColor>{clip([record.status || 'no status', record.date].filter(part => part !== '').join(' · '), width)}</Text>
      {relations.map(([key, value]) => (
        <Text key={`rel-${key}`} dimColor>
          {clip(`${key.replace('_', ' ')}: ${value}`, width)}
        </Text>
      ))}
      <Box flexDirection="row" columnGap={2} flexWrap="wrap">
        {[...tabs, { label: `Links ${incoming.length + outgoing.length}`, body: '' }].map((one, i) =>
          i < 9 ? (
            <Button
              key={`tab-${i}`}
              plain
              label={one.label}
              hotkey={String(i + 1)}
              dimColor={i !== at}
              onPress={() => act.showSection(i)}
            />
          ) : (
            <Button key={`tab-${i}`} plain label={one.label} dimColor={i !== at} onPress={() => act.showSection(i)} />
          ),
        )}
      </Box>
      <Text> </Text>
      {at === linksTab ? (
        <Box flexDirection="column">
          {(
            [
              ['Cited by', incoming, 'in'],
              ['Cites', outgoing, 'out'],
            ] as const
          ).map(([title, list, prefix]) => (
            <Box key={`links-${prefix}`} flexDirection="column" marginBottom={1}>
              <Text bold>{`${title} (${list.length})`}</Text>
              {list.length === 0 && <Text dimColor>None.</Text>}
              {list.map(one => (
                <Box key={keyOf(`${prefix}-row`, one.record.path)} flexDirection="row" columnGap={1}>
                  <Button key={keyOf(prefix, one.record.path)} plain label={one.record.ref} onPress={() => act.open(one.record.path)} />
                  {one.kind !== 'cites' && <Text color="warning">{one.kind}</Text>}
                  <Text>{clip(one.record.title, width - one.record.ref.length - (one.kind === 'cites' ? 2 : one.kind.length + 3))}</Text>
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      ) : tab === undefined ? (
        <Text dimColor>This record has no sections.</Text>
      ) : (
        <Markdown
          key={`body-${at}`}
          text={body === '' ? '*(empty)*' : body}
          pressableLinks={[...linked.targets.keys()].slice(0, 256)}
          onLinkPress={link => {
            const target = linked.targets.get(link.href)
            if (target !== undefined) act.open(target.path)
          }}
        />
      )}
    </Box>
  )
}

export type Recalled = { ref: string; title: string; status: string; path: string }

export type BandActions = {
  open: (path: string) => void
  dismiss: () => void
}

/**
 * The band above the prompt while recall has records in play: their
 * references, with titles when the row has room. A press opens the record.
 */
export function bandTree(kit: Pick<Kit, 'Box' | 'Text' | 'Button'>, recalled: readonly Recalled[], width: number, act: BandActions) {
  const { Box, Text, Button } = kit
  const lead = 'Decisions in play:'
  const room = width - lead.length - 6 - recalled.length * 2
  const refsOnly = recalled.reduce((sum, one) => sum + one.ref.length, 0)
  const perTitle = Math.floor((room - refsOnly) / Math.max(1, recalled.length)) - 1
  const label = (one: Recalled) => (perTitle >= 12 ? `${one.ref} ${clip(one.title, perTitle)}` : one.ref)
  return (
    <Box flexDirection="row" columnGap={2}>
      <Text dimColor>{lead}</Text>
      {recalled.map(one => (
        <Button key={keyOf('recall', one.path)} plain label={label(one)} onPress={() => act.open(one.path)} />
      ))}
      <Button key="recall-dismiss" plain role="dismiss" label="✕" onPress={() => act.dismiss()} />
    </Box>
  )
}
