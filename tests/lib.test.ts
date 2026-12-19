import { describe, expect, test } from 'claude-code/testing'

import { BUILTIN_SOURCE, DEFAULT_RECALL, parseConfig, type Kind } from '../lib/config.ts'
import { compileName, formatName, parseName, slugify } from '../lib/naming.ts'
import { linkRecords, missingSections, parseRecord, setStatus, type DecisionRecord } from '../lib/records.ts'
import { checkNewRecord, keyOfQuestion, matchNewRecord, planNewRecord, readAnswer } from '../lib/ratify.ts'
import { searchRecords } from '../lib/search.ts'
import { parseJudgement, rankCandidates, recallContext } from '../lib/recall.ts'
import { buildGraph, neighborsOf } from '../lib/graph.ts'
import { escapeXml, mapSvg, neighborhoodSvg } from '../lib/graph-svg.ts'

const ctx = { root: '/proj', home: '/home/me', pluginRoot: '/plugin' }

function adrKind(): Kind {
  const kind = parseConfig('/proj/.claude/decision-records.json', '{"kinds":[{"id":"adr"}]}', ctx).kinds[0]
  if (kind === undefined) throw new Error('no kind')
  return kind
}

const TEMPLATE = '---\nstatus: {status}\n---\n\n# {title}\n\n## Context\n\n## Decision\n\n## Consequences\n'

function record(kind: Kind, file: string, text: string): DecisionRecord {
  const parsed = parseRecord(kind, `${kind.dirPath}/${file}`, text, 1)
  if (parsed === null) throw new Error(`${file} did not parse`)
  return parsed
}

describe('naming schemes', () => {
  test('a numbered scheme reads and writes the same names', () => {
    const pattern = compileName('ADR-{number:4}-{slug}.md')
    expect(parseName(pattern, 'ADR-0042-use-postgres.md')).toEqual({ number: 42, slug: 'use-postgres' })
    expect(parseName(pattern, 'notes.md')).toBe(null)
    expect(formatName(pattern, { number: 7, slug: 'x', date: '' })).toBe('ADR-0007-x.md')
  })

  test('MADR and date schemes', () => {
    expect(parseName(compileName('{number:4}-{slug}.md'), '0003-record.md')).toEqual({ number: 3, slug: 'record' })
    expect(parseName(compileName('{date}-{slug}.md'), '2026-10-05-pick-a-db.md')).toEqual({
      date: '2026-10-05',
      slug: 'pick-a-db',
    })
  })

  test('a scheme that cannot tell records apart is refused', () => {
    expect(() => compileName('{date}.md')).toThrow(/needs \{number\} or \{slug\}/)
    expect(() => compileName('ADR-{id}.md')).toThrow(/unknown token/)
  })

  test('slugs drop apostrophes and punctuation', () => {
    expect(slugify("Rebuild VS Code's URI parts!")).toBe('rebuild-vs-codes-uri-parts')
  })
})

describe('config', () => {
  test('a kind with id adr starts from the built-in ADR kind', () => {
    const config = parseConfig('/proj/.claude/decision-records.json', '{ "kinds": [{ "id": "adr", "dir": "decisions" }] }', ctx)
    expect(config.problems).toEqual([])
    expect(config.kinds[0]?.dirPath).toBe('/proj/decisions')
    expect(config.kinds[0]?.filename).toBe('ADR-{number:4}-{slug}.md')
    expect(config.kinds[0]?.templatePath).toBe('/plugin/templates/adr.md')
  })

  test('comments, home paths, and templates relative to the config file', () => {
    const text = `{
      // the vault
      "kinds": [{ "id": "dd", "label": "DD", "dir": "~/vault/DDs", "template": "templates/dd.md" }]
    }`
    const kind = parseConfig('/home/me/.claude/decision-records.json', text, ctx).kinds[0]
    expect(kind?.dirPath).toBe('/home/me/vault/DDs')
    expect(kind?.templatePath).toBe('/home/me/.claude/templates/dd.md')
    expect(kind?.filename).toBe('DD-{number:4}-{slug}.md')
  })

  test('a broken file falls back to the default and says why', () => {
    const config = parseConfig('/proj/.claude/decision-records.json', '{ nope', ctx)
    expect(config.source).toBe(BUILTIN_SOURCE)
    expect(config.problems[0]).toMatch(/not valid JSON/)
    const missingDir = parseConfig('/p.json', '{"kinds":[{"id":"rfc"},{"id":"adr"}]}', ctx)
    expect(missingDir.kinds.map(kind => kind.id)).toEqual(['adr'])
    expect(missingDir.problems[0]).toMatch(/"dir" is required/)
  })
})

