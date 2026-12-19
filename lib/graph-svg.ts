// The link graph drawn as SVG, for the desktop app's `Svg` element: one
// record's neighbourhood (what cites it, what it cites), and a map of every
// record with arcs for its links. Colours follow the light or dark scheme
// through CSS custom properties; `<title>` gives each node a tooltip where the
// SVG is drawn interactive.

import type { Graph, Neighbor } from './graph.ts'
import type { DecisionRecord } from './records.ts'

export type SvgDrawing = { source: string; alt: string; width: number; height: number }

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"
const CHAR_PX = 6.2

const STYLE = `<style>
  svg { --fg: #1d1d1f; --muted: #6e6e73; --line: #b9b9bf; --accent: #b4541a; --node: #f2f2f4; --node-stroke: #d2d2d7; --gone: #a1a1a6; }
  @media (prefers-color-scheme: dark) {
    svg { --fg: #ececf0; --muted: #9a9aa2; --line: #4c4c54; --accent: #f0a04b; --node: #26262b; --node-stroke: #3d3d44; --gone: #6c6c74; }
  }
  text { font-family: ${FONT}; fill: var(--fg); }
  .muted { fill: var(--muted); }
  .ref { font-weight: 600; }
  .accent { fill: var(--accent); }
  .head { font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; fill: var(--muted); }
  .cites { stroke: var(--line); stroke-width: 1.2; fill: none; }
  .amends { stroke: var(--accent); stroke-width: 1.4; stroke-dasharray: 4 3; fill: none; }
  .supersedes { stroke: var(--accent); stroke-width: 2; fill: none; }
  .map .cites { stroke-width: 0.8; opacity: 0.35; }
  .map .in { display: none; }
  .map:hover .row path { opacity: 0.08; }
  .map .row:hover path { opacity: 1; stroke-width: 1.4; }
  .map .row:hover path.cites { stroke: var(--fg); }
  .map .row:hover .in { display: inline; }
  .node { fill: var(--node); stroke: var(--node-stroke); }
  .dot { fill: var(--fg); }
  .dot.proposed { fill: var(--accent); }
  .dot.gone { fill: none; stroke: var(--gone); stroke-width: 1.2; }
  .row:hover text { fill: var(--accent); }
</style>`

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)
}

/** Every character past ASCII as a character reference, so the drawing reads the same whatever encoding it is handed in. */
function asciiOnly(svg: string): string {
  return svg.replace(/[^\x00-\x7F]/gu, ch => `&#${ch.codePointAt(0)};`)
}

function fit(text: string, px: number): string {
  const room = Math.max(4, Math.floor(px / CHAR_PX))
  return text.length <= room ? text : `${text.slice(0, room - 1)}…`
}

function wrapLines(text: string, px: number, lines: number): string[] {
  const room = Math.max(6, Math.floor(px / CHAR_PX))
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    if (line === '') line = word
    else if (`${line} ${word}`.length <= room) line = `${line} ${word}`
    else {
      out.push(line)
      line = word
    }
  }
  if (line !== '') out.push(line)
  if (out.length > lines) {
    const kept = out.slice(0, lines)
    kept[lines - 1] = fit(`${kept[lines - 1]} ${out.slice(lines).join(' ')}`, px)
    return kept
  }
  return out
}

function statusClass(record: DecisionRecord): string {
  const key = record.statusKey.toLowerCase()
  if (/^(superseded|deprecated|rejected|withdrawn)$/.test(key)) return 'gone'
  if (/^(proposed|draft|open|revised|planning)$/.test(key)) return 'proposed'
  return ''
}

const KIND_WORD: Record<Neighbor['kind'], string> = { cites: '', amends: 'amends', supersedes: 'supersedes' }

/**
 * One record and its neighbours: what cites it on the left, what it cites
 * on the right, arrows pointing from the citing record to the cited one.
 */
