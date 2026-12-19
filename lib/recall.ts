// Recall: when the user is designing or deciding something, find the
// recorded decisions that bear on it and put them in front of Claude.
//
// Two steps, so most prompts cost nothing. First a word match ranks the
// records against the message and what came just before it; only when
// something matches does a small model judge whether the user is designing
// at all, and which of those candidates matter.

import type { DecisionRecord } from './records.ts'

const STOPWORDS = new Set(
  `about above after again against all also and any are aren't because been before being below between both but
  can can't cannot could couldn't did didn't does doesn't doing don't down during each few for from further had
  hadn't has hasn't have haven't having her here hers herself him himself his how i'd i'll i'm i've into isn't
  it's its itself let's like make more most mustn't myself need needs nor not now off once only other ought our
  ours ourselves out over own same shan't she should shouldn't some such than that that's the their theirs them
  themselves then there there's these they this those through too under until upon very was wasn't way we'd
  we'll we're we've were weren't what what's when where which while who whom why will with won't would wouldn't
  you you'd you'll you're you've your yours yourself thing things think just really want going get got use used
  using one two new see something maybe still even much many well also into onto there's lets okay yes yeah`
    .split(/\s+/)
    .filter(word => word !== ''),
)

/** Lower-case content words of three letters or more, with a plural `s` dropped. */
export function termsOf(text: string): string[] {
  const out: string[] = []
  for (const raw of text.toLowerCase().match(/[a-z][a-z0-9'-]{2,}/g) ?? []) {
    const word = raw.replace(/^'+|'+$/g, '')
    if (word.length < 3 || STOPWORDS.has(word)) continue
    out.push(word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)
  }
  return out
}

type Indexed = { title: Set<string>; all: Set<string> }
const indexed = new WeakMap<DecisionRecord, Indexed>()

function indexOf(record: DecisionRecord): Indexed {
  const found = indexed.get(record)
  if (found !== undefined) return found
  const title = new Set(termsOf(`${record.title} ${record.slug.replace(/-/g, ' ')}`))
  const all = new Set([...title, ...termsOf(record.text)])
  const made = { title, all }
  indexed.set(record, made)
  return made
}

export type Candidate = { record: DecisionRecord; score: number }

/**
 * Ranks records by the words they share with `text`, rarer words counting
 * for more and title words three times over. A record needs a title word in
 * common, or three body words, to be a candidate, so an everyday request
 * ("run the tests again") rarely reaches the judge.
 */
export function rankCandidates(records: readonly DecisionRecord[], text: string, limit: number): Candidate[] {
  const query = new Set(termsOf(text))
  if (query.size === 0 || records.length === 0) return []
  const docs = records.map(record => ({ record, index: indexOf(record) }))
  const df = new Map<string, number>()
  for (const term of query) df.set(term, docs.filter(doc => doc.index.all.has(term)).length)
  const idf = (term: string) => Math.log((records.length + 1) / ((df.get(term) ?? 0) + 0.5))
  const ranked: Candidate[] = []
  for (const { record, index } of docs) {
    let score = 0
    let titleHits = 0
    let bodyHits = 0
    for (const term of query) {
      if (!index.all.has(term)) continue
      const weight = Math.max(0, idf(term))
      if (index.title.has(term)) {
        titleHits++
        score += 3 * weight
      } else {
        bodyHits++
        score += weight
      }
    }
    if (titleHits > 0 || bodyHits > 2) ranked.push({ record, score })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked.slice(0, limit)
}

/**
 * The text recall matches on: the message, and when the message is a short
 * follow-up ("what about the iPad?"), the end of the reply before it too.
 */
export function recallQuery(message: string, before: string): string {
  return termsOf(message).length >= 5 || before === '' ? message : `${message}\n${before.slice(-1500)}`
}

function contextLine(record: DecisionRecord, max: number): string {
  const context = record.sections.find(section => /^context$/i.test(section.heading))?.body ?? record.intro
  const flat = context.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

export const JUDGE_SYSTEM =
  'You decide whether the user is designing something, and if so which of a project’s recorded decisions bear on it. ' +
  'Designing means choosing how something should work or be built: proposing a feature, weighing approaches, planning a change in behavior or structure. ' +
  'Reporting a bug, asking why something misbehaves, asking how to use something, or asking to run, fix, explain, test or commit is not designing, ' +
  'even when it mentions the same words as a record. When unsure, it is not designing. Reply with record references or NONE, and nothing else.'

export function judgePrompt(message: string, before: string, candidates: readonly Candidate[], max: number): string {
  const list = candidates
    .map(({ record }) => `${record.ref} · ${record.title} · ${record.statusKey || 'no status'} — ${contextLine(record, 200)}`)
    .join('\n')
  return [
    "The user's latest message:",
    '<message>',
    message.slice(0, 4000),
    '</message>',
    '',
    ...(before === '' ? [] : ['What came just before it:', '<before>', before.slice(-1500), '</before>', '']),
    'Recorded decisions that share words with it:',
    list,
    '',
    'Is the user designing in this message: choosing how something should work or be built, where earlier decisions constrain the choice? A bug report or a request to run, fix or explain something is not designing.',
    `If not, or if none of these records bear on the choice, reply NONE. Otherwise reply with at most ${max} references, most relevant first, separated by commas.`,
  ].join('\n')
}

/** The references the judge chose, kept only when they are among the candidates. */
export function parseJudgement(reply: string, candidates: readonly Candidate[], max: number): DecisionRecord[] {
  const byRef = new Map(candidates.map(({ record }) => [record.ref.toLowerCase(), record]))
  const chosen: DecisionRecord[] = []
  for (const token of reply.split(/[\s,;]+/)) {
    const record = byRef.get(token.replace(/[^\w-]/g, '').toLowerCase())
    if (record !== undefined && !chosen.includes(record)) chosen.push(record)
  }
  return chosen.slice(0, max)
}

/** What Claude reads with the prompt: the records, and what to do with them. */
export function recallContext(records: readonly DecisionRecord[], earlier: readonly DecisionRecord[]): string {
  const lines = [
    'Recorded decisions that bear on this (found by the decision-records plugin). Read the ones you rely on before you propose anything:',
    ...records.map(
      record => `- ${record.ref} · ${record.title} · ${record.status || 'no status'} · ${record.path}\n  ${contextLine(record, 280)}`,
    ),
  ]
  if (earlier.length > 0) lines.push(`Still in play from earlier in this conversation: ${earlier.map(one => one.ref).join(', ')}.`)
  lines.push(
    'If what you propose contradicts an accepted record, say so plainly and offer a new record that supersedes or amends it, rather than diverging silently.',
  )
  return lines.join('\n')
}
