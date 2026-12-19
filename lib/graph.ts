// The links between records: which record cites which, and which one
// supersedes or amends another. Body links (`[[ADR-0056-…]]`, `[x](ADR-0056-….md)`)
// are citations; a relation comes from the frontmatter (`supersedes:`,
// `superseded_by:`, `amends:`, `amended_by:`) or from a status that names its
// successor ("Superseded by [[ADR-0033-…]]").

import { dirname } from './paths.ts'
import { resolveLink, type DecisionRecord } from './records.ts'

export type EdgeKind = 'cites' | 'amends' | 'supersedes'

/** `from` cites, amends or supersedes `to`; both are record paths. */
export type Edge = { from: string; to: string; kind: EdgeKind }

export type Graph = {
  edges: readonly Edge[]
  /** Edges leaving each record, by path. */
  out: ReadonlyMap<string, readonly Edge[]>
  /** Edges arriving at each record, by path. */
  in: ReadonlyMap<string, readonly Edge[]>
}

const STRENGTH: Record<EdgeKind, number> = { cites: 0, amends: 1, supersedes: 2 }

/** The records a piece of text names: wikilinks, relative `.md` links, and bare references. */
function namedIn(text: string, from: DecisionRecord, records: readonly DecisionRecord[]): DecisionRecord[] {
  const found: DecisionRecord[] = []
  const add = (record: DecisionRecord | undefined) => {
    if (record !== undefined && record.path !== from.path && !found.includes(record)) found.push(record)
  }
  const fromDir = dirname(from.path)
  for (const match of text.matchAll(/\[\[([^\]|]+?)\\?(?:\|[^\]]*)?\]\]/g)) add(resolveLink(match[1] ?? '', fromDir, records))
  for (const match of text.matchAll(/\]\(([^)\s]+\.md)(?:#[^)\s]*)?\)/g)) {
    if (!/^[a-z]+:/i.test(match[1] ?? '')) add(resolveLink(match[1] ?? '', fromDir, records))
  }
  for (const match of text.matchAll(/\b([A-Z][A-Za-z]*-\d{1,6})\b/g)) {
    const ref = (match[1] ?? '').toLowerCase()
    add(records.find(one => one.ref.toLowerCase() === ref))
  }
  return found
}

function bodyOf(record: DecisionRecord): string {
  return [record.intro, ...record.sections.map(section => section.body)].join('\n')
}

export function buildGraph(records: readonly DecisionRecord[]): Graph {
  const byPair = new Map<string, Edge>()
  const add = (from: DecisionRecord, to: DecisionRecord, kind: EdgeKind) => {
    if (from.path === to.path) return
    const key = `${from.path}\u0000${to.path}`
    const had = byPair.get(key)
    if (had === undefined || STRENGTH[kind] > STRENGTH[had.kind]) byPair.set(key, { from: from.path, to: to.path, kind })
  }
  for (const record of records) {
    for (const target of namedIn(bodyOf(record), record, records)) add(record, target, 'cites')
    const front = record.frontmatter
    for (const target of namedIn(front.supersedes ?? '', record, records)) add(record, target, 'supersedes')
    for (const target of namedIn(front.superseded_by ?? '', record, records)) add(target, record, 'supersedes')
    for (const target of namedIn(front.amends ?? '', record, records)) add(record, target, 'amends')
    for (const target of namedIn(front.amended_by ?? '', record, records)) add(target, record, 'amends')
    if (/supersed/i.test(record.status)) {
      for (const target of namedIn(record.status, record, records)) add(target, record, 'supersedes')
    }
  }
  const edges = [...byPair.values()]
  const out = new Map<string, Edge[]>()
  const into = new Map<string, Edge[]>()
  for (const edge of edges) {
    out.set(edge.from, [...(out.get(edge.from) ?? []), edge])
    into.set(edge.to, [...(into.get(edge.to) ?? []), edge])
  }
  return { edges, out, in: into }
}

export type Neighbor = { record: DecisionRecord; kind: EdgeKind }

/** A record's neighbours: what it cites (outgoing) and what cites it (incoming), strongest relation first. */
export function neighborsOf(
  graph: Graph,
  record: DecisionRecord,
  records: readonly DecisionRecord[],
): { outgoing: Neighbor[]; incoming: Neighbor[] } {
  const byPath = new Map(records.map(one => [one.path, one]))
  const order = (a: Neighbor, b: Neighbor) =>
    STRENGTH[b.kind] - STRENGTH[a.kind] || (b.record.number ?? 0) - (a.record.number ?? 0)
  const outgoing = (graph.out.get(record.path) ?? [])
    .map(edge => ({ record: byPath.get(edge.to), kind: edge.kind }))
    .filter((one): one is Neighbor => one.record !== undefined)
    .sort(order)
  const incoming = (graph.in.get(record.path) ?? [])
    .map(edge => ({ record: byPath.get(edge.from), kind: edge.kind }))
    .filter((one): one is Neighbor => one.record !== undefined)
    .sort(order)
  return { outgoing, incoming }
}
