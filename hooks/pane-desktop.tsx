// The `/records` pane as the desktop app draws it. The app sets text in a
// proportional font with native controls, so the terminal's space-aligned
// columns would come out ragged: here each record is two lines (reference and
// status, then the whole title), records are grouped by kind, and the link
// graph is drawn with the desktop-only `Svg` element.

import type { Elements } from 'claude-code'

import type { Kind } from '../lib/config.ts'
import { neighborsOf, type Graph, type Neighbor } from '../lib/graph.ts'
import { mapSvg, neighborhoodSvg, type MapGroup } from '../lib/graph-svg.ts'
import { fileUrl } from '../lib/paths.ts'
import { linkRecords, type DecisionRecord } from '../lib/records.ts'
import { searchRecords } from '../lib/search.ts'
import type { Workspace } from '../lib/workspace.ts'
import { keyOf, statusColor, statusOptions, tabsOf, type ListActions, type RecordActions } from './pane.tsx'

export type DesktopKit = Pick<Elements['desktop'], 'Box' | 'Text' | 'Button' | 'Input' | 'Select' | 'Markdown' | 'Svg'>

/** `Markdown` draws at most 10,000 characters. */
const MARKDOWN_LIMIT = 9_500
const LIST_LIMIT = 200
/** About how wide one cell of the pane is on the desktop app, in CSS pixels. */
const CELL_PX = 8

function plural(kind: Kind): string {
  return kind.name.endsWith('s') ? kind.name : `${kind.name}s`
}

function linkLabel(text: string): string {
  return text.replace(/[[\]]/g, '')
}

/** A status as a reader wants it: wikilinks reduced to their labels. */
function plainStatus(status: string): string {
  return status.replace(/\[\[([^\]|]+?)\\?(?:\|([^\]]*))?\]\]/g, (_whole, target: string, label?: string) => label ?? target)
}

export type DesktopListModel = {
  workspace: Workspace
  graph: Graph
  query: string
  kind: string
  status: string
  mode: string
  columns: number
}

export type DesktopListActions = ListActions & { setMode: (mode: string) => void }

export function desktopListTree(kit: DesktopKit, model: DesktopListModel, act: DesktopListActions) {
  const { Box, Text, Button, Input, Select, Markdown, Svg } = kit
  const { workspace, query, kind, status, mode } = model
  const hits = searchRecords(workspace.records, { query, kind, status })
  const shown = hits.slice(0, LIST_LIMIT)
  const isMap = mode === 'map'
  const groups: { kind: Kind | null; records: DecisionRecord[] }[] =
    query.trim() === ''
      ? workspace.config.kinds.map(one => ({ kind: one, records: shown.map(hit => hit.record).filter(r => r.kindId === one.id) }))
      : [{ kind: null, records: shown.map(hit => hit.record) }]
  let hotkeys = 0

  const row = (record: DecisionRecord) => {
    const href = fileUrl(record.path)
    const hotkey = hotkeys < 9 ? String(++hotkeys) : undefined
    return (
      <Box key={keyOf('row', record.path)} flexDirection="column" marginBottom={1}>
        <Box flexDirection="row" columnGap={1}>
          {hotkey === undefined ? (
            <Button key={keyOf('open', record.path)} plain label={record.ref} onPress={() => act.open(record.path)} />
          ) : (
            <Button key={keyOf('open', record.path)} plain label={record.ref} hotkey={hotkey} onPress={() => act.open(record.path)} />
          )}
          <Text color={statusColor(record.statusKey)}>{record.statusKey || 'no status'}</Text>
          {record.date !== '' && <Text dimColor>{record.date}</Text>}
        </Box>
        <Markdown
          key={keyOf('title', record.path)}
          text={`[${linkLabel(record.title)}](${href})`}
          pressableLinks={[href]}
          onLinkPress={() => act.open(record.path)}
        />
      </Box>
    )
  }

  const mapGroups: MapGroup[] = groups.map(group => ({
    label: group.kind === null ? 'Matches' : plural(group.kind),
    records: group.records,
  }))
  const map = isMap ? mapSvg(mapGroups, model.graph, model.columns * CELL_PX) : null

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
      <Box flexDirection="row" columnGap={2} flexWrap="wrap" alignItems="center">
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
        <Select key="status" label="Status" value={status} options={statusOptions(workspace)} onSelect={value => act.setStatus(value)} />
        <Button
          key="mode"
          variant="secondary"
          hotkey="m"
          label={isMap ? 'List' : 'Map'}
          onPress={() => act.setMode(isMap ? 'list' : 'map')}
        />
      </Box>
      <Text dimColor>
        {hits.length === workspace.records.length
          ? `${workspace.records.length} records`
          : `${hits.length} of ${workspace.records.length} records`}
      </Text>
      <Text> </Text>
      {shown.length === 0 && (
        <Text dimColor>
          {workspace.records.length === 0
            ? `No records yet in ${workspace.config.kinds.map(one => one.dirPath).join(', ')}`
            : 'Nothing matches.'}
        </Text>
      )}
      {map !== null && shown.length > 0 && (
        <Box flexDirection="column">
          <Svg source={map.source} alt={map.alt} isInteractive />
          <Text dimColor>Each arc is a link between two records; orange arcs supersede or amend. Hover a row for its title.</Text>
        </Box>
      )}
      {map === null &&
        groups.map(group => (
          <Box key={`group-${group.kind?.id ?? 'matches'}`} flexDirection="column">
            {group.kind !== null && group.records.length > 0 && (
              <Box flexDirection="row" columnGap={1} marginBottom={1}>
                <Text bold>{plural(group.kind)}</Text>
                <Text dimColor>{String(group.records.length)}</Text>
              </Box>
            )}
            {group.records.map(row)}
          </Box>
        ))}
      {hits.length > shown.length && <Text dimColor>{`… and ${hits.length - shown.length} more; narrow the search`}</Text>}
      {workspace.problems.map((problem, i) => (
        <Text key={`problem-${i}`} color="warning">
          {`! ${problem}`}
        </Text>
      ))}
    </Box>
  )
}