export function neighborhoodSvg(
  center: DecisionRecord,
  incoming: readonly Neighbor[],
  outgoing: readonly Neighbor[],
  width: number,
  maxPerSide = 12,
): SvgDrawing {
  const W = Math.max(320, Math.round(width))
  const rowH = 38
  const top = 34
  const centerW = Math.min(124, Math.round(W * 0.3))
  // What is left after the node, split between the two label columns and
  // the room each side's curves need to fan in.
  const sideW = Math.max(70, Math.floor((W - centerW) / 2) - 54)
  const left = incoming.slice(0, maxPerSide)
  const right = outgoing.slice(0, maxPerSide)
  const leftMore = incoming.length - left.length
  const rightMore = outgoing.length - right.length
  const rows = Math.max(left.length + (leftMore > 0 ? 1 : 0), right.length + (rightMore > 0 ? 1 : 0), 2)
  const H = top + rows * rowH + 10
  const cx = W / 2
  const cy = top + (rows * rowH) / 2
  const titleLines = wrapLines(center.title, centerW - 16, 4)
  const nodeH = 30 + titleLines.length * 14
  const parts: string[] = []
  parts.push(`<text class="head" x="8" y="16">Cited by · ${incoming.length}</text>`)
  parts.push(`<text class="head" x="${W - 8}" y="16" text-anchor="end">Cites · ${outgoing.length}</text>`)

  const label = (one: Neighbor, x: number, y: number, anchor: 'start' | 'end') => {
    const word = KIND_WORD[one.kind]
    const refLine = `<tspan class="ref">${escapeXml(one.record.ref)}</tspan>${word === '' ? '' : `<tspan class="accent"> · ${word}</tspan>`}`
    return (
      `<g class="row"><title>${escapeXml(`${one.record.ref} · ${one.record.title} · ${one.record.status}`)}</title>` +
      `<text x="${x}" y="${y - 3}" font-size="11" text-anchor="${anchor}">${refLine}</text>` +
      `<text class="muted" x="${x}" y="${y + 11}" font-size="10" text-anchor="${anchor}">${escapeXml(fit(one.record.title, sideW + 6))}</text></g>`
    )
  }
  const edge = (kind: Neighbor['kind'], x1: number, y1: number, x2: number, y2: number) => {
    const mid = (x1 + x2) / 2
    return `<path class="${kind}" d="M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}"/>`
  }
  const rowY = (i: number) => top + i * rowH + rowH / 2
  const leftEdge = cx - centerW / 2
  const rightEdge = cx + centerW / 2
  left.forEach((one, i) => {
    const y = rowY(i)
    parts.push(edge(one.kind, 8 + sideW + 6, y - 4, leftEdge - 1, cy))
    parts.push(label(one, 8, y, 'start'))
  })
  if (leftMore > 0) parts.push(`<text class="muted" x="8" y="${rowY(left.length) + 4}" font-size="10.5">+ ${leftMore} more</text>`)
  right.forEach((one, i) => {
    const y = rowY(i)
    parts.push(edge(one.kind, rightEdge + 1, cy, W - 8 - sideW - 6, y - 4))
    parts.push(label(one, W - 8, y, 'end'))
  })
  if (rightMore > 0) {
    parts.push(`<text class="muted" x="${W - 8}" y="${rowY(right.length) + 4}" font-size="10.5" text-anchor="end">+ ${rightMore} more</text>`)
  }
  if (left.length === 0) parts.push(`<text class="muted" x="8" y="${cy + 4}" font-size="10.5">Nothing cites it</text>`)
  if (right.length === 0) parts.push(`<text class="muted" x="${W - 8}" y="${cy + 4}" font-size="10.5" text-anchor="end">It cites nothing</text>`)

  parts.push(
    `<g><title>${escapeXml(`${center.ref} · ${center.title}`)}</title>` +
      `<rect class="node" x="${leftEdge}" y="${cy - nodeH / 2}" width="${centerW}" height="${nodeH}" rx="9"/>` +
      `<text class="ref" x="${cx}" y="${cy - nodeH / 2 + 18}" font-size="12" text-anchor="middle">${escapeXml(center.ref)}</text>` +
      titleLines
        .map((line, i) => `<text x="${cx}" y="${cy - nodeH / 2 + 34 + i * 14}" font-size="11" text-anchor="middle">${escapeXml(line)}</text>`)
        .join('') +
      `</g>`,
  )
  const source = asciiOnly(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${STYLE}${parts.join('')}</svg>`)
  return {
    source,
    alt: `${center.ref} is cited by ${incoming.length} record${incoming.length === 1 ? '' : 's'} and cites ${outgoing.length}.`,
    width: W,
    height: H,
  }
}

export type MapGroup = { label: string; records: readonly DecisionRecord[] }

/**
 * Every record on one vertical axis, newest first within each kind, with an
 * arc for each link: grey for a citation, accent for amends and supersedes.
 * The longer the arc, the further apart in time the two decisions are.
 */
export function mapSvg(groups: readonly MapGroup[], graph: Graph, width: number): SvgDrawing {
  const W = Math.max(320, Math.round(width))
  const rowH = 15
  const headH = 26
  const labelW = Math.min(210, Math.round(W * 0.55))
  const axisX = labelW + 10
  const room = W - axisX - 12
  const y = new Map<string, number>()
  const rows: { record: DecisionRecord; y: number }[] = []
  const heads: string[] = []
  let cursor = 8
  for (const group of groups) {
    if (group.records.length === 0) continue
    heads.push(`<text class="head" x="8" y="${cursor + 14}">${escapeXml(group.label)} · ${group.records.length}</text>`)
    cursor += headH
    for (const record of group.records) {
      const rowY = cursor + rowH / 2
      y.set(record.path, rowY)
      rows.push({ record, y: rowY })
      cursor += rowH
    }
    cursor += 6
  }
  const H = cursor + 8
  const edges = graph.edges.filter(edge => y.has(edge.from) && y.has(edge.to))
  const longest = Math.max(1, ...edges.map(edge => Math.abs((y.get(edge.to) as number) - (y.get(edge.from) as number)) / 2))
  const arc = (from: number, to: number, kind: string, extra: string) => {
    const ry = Math.abs(to - from) / 2
    // Square root, so long arcs spread across the room instead of all
    // flattening against its edge.
    const rx = Math.max(5, room * Math.sqrt(ry / longest))
    return `<path class="${kind}${extra}" d="M${axisX + 4},${from} A${rx.toFixed(1)},${ry} 0 0 ${to > from ? 1 : 0} ${axisX + 4},${to}"/>`
  }
  const own = new Map<string, string[]>()
  const push = (path: string, svg: string) => own.set(path, [...(own.get(path) ?? []), svg])
  // Relations last, so they sit on top of the citations.
  const ordered = [...edges].sort((a, b) => (a.kind === 'cites' ? 0 : 1) - (b.kind === 'cites' ? 0 : 1))
  for (const edge of ordered) {
    const from = y.get(edge.from) as number
    const to = y.get(edge.to) as number
    push(edge.from, arc(from, to, edge.kind, ''))
  }
  const drawRows = (withIncoming: boolean) =>
    rows
      .map(({ record, y: rowY }) => {
        const incoming = withIncoming
          ? ordered.filter(edge => edge.to === record.path).map(edge => arc(y.get(edge.from) as number, rowY, edge.kind, ' in'))
          : []
        return (
          `<g class="row"><title>${escapeXml(`${record.ref} · ${record.title} · ${record.status}`)}</title>` +
          (own.get(record.path) ?? []).join('') +
          incoming.join('') +
          `<text class="ref" x="8" y="${rowY + 4}" font-size="10.5">${escapeXml(record.ref)}</text>` +
          `<text class="muted" x="68" y="${rowY + 4}" font-size="10.5">${escapeXml(fit(record.title, labelW - 64))}</text>` +
          `<circle class="dot ${statusClass(record)}" cx="${axisX}" cy="${rowY}" r="3"/></g>`
        )
      })
      .join('')
  const wrap = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" class="map" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${STYLE}${heads.join('')}${body}</svg>`
  // Each row also carries its incoming arcs, shown while it is hovered; a
  // collection too big for that within the Svg limit shows outgoing alone.
  let source = asciiOnly(wrap(drawRows(true)))
  if (source.length > 120_000) source = asciiOnly(wrap(drawRows(false)))
  return {
    source,
    alt: `A map of ${rows.length} records and the ${edges.length} links between them.`,
    width: W,
    height: H,
  }
}
