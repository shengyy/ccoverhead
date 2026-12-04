import type { OverheadAgent, OverheadCache, OverheadCacheStats, OverheadCompaction, OverheadLimit } from '../types'
import { CACHE_TTL_MS, HISTORY, SHORT_TTL_MS } from './format'

export const TIMELINE = 48
export const COMPACTIONS = 3
export const AGENTS = 8

export function addSample(history: number[], tokens: number, keep = HISTORY): number[] {
  const last = history.at(-1)
  if (last === tokens) return history
  if (last !== undefined && tokens < last) return [tokens]
  return [...history, tokens].slice(-keep)
}

export function addCompaction(list: OverheadCompaction[], c: OverheadCompaction): OverheadCompaction[] {
  return [...list, c].slice(-COMPACTIONS)
}

export type StepUsage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }

export const NO_CACHE_STATS: OverheadCacheStats = { input: 0, output: 0, read: 0, write: 0, last: 0 }

// A large tool result can add cache writes beside a full read. Compare the read with the previous prefix to identify rewrites.
export function addStep(stats: OverheadCacheStats, u: StepUsage, turnId: string): OverheadCacheStats {
  const input = u.input_tokens ?? 0
  const read = u.cache_read_input_tokens ?? 0
  const write = u.cache_creation_input_tokens ?? 0
  const next: OverheadCacheStats = {
    input: stats.input + input,
    output: (stats.output ?? 0) + u.output_tokens,
    read: stats.read + read,
    write: stats.write + write,
    last: input + read + write,
  }
  if (stats.last > 0 && write > 0 && read * 2 < stats.last) next.rewrite = { tokens: write, turnId }
  else if (stats.rewrite && (stats.rewrite.turnId === turnId || read === 0)) next.rewrite = stats.rewrite
  return next
}

// A read after five minutes implies the longer TTL. A rewrite between lifetimes is evidence only if the prefix did not shrink.
export function learnedTtl(prev: OverheadCache | null, started: number, stats: OverheadCacheStats, u: StepUsage): number | undefined {
  if (!prev || stats.last <= 0) return undefined
  const gap = started - prev.at
  if (gap <= SHORT_TTL_MS) return undefined
  const read = u.cache_read_input_tokens ?? 0
  const write = u.cache_creation_input_tokens ?? 0
  const rewrote = write > 0 && read * 2 < stats.last
  if (!rewrote && read > 0) return CACHE_TTL_MS
  if (rewrote && gap < CACHE_TTL_MS && (u.input_tokens ?? 0) + read + write >= stats.last) return SHORT_TTL_MS
  return undefined
}

export function clearRewrite(stats: OverheadCacheStats): OverheadCacheStats {
  const { rewrite: _, ...rest } = stats
  return rest
}

// The counts after a compaction, before its first request: no rewrite mark, and no previous request to read
// back, since the next one writes a new conversation rather than finding a lapsed cache.
export function compacted(stats: OverheadCacheStats): OverheadCacheStats {
  return { ...clearRewrite(stats), last: 0 }
}

export function hitRate(stats: OverheadCacheStats): number | undefined {
  const all = stats.input + stats.read + stats.write
  return all > 0 ? (stats.read * 100) / all : undefined
}

// Repeated or smaller inputs still count toward usage after the growth chart deduplicates or restarts.
export function addAgentStep(agents: OverheadAgent[], id: string, model: string, u: StepUsage, effort?: OverheadAgent['effort']): OverheadAgent[] {
  const total = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  const before = agents.find(a => a.id === id)
  const agent: OverheadAgent = {
    id, model, totals: addSample(before?.totals ?? [], total),
    usage: {
      input: (before?.usage?.input ?? 0) + total,
      output: (before?.usage?.output ?? 0) + u.output_tokens,
      read: (before?.usage?.read ?? 0) + u.cache_read_input_tokens,
    },
    ...(before?.label !== undefined && { label: before.label }),
    ...(before?.description !== undefined && { description: before.description }),
    ...(effort !== undefined && { effort }),
  }
  return [...agents.filter(a => a.id !== id), agent].slice(-AGENTS)
}

// A model id without the window suffix /model may add (`claude-opus-5-5[1m]`).
export function baseModel(id: string | null | undefined): string {
  return (id ?? '').replace(/\[[^\]]*\]$/, '')
}

// The window-average forecast used by WeekToken: used / elapsed is the pace.
// No history or price table. An old reading or a window just opened has no useful forecast.
export function quotaForecast(limit: OverheadLimit, observedAt: number | null | undefined, now: number): { exhaustsAt: number; percentAtReset: number } | undefined {
  const window = limit.kind === 'five_hour' ? 5 * 3_600_000
    : limit.kind === 'seven_day' || limit.kind.startsWith('seven_day_') || limit.kind.includes('weekly') ? 7 * 86_400_000 : undefined
  if (!window || !limit.resetsAt || observedAt == null || observedAt > now || now - observedAt > Math.max(15 * 60_000, window * 0.05)) return undefined
  const reset = Date.parse(limit.resetsAt)
  const elapsed = window - (reset - now)
  const used = limit.percentUsed / 100
  if (!Number.isFinite(reset) || elapsed <= Math.max(300_000, window * 0.001) || elapsed >= window || !Number.isFinite(used) || used <= 0 || used >= 1) return undefined
  return { exhaustsAt: now + elapsed * (1 - used) / used, percentAtReset: used * window / elapsed * 100 }
}