describe('records', () => {
  test('frontmatter status, and a numbered H1 prefix stripped from the title', () => {
    const kind = adrKind()
    const one = record(kind, 'ADR-0012-use-sqlite.md', '---\ndate: 2026-01-02\nstatus: Accepted\n---\n\n# ADR-0012: Use SQLite\n\n## Context\n\nWhy.\n')
    expect(one.ref).toBe('ADR-0012')
    expect(one.title).toBe('Use SQLite')
    expect(one.statusKey).toBe('Accepted')
    expect(one.sections.map(section => section.heading)).toEqual(['Context'])
  })

  test('an adr-tools record keeps its status in a section', () => {
    const kind = parseConfig('/c.json', '{"kinds":[{"id":"adr","filename":"{number:4}-{slug}.md"}]}', ctx).kinds[0] as Kind
    const one = record(kind, '0001-record-decisions.md', '# 1. Record decisions\n\nDate: 2026-01-01\n\n## Status\n\nAccepted\n\n## Context\n')
    expect(one.title).toBe('Record decisions')
    expect(one.status).toBe('Accepted')
    expect(one.date).toBe('2026-01-01')
    expect(setStatus(one.text, 'Superseded').text).toContain('## Status\n\nSuperseded\n')
  })

  test('status is written into the frontmatter', () => {
    expect(setStatus('---\nstatus: Proposed\n---\n# T\n', 'Accepted').text).toBe('---\nstatus: Accepted\n---\n# T\n')
    expect(setStatus('---\ndate: x\n---\n# T\n', 'Accepted').text).toBe('---\ndate: x\nstatus: Accepted\n---\n# T\n')
    expect(setStatus('# T\n', 'Accepted').isChanged).toBe(false)
  })

  test('the template sections a record leaves out', () => {
    expect(missingSections(TEMPLATE, '# T\n\n## context\n\n## Decision\n')).toEqual(['Consequences'])
  })

  test('links between records become file links', () => {
    const kind = adrKind()
    const a = record(kind, 'ADR-0001-a.md', '# A\n')
    const b = record(kind, 'ADR-0002-b.md', '# B\n')
    const linked = linkRecords('See [[ADR-0001-a|the first]], [[ADR-0002-b\\|B]], [x](ADR-0001-a.md) and [[Missing]].', b, [a, b])
    expect(linked.text).toBe(
      'See [the first](file:///proj/docs/adr/ADR-0001-a.md), [B](file:///proj/docs/adr/ADR-0002-b.md), [x](file:///proj/docs/adr/ADR-0001-a.md) and Missing.',
    )
    expect(linked.targets.size).toBe(2)
  })
})

