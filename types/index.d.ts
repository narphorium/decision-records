/** A status word in lower case, or `all`. */
export type RecordsStatusFilter = string

declare module 'claude-code' {
  interface PluginState {
    /** What the `/records` pane remembers for the session. */
    'decision-records': {
      /** The search text. */
      query: string
      /** The kind filter: a kind id, or `all`. */
      kind: string
      /** The status filter. */
      status: RecordsStatusFilter
      /** How the list is shown on the desktop app: `list`, or `map` (the link graph). */
      mode: string
      /** The path of the record being read, or `` for the list. */
      open: string
      /** Which section of the open record is shown. */
      section: number
      /** The records recall last found for the prompt, shown in the band above it. */
      recalled: { ref: string; title: string; status: string; path: string }[]
    }
  }
}
