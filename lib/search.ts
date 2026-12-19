// Finding records: every word of the query must appear in the record (its
// reference, title or text); title hits rank first. A bare number matches a
// record's number, so `56` finds ADR-0056.

import type { DecisionRecord } from './records.ts'

export type SearchQuery = {
  query?: string
  kind?: string
  status?: string
  limit?: number
}

export type SearchHit = { record: DecisionRecord; score: number; snippet: string }

function words(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(word => word !== '')
}

/**
 * What a hit shows under its title. It starts at the record's first section,
 * not at what sits between the title and that section: a project may keep links
 * or a banner there, and they say less about the record than its Context does.
 * That text still comes last, so a word found only there is still shown, and a
 * record with no sections is summed up by it. A `## Status` section is skipped,
 * since the status is already on the hit's first line.
 */
function snippetOf(record: DecisionRecord, word: string | undefined): string {
  const sections = record.sections.filter(section => section.heading.toLowerCase() !== 'status').map(section => section.body)
  const body = [...sections, record.intro].join(' ').replace(/\s+/g, ' ').trim()
  if (word === undefined) return body.slice(0, 160)
  const at = body.toLowerCase().indexOf(word)
  if (at < 0) return body.slice(0, 160)
  const start = Math.max(0, at - 60)
  return `${start > 0 ? '…' : ''}${body.slice(start, at + 100)}…`
}

function newestFirst(a: DecisionRecord, b: DecisionRecord): number {
  return (b.number ?? 0) - (a.number ?? 0) || b.date.localeCompare(a.date) || a.ref.localeCompare(b.ref)
}

export function searchRecords(records: readonly DecisionRecord[], q: SearchQuery): SearchHit[] {
  const terms = words(q.query ?? '')
  const status = q.status?.toLowerCase()
  const hits: SearchHit[] = []
  for (const record of records) {
    if (q.kind !== undefined && q.kind !== 'all' && record.kindId !== q.kind) continue
    if (status !== undefined && status !== 'all' && record.statusKey.toLowerCase() !== status) continue
    const title = record.title.toLowerCase()
    const ref = record.ref.toLowerCase()
    const text = record.text.toLowerCase()
    let score = 0
    let isMatch = true
    for (const term of terms) {
      if (/^\d+$/.test(term) && record.number === Number(term)) score += 20
      else if (ref === term) score += 20
      else if (title.includes(term)) score += 5
      else if (ref.includes(term) || record.slug.includes(term)) score += 3
      else if (text.includes(term)) score += 1
      else {
        isMatch = false
        break
      }
    }
    if (isMatch) hits.push({ record, score, snippet: snippetOf(record, terms.find(term => !/^\d+$/.test(term))) })
  }
  hits.sort((a, b) => b.score - a.score || newestFirst(a.record, b.record))
  return q.limit === undefined ? hits : hits.slice(0, q.limit)
}

/** Records whose number another record in the same kind also holds. */
export function duplicateNumbers(records: readonly DecisionRecord[]): Map<string, DecisionRecord[]> {
  const byRef = new Map<string, DecisionRecord[]>()
  for (const record of records) {
    if (record.number === null) continue
    const key = `${record.kindId}:${record.number}`
    byRef.set(key, [...(byRef.get(key) ?? []), record])
  }
  return new Map([...byRef].filter(([, list]) => list.length > 1))
}