describe('search', () => {
  test('a bare number finds the record, title hits rank first', () => {
    const kind = adrKind()
    const records = [
      record(kind, 'ADR-0001-use-postgres.md', '# Use Postgres\n\nWe like caching.\n'),
      record(kind, 'ADR-0002-caching.md', '# Caching layer\n'),
    ]
    expect(searchRecords(records, { query: '1' }).map(hit => hit.record.ref)[0]).toBe('ADR-0001')
    expect(searchRecords(records, { query: 'caching' }).map(hit => hit.record.ref)).toEqual(['ADR-0002', 'ADR-0001'])
    expect(searchRecords(records, { query: 'caching postgres' }).map(hit => hit.record.ref)).toEqual(['ADR-0001'])
  })

  test('a snippet starts at the first section, not at what sits under the title', () => {
    const kind = adrKind()
    const linked = record(
      kind,
      'ADR-0003-use-a-queue.md',
      '# Use a queue\n\nComponents: [[Scheduler]]\n\n## Status\n\nAccepted\n\n## Context\n\nJobs were lost on restart.\n\n## Decision\n\nPersist them.\n',
    )
    const bare = record(kind, 'ADR-0004-no-sections.md', '# No sections\n\nOnly a note under the title.\n')
    const snippet = (query: string) => searchRecords([linked, bare], { query })[0]?.snippet
    // A number, or no query at all, has no word to centre on: the Context leads.
    expect(snippet('3')).toMatch(/^Jobs were lost on restart\. Persist them\. Components: \[\[Scheduler\]\]/)
    // A word found only under the title is still shown.
    expect(snippet('scheduler')).toContain('[[Scheduler]]')
    // With no sections, the text under the title is all there is.
    expect(snippet('4')).toBe('Only a note under the title.')
  })
})

describe('the ratify gate', () => {
  test('a taken number and a missing section are refused before anyone is asked', () => {
    const kind = adrKind()
    const config = { kinds: [kind], recall: DEFAULT_RECALL, source: 'test', problems: [] }
    const records = [record(kind, 'ADR-0001-a.md', '# A\n'), record(kind, 'ADR-0003-c.md', '# C\n')]
    const good = '---\nstatus: Proposed\n---\n\n# Pick a queue\n\n## Context\n\n## Decision\n\n## Consequences\n'
    const taken = matchNewRecord(config, '/proj/docs/adr/ADR-0003-pick-a-queue.md', good)
    expect(taken && checkNewRecord(taken, records, good, TEMPLATE)).toMatch(/ADR-0003 is already taken.*ADR-0004/)
    const gap = matchNewRecord(config, '/proj/docs/adr/ADR-0002-pick-a-queue.md', good)
    expect(gap && checkNewRecord(gap, records, good, TEMPLATE)).toBe(null)
    const thin = matchNewRecord(config, '/proj/docs/adr/ADR-0004-pick-a-queue.md', '# Pick a queue\n\n## Context\n')
    expect(thin && checkNewRecord(thin, records, thin ? '# Pick a queue\n\n## Context\n' : '', TEMPLATE)).toMatch(/"## Decision", "## Consequences"/)
    expect(planNewRecord(kind, 'Pick a queue', records, '2026-10-05').file).toBe('ADR-0004-pick-a-queue.md')
  })

  test('answered questions are recognized by template, or by reference beside "record"', () => {
    const kind = parseConfig('/c.json', '{"kinds":[{"id":"adr","question":"🟢 design · Record {ref}: {title}?"}]}', ctx).kinds[0] as Kind
    expect(keyOfQuestion(kind, '🟢 design · Record ADR-0094: Pick a queue?')).toBe('adr:94')
    expect(keyOfQuestion(kind, 'Shall I record ADR-0094 now?')).toBe('adr:94')
    expect(keyOfQuestion(kind, 'Which queue for ADR-0094?')).toBe(null)
  })

  test('answers set the status or say why not', () => {
    const kind = adrKind()
    expect(readAnswer(kind, 'Accept')).toEqual({ kind: 'accept', status: 'Accepted' })
    expect(readAnswer(kind, 'Propose')).toEqual({ kind: 'propose', status: 'Proposed' })
    expect(readAnswer(kind, 'shorter context please')).toEqual({ kind: 'revise', notes: 'shorter context please' })
  })
})

