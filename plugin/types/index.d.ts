// Before the first response only the local estimate is available. Older state can lack modelWindow.
export type OverheadCtx = { tokens?: number; window: number; modelWindow?: number; percent?: number; estimate?: number; compactAt?: number; model?: string }
export type OverheadCompaction = { before?: number; after?: number }
export type OverheadLimit = { kind: string; percentUsed: number; resetsAt?: string }
// Native theme names that cannot use the custom palette keep Claude Code's semantic colors.
export type OverheadTheme = 'dark' | 'light' | 'native'
// Cache age starts at request dispatch.
export type OverheadCache = { at: number; warm: boolean }
export type OverheadEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number
// last includes cache reads and writes. Compaction clears the rewrite baseline but preserves cumulative usage.
export type OverheadCacheStats = { input: number; output: number; read: number; write: number; last: number; rewrite?: { tokens: number; turnId: string } }
// Usage covers requests observed since this agent entered the bounded history.
export type OverheadAgent = {
  id: string
  model: string
  effort?: OverheadEffort
  totals: number[]
  usage: { input: number; output: number; read: number }
  label?: string
  // Native short task description, never the spawn prompt or transcript.
  description?: string
}
// Keep loaded tool counts per server. Paths and file names in the host breakdown stay out of state.
export type OverheadBreakdown = {
  autoCompact: boolean
  rows: { name: string; tokens: number }[]
  deferred: number
  mcp: { server: string; tokens: number }[]
}

declare module 'claude-code' {
  interface PluginState {
    'ccoverhead': {
      ctx: OverheadCtx | null
      history: number[]
      timeline: number[]
      compactions: OverheadCompaction[]
      limits: OverheadLimit[]
      limitsLive: boolean
      cache: OverheadCache | null
      cacheStats: OverheadCacheStats
      cacheTtl: number | null
      cost: number | null
      turnCostBase: number | null
      turnCost: number | null
      theme: OverheadTheme | null
      sessionId: string | null
      limitsAt: number | null
      activeAgents: number
      model: string | null
      effort: OverheadEffort | null
      agents: OverheadAgent[]
      breakdown: OverheadBreakdown | null
    }
  }
}