export type DesktopRecordModel = {
  workspace: Workspace
  graph: Graph
  record: DecisionRecord
  section: number
  columns: number
}

const RELATION_WORDS: Record<'out' | 'in', Record<Exclude<Neighbor['kind'], 'cites'>, string>> = {
  out: { supersedes: 'Supersedes', amends: 'Amends' },
  in: { supersedes: 'Superseded by', amends: 'Amended by' },
}

export function desktopRecordTree(kit: DesktopKit, model: DesktopRecordModel, act: RecordActions) {
  const { Box, Text, Button, Markdown, Svg } = kit
  const { workspace, graph, record } = model
  const kind = workspace.config.kinds.find(one => one.id === record.kindId)
  const tabs = tabsOf(record)
  const linksTab = tabs.length
  const at = Math.min(model.section, linksTab)
  const { outgoing, incoming } = neighborsOf(graph, record, workspace.records)
  const relations = [
    ...outgoing.filter(one => one.kind !== 'cites').map(one => ({ word: RELATION_WORDS.out[one.kind as 'supersedes' | 'amends'], one })),
    ...incoming.filter(one => one.kind !== 'cites').map(one => ({ word: RELATION_WORDS.in[one.kind as 'supersedes' | 'amends'], one })),
  ]

  const tabButton = (label: string, index: number) => {
    const variant = index === at ? 'primary' : 'secondary'
    return index < 9 ? (
      <Button key={`tab-${index}`} variant={variant} label={label} hotkey={String(index + 1)} onPress={() => act.showSection(index)} />
    ) : (
      <Button key={`tab-${index}`} variant={variant} label={label} onPress={() => act.showSection(index)} />
    )
  }

  const neighborList = (title: string, list: readonly Neighbor[], prefix: string) => (
    <Box flexDirection="column" marginTop={1}>
      <Box flexDirection="row" columnGap={1} marginBottom={1}>
        <Text bold>{title}</Text>
        <Text dimColor>{String(list.length)}</Text>
      </Box>
      {list.length === 0 && <Text dimColor>None.</Text>}
      {list.map(one => (
        <Box key={keyOf(`${prefix}-row`, one.record.path)} flexDirection="column" marginBottom={1}>
          <Box flexDirection="row" columnGap={1}>
            <Button key={keyOf(prefix, one.record.path)} plain label={one.record.ref} onPress={() => act.open(one.record.path)} />
            {one.kind !== 'cites' && <Text color="warning">{one.kind}</Text>}
            <Text color={statusColor(one.record.statusKey)}>{one.record.statusKey}</Text>
          </Box>
          <Text wrap="wrap">{one.record.title}</Text>
        </Box>
      ))}
    </Box>
  )

  let body
  if (at === linksTab) {
    const drawing = neighborhoodSvg(record, incoming, outgoing, model.columns * CELL_PX)
    body = (
      <Box flexDirection="column">
        <Svg source={drawing.source} alt={drawing.alt} isInteractive />
        {neighborList('Cited by', incoming, 'in')}
        {neighborList('Cites', outgoing, 'out')}
      </Box>
    )
  } else {
    const tab = tabs[at]
    const linked = linkRecords(tab?.body ?? '', record, workspace.records)
    const text =
      linked.text.length > MARKDOWN_LIMIT
        ? `${linked.text.slice(0, MARKDOWN_LIMIT)}\n\n*… cut short here; open the file for the rest.*`
        : linked.text
    body =
      tab === undefined ? (
        <Text dimColor>This record has no sections.</Text>
      ) : (
        <Markdown
          key={`body-${at}`}
          text={text === '' ? '*(empty)*' : text}
          pressableLinks={[...linked.targets.keys()].slice(0, 256)}
          onLinkPress={link => {
            const target = linked.targets.get(link.href)
            if (target !== undefined) act.open(target.path)
          }}
        />
      )
  }

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Button key="back" variant="secondary" hotkey="b" label="Back" onPress={() => act.back()} />
        <Button key="mention" variant="primary" hotkey="p" label="Add to prompt" onPress={() => act.mention()} />
        <Button key="open-file" variant="secondary" hotkey="o" label="Open file" onPress={() => act.openFile()} />
      </Box>
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} marginTop={1} marginBottom={1}>
        <Text dimColor>{`${record.ref} · ${kind?.name ?? record.kindId}`}</Text>
        <Text bold wrap="wrap">
          {record.title}
        </Text>
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text color={statusColor(record.statusKey)}>{plainStatus(record.status) || 'no status'}</Text>
          {record.date !== '' && <Text dimColor>{`· ${record.date}`}</Text>}
        </Box>
        {relations.map(({ word, one }) => (
          <Box key={keyOf('rel', `${word}${one.record.path}`)} flexDirection="row" columnGap={1}>
            <Text dimColor>{word}</Text>
            <Button key={keyOf('relto', `${word}${one.record.path}`)} plain label={one.record.ref} onPress={() => act.open(one.record.path)} />
          </Box>
        ))}
      </Box>
      <Box flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap" marginBottom={1}>
        {tabs.map((one, i) => tabButton(one.label, i))}
        {tabButton(`Links · ${incoming.length + outgoing.length}`, linksTab)}
      </Box>
      {body}
    </Box>
  )
}