describe('recall', () => {
  const kind = adrKind()
  const records = [
    record(kind, 'ADR-0001-server-resolved-attention.md', '# Server-resolved attention model\n\n## Context\n\nCards, chips and tabs each guessed what needed the user.\n'),
    record(kind, 'ADR-0002-tags-on-cards.md', '# Tags on cards\n\n## Context\n\nCards could not say what they were about.\n'),
    record(kind, 'ADR-0003-sqlite-index.md', '# SQLite item index\n\n## Context\n\nThe index lives in one file.\n'),
  ]

  test('candidates share a title word, or two body words, with the message', () => {
    const refs = rankCandidates(records, 'How should attention reach the macro pad?', 5).map(one => one.record.ref)
    expect(refs).toEqual(['ADR-0001'])
    expect(rankCandidates(records, 'Fix the typo in the README', 5)).toEqual([])
  })

  test('the judge may only pick candidates', () => {
    const candidates = rankCandidates(records, 'attention cards tags', 5)
    expect(parseJudgement('ADR-0002, ADR-0001, ADR-0099', candidates, 5).map(one => one.ref)).toEqual(['ADR-0002', 'ADR-0001'])
    expect(parseJudgement('NONE', candidates, 5)).toEqual([])
    expect(parseJudgement('ADR-0001, ADR-0002', candidates, 1).map(one => one.ref)).toEqual(['ADR-0001'])
  })

  test('the context names each record and what to do about a conflict', () => {
    const [first, second] = records as [DecisionRecord, DecisionRecord]
    const text = recallContext([first], [second])
    expect(text).toContain('- ADR-0001 · Server-resolved attention model')
    expect(text).toContain('Still in play from earlier in this conversation: ADR-0002.')
    expect(text).toMatch(/supersedes or amends/)
  })

  test('recall settings, and a config with no kinds keeps the ADR kind', () => {
    const config = parseConfig('/proj/.claude/decision-records.json', '{ "recall": { "mode": "off", "max": 3 } }', ctx)
    expect(config.recall).toEqual({ mode: 'off', model: 'haiku', max: 3 })
    expect(config.kinds.map(one => one.id)).toEqual(['adr'])
    expect(config.problems).toEqual([])
  })
})

describe('the link graph', () => {
  const kind = adrKind()
  const a = record(kind, 'ADR-0001-a.md', '---\nstatus: Superseded by [[ADR-0003-c]]\n---\n# A\n')
  const b = record(kind, 'ADR-0002-b.md', '---\nstatus: Accepted\namends: "[[ADR-0001-a]]"\n---\n# B & <b>\n\nBuilds on ADR-0001 and [c](ADR-0003-c.md).\n')
  const c = record(kind, 'ADR-0003-c.md', '---\nstatus: Accepted\n---\n# C\n\nReplaces [[ADR-0001-a|the first]]; see ADR-0002.\n')
  const records = [a, b, c]
  const graph = buildGraph(records)

  test('citations, and relations from frontmatter and status, the strongest kept', () => {
    const num = (path: string) => /ADR-(\d+)/.exec(path)?.[1]
    const kinds = Object.fromEntries(graph.edges.map(edge => [`${num(edge.from)}>${num(edge.to)}`, edge.kind]))
    expect(kinds).toEqual({ '0002>0001': 'amends', '0002>0003': 'cites', '0003>0001': 'supersedes', '0003>0002': 'cites' })
    const around = neighborsOf(graph, a, records)
    expect(around.incoming.map(one => `${one.record.ref} ${one.kind}`)).toEqual(['ADR-0003 supersedes', 'ADR-0002 amends'])
    expect(around.outgoing).toEqual([])
  })

  test('the drawings escape titles and stay inside the Svg limit', () => {
    const around = neighborsOf(graph, b, records)
    const drawing = neighborhoodSvg(b, around.incoming, around.outgoing, 392)
    expect(drawing.source).toContain(escapeXml('B & <b>'))
    expect(drawing.source).not.toContain('B & <b>')
    expect(/[^\x00-\x7F]/.test(drawing.source)).toBe(false)
    expect(drawing.alt).toBe('ADR-0002 is cited by 1 record and cites 2.')
    const map = mapSvg([{ label: 'ADRs', records }], graph, 392)
    expect(map.source.length < 131_072).toBe(true)
    expect(map.alt).toBe('A map of 3 records and the 4 links between them.')
  })
})
