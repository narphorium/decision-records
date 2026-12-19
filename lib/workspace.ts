// The config and every record it points at, read through a small file
// system interface so the same code runs under the mods API (`$.fs`) and in
// a plain script.

import {
  configLocations,
  defaultConfig,
  parseConfig,
  type Config,
  type ConfigContext,
} from './config.ts'
import { parseRecord, type DecisionRecord } from './records.ts'
import { duplicateNumbers } from './search.ts'
import { join } from './paths.ts'

export type FsEntryLike = { name: string; kind: string; mtimeMs: number; isLink?: boolean }

export type FsLike = {
  exists: (path: string) => Promise<boolean>
  read: (path: string) => Promise<string>
  list: (path: string) => Promise<readonly FsEntryLike[]>
}

export type Workspace = {
  config: Config
  records: readonly DecisionRecord[]
  /** Config problems, unreadable files and numbers two records share. */
  problems: readonly string[]
}

export async function loadConfig(fs: FsLike, ctx: ConfigContext): Promise<Config> {
  for (const path of configLocations(ctx)) {
    if (await fs.exists(path)) return parseConfig(path, await fs.read(path), ctx)
  }
  return defaultConfig(ctx)
}

/**
 * Reads every record of every kind. `cache` keeps parsed records by path
 * and is reused while a file's modification time is unchanged.
 */
export async function scanRecords(
  fs: FsLike,
  config: Config,
  cache: Map<string, DecisionRecord>,
): Promise<{ records: DecisionRecord[]; problems: string[] }> {
  const records: DecisionRecord[] = []
  const problems: string[] = []
  for (const kind of config.kinds) {
    if (!(await fs.exists(kind.dirPath))) continue
    let entries: readonly FsEntryLike[]
    try {
      entries = await fs.list(kind.dirPath)
    } catch (err) {
      problems.push(`${kind.id}: cannot list ${kind.dirPath}: ${(err as Error).message}`)
      continue
    }
    for (const entry of entries) {
      if (entry.kind !== 'file' && entry.isLink !== true) continue
      if (!kind.pattern.regex.test(entry.name)) continue
      const path = join(kind.dirPath, entry.name)
      const cached = cache.get(path)
      if (cached !== undefined && cached.kindId === kind.id && cached.mtimeMs === entry.mtimeMs && entry.mtimeMs !== 0) {
        records.push(cached)
        continue
      }
      try {
        const record = parseRecord(kind, path, await fs.read(path), entry.mtimeMs)
        if (record === null) continue
        cache.set(path, record)
        records.push(record)
      } catch (err) {
        problems.push(`cannot read ${path}: ${(err as Error).message}`)
      }
    }
  }
  for (const list of duplicateNumbers(records).values()) {
    problems.push(`${list[0]?.ref} is used by ${list.length} records: ${list.map((one: DecisionRecord) => one.file).join(', ')}`)
  }
  return { records, problems }
}

export async function loadWorkspace(
  fs: FsLike,
  ctx: ConfigContext,
  cache: Map<string, DecisionRecord>,
): Promise<Workspace> {
  const config = await loadConfig(fs, ctx)
  const { records, problems } = await scanRecords(fs, config, cache)
  return { config, records, problems: [...config.problems, ...problems] }
}
