import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextBreakdown, SessionContextUsage, SessionRateLimit, Timer } from 'claude-code'

import type { OverheadAgent, OverheadBreakdown, OverheadCache, OverheadCacheStats, OverheadCompaction, OverheadCtx, OverheadEffort, OverheadLimit, OverheadTheme } from '../types'
import { bandRich, bandTerminal, paneRich, paneTerminal } from './draw'
import { CACHE_TTL_MS, SHORT_TTL_MS, fit, groups, validCost } from './format'
import type { AgentView, BandInput } from './format'
import { paneLines } from './pane'
import { NO_CACHE_STATS, TIMELINE, addAgentStep, addCompaction, addSample, addStep, baseModel, clearRewrite, compacted, learnedTtl } from './track'

// State survives module reload. Render hooks subscribe on read and a write redraws them, so only event hooks write.
const ctx = atom({ plugin: 'ccoverhead', key: 'ctx' } as const, null as OverheadCtx | null)
const history = atom({ plugin: 'ccoverhead', key: 'history' } as const, [] as number[])
const timeline = atom({ plugin: 'ccoverhead', key: 'timeline' } as const, [] as number[])
const compactions = atom({ plugin: 'ccoverhead', key: 'compactions' } as const, [] as OverheadCompaction[])
const limits = atom({ plugin: 'ccoverhead', key: 'limits' } as const, [] as OverheadLimit[])
const limitsLive = atom({ plugin: 'ccoverhead', key: 'limitsLive' } as const, false)
const cache = atom({ plugin: 'ccoverhead', key: 'cache' } as const, null as OverheadCache | null)
const cacheStats = atom({ plugin: 'ccoverhead', key: 'cacheStats' } as const, NO_CACHE_STATS as OverheadCacheStats)
const cacheTtl = atom({ plugin: 'ccoverhead', key: 'cacheTtl' } as const, null as number | null)
const cost = atom({ plugin: 'ccoverhead', key: 'cost' } as const, null as number | null)
const turnCostBase = atom({ plugin: 'ccoverhead', key: 'turnCostBase' } as const, null as number | null)
const turnCost = atom({ plugin: 'ccoverhead', key: 'turnCost' } as const, null as number | null)
const theme = atom({ plugin: 'ccoverhead', key: 'theme' } as const, null as OverheadTheme | null)
const sessionId = atom({ plugin: 'ccoverhead', key: 'sessionId' } as const, null as string | null)
const limitsAt = atom({ plugin: 'ccoverhead', key: 'limitsAt' } as const, null as number | null)
const activeAgents = atom({ plugin: 'ccoverhead', key: 'activeAgents' } as const, 0)
const model = atom({ plugin: 'ccoverhead', key: 'model' } as const, null as string | null)
const effort = atom({ plugin: 'ccoverhead', key: 'effort' } as const, null as OverheadEffort | null)
const agents = atom({ plugin: 'ccoverhead', key: 'agents' } as const, [] as OverheadAgent[])
const breakdown = atom({ plugin: 'ccoverhead', key: 'breakdown' } as const, null as OverheadBreakdown | null)

// Countdowns are whole minutes; redraw often enough that they never lag by more than half of one.
const TICK_MS = 30_000
// Only quota persists across conversations. All other figures stay in session memory.
const STORE_LIMITS = 'limits'
// The pane's id and the command that opens it; named after the plugin, since a command has no plugin prefix.
const PANE = 'ccoverhead'
// Discard reads started before a conversation reset.
let conversationRevision = 0

export const register: Register = on => {
  let tick: Timer | undefined
  let settling: Timer | undefined

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    tick?.cancel()
    tick = $.clock.every(TICK_MS, async () => {
      await ensureTheme($)
      await poll($).catch(() => undefined)
      $.ui.invalidate('ui.render')
    })
    await readTheme($)
    await readActiveAgents($)
    await load($).catch(() => undefined)
    try {
      await $.command.register({ name: PANE, description: 'Show the context, growth, cache and quota in detail' })
    } catch {
      // Register last. A host without command support must still get its redraw timer.
    }
    return result
  })

  // session.start runs on plugin load. /clear, resume (including process startup) and fork arrive here instead (2.1.288–289).
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    // Return the chain's answer directly; refreshing our figures cannot change its first message.
    try {
      return await next(e)
    } finally {
      await resetConversation($)
      await ensureTheme($)
      await load($)
      if (e.source !== 'clear') await resumed($, e)
    }
  })

  // A whole quota point can trigger a measure between turns. Treat a changed, empty list as a withdrawal.
  on('session.measure', async ($, e, next) => {
    let revision = conversationRevision
    const result = await next(e)
    if (revision !== conversationRevision) return result
    const changed = await syncSession($)
    if (!changed && revision !== conversationRevision) return result
    revision = conversationRevision
    await readModel($)
    if (revision !== conversationRevision) return result
    await takeCost($, e.cost?.usd)
    if (e.changed.includes('rateLimits')) {
      const at = await $.clock.now()
      await update($, limitsAt, () => at)
    }
    await take($, e.context, e.rateLimits, e.changed.includes('rateLimits'), true, revision)
    return result
  })

  // A failed /compact yields no result (2.1.289). Precompute installs nothing and an agent compacts its own transcript.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && result.skip === undefined) {
      const before = result.tokensBefore ?? (await read($, timeline)).at(-1)
      await update($, compactions, list => addCompaction(list ?? [], { before, after: result.tokensAfter }))
      await update($, history, () => [])
      await update($, timeline, () => [])
      await update($, cacheStats, s => compacted(s ?? NO_CACHE_STATS))
      await update($, cache, () => null)
      await update($, breakdown, () => null)
      await update($, ctx, c => (c ? withoutReading(c) : c))
      settling = refreshSoon($, settling)
    }
    return result
  })

  // Each model has its own prefix cache. The switch is one of the few events that reports its lifetime.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const result = await next(e)
    await setModel($, e.to_model)
    await update($, cacheTtl, () => (e.cache_ttl === '5m' ? SHORT_TTL_MS : CACHE_TTL_MS))
    settling = refreshSoon($, settling)
    return result
  })

  // Observe the host's spawn, never initiate one. Its list can settle just after the hook returns.
  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    await readActiveAgents($)
    settling = refreshSoon($, settling)
    return result
  })

  on('turn.start', async ($, e, next) => {
    await syncSession($)
    const revision = conversationRevision
    const reading = await $.session.usage().catch(() => undefined)
    if (revision !== conversationRevision) return next(e)
    await update($, turnCostBase, () => (validCost(reading?.cost?.usd) ? reading.cost.usd : null))
    await update($, turnCost, () => null)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const revision = conversationRevision
    const result = await next(e)
    if (revision !== conversationRevision) return result
    await readActiveAgents($)
    settling = refreshSoon($, settling)
    if (e.agentId === undefined) {
      const ledger = await $.session.usage().catch(() => undefined)
      if (revision !== conversationRevision) return result
      await takeCost($, ledger?.cost?.usd)
      // Keep the baseline until the next turn/reset: the host can post the ledger after this hook.
    }
    return result
  })

  on('turn.step', async function* ($, e, next) {
    const revision = conversationRevision
    // Cache age starts with the request, not after a potentially long streamed response.
    const started = await $.clock.now()
    const result = yield* next(e)
    if (revision !== conversationRevision) return result
    const u = result.usage
    if (!u) return result
    // A downstream model rewrite/fallback cannot establish the effort of the model that answered.
    const requestedEffort = baseModel(e.model) === baseModel(u.model) ? e.effort : undefined
    if (e.agentId === undefined) {
      const touched = (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      const changed = await syncSession($)
      if (!changed && revision !== conversationRevision) return result
      await setModel($, u.model)
      await update($, effort, () => requestedEffort ?? null)
      const before = await read($, cache)
      const counts = (await read($, cacheStats)) ?? NO_CACHE_STATS
      const learned = learnedTtl(before, started, counts, u)
      if (learned !== undefined) await update($, cacheTtl, () => learned)
      await update($, cache, () => ({ at: started, warm: touched > 0 }))
      await update($, cacheStats, s => addStep(s ?? NO_CACHE_STATS, u, e.turnId))
      // Read the host's last context; step usage may sum several server-side responses.
      settling = refreshSoon($, settling)
    } else {
      const id = e.agentId
      await update($, agents, list => addAgentStep(list ?? [], id, u.model, u, requestedEffort))
    }
    await readActiveAgents($)
    return result
  })

  // Native events remain useful where the organization's guard skips classic.*.
  on('command.run', { command: ['clear', 'resume', 'branch', 'model', 'autocompact', 'theme'] }, async ($, e, next) => {
    const result = await next(e)
    if (e.command === 'theme') await readTheme($)
    settling = refreshSoon($, settling)
    return result
  })

  on('config.set', { key: ['theme', 'autoCompact'] }, async ($, e, next) => {
    try {
      return await next(e)
    } finally {
      try {
        await readTheme($)
        settling = refreshSoon($, settling)
      } catch {
        // A display refresh must never replace the host's decision or error.
      }
    }
  })

  on('command.run', { command: PANE }, async $ => {
    await load($)
    // A command’s text enters the model transcript even when the pane cannot be placed.
    await $.ui.open({ id: PANE, title: 'ccOverhead', rows: 24 })
    return {}
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const band = await bandInput($, e.props.view.agentId)
    // bodyColumns measures code-font cells. Desktop’s proportional font needs less width, so wrap intact groups there.
    const gs = e.surface === 'terminal' ? fit(band, e.props.bodyColumns - 2) : groups(band)
    if (gs.length === 0) return next(e)
    const els = $.ui.resolve(e)
    const palette = (await read($, theme)) ?? 'native'
    const below = await next(e)
    // Branch on the surface, not on the table: the terminal's table answers `'Svg' in` with a placeholder.
    const own = e.surface === 'terminal' ? bandTerminal($.ui.resolve(e), gs, palette) : bandRich($.ui.resolve(e), gs, palette)
    return <els.Box flexDirection="column">{own}{below}</els.Box>
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const band = await bandInput($, e.props.view.agentId)
    const lines = paneLines({
      ...band,
      timeline: await read($, timeline),
      compactions: await read($, compactions),
      cacheStats: await read($, cacheStats),
      sessionId: await read($, sessionId),
      effort: await read($, effort),
      agents: await read($, agents),
      breakdown: await read($, breakdown),
      viewing: e.props.view.agentId,
      limitsAt: await read($, limitsAt),
      turnCost: await read($, turnCost),
    })
    const palette = (await read($, theme)) ?? 'native'
    if (e.surface === 'terminal') return paneTerminal($.ui.resolve(e), lines, palette)
    return paneRich($.ui.resolve(e), lines, palette)
  })
}

async function bandInput($: EngineInterface, viewing: string | undefined): Promise<BandInput> {
  const c = await read($, ctx)
  const m = await read($, model)
  const stats = await read($, cacheStats)
  let view: AgentView | undefined
  if (viewing !== undefined) {
    const agent = (await read($, agents)).find(a => a.id === viewing)
    // session.usage has no agent selector. Only a matching main-loop model supplies a known capacity.
    const window = agent && c?.model && baseModel(agent.model) === baseModel(c.model) ? (c.modelWindow ?? c.window) : undefined
    view = { agent, window }
  }
  return {
    now: await $.clock.now(),
    ctx: c,
    history: await read($, history),
    limits: await read($, limits),
    limitsLive: await read($, limitsLive),
    cache: await read($, cache),
    cacheTtl: await read($, cacheTtl),
    cost: await read($, cost),
    turnCost: await read($, turnCost),
    activeAgents: await read($, activeAgents),
    rewrite: stats.rewrite?.tokens,
    model: m,
    view,
  }
}

async function load($: EngineInterface, reconcileLimits = false) {
  await syncSession($)
  const revision = conversationRevision
  const { context, rateLimits, cost: ledger } = await $.session.usage()
  if (revision !== conversationRevision) return
  await readModel($)
  if (revision !== conversationRevision) return
  await takeCost($, ledger?.usd)
  if (revision !== conversationRevision) return
  await take($, context, rateLimits, reconcileLimits && await read($, limitsLive), false, revision)
  if (revision !== conversationRevision) return
  if (pick(rateLimits).length === 0) {
    const saved = await $.store.get(STORE_LIMITS)
    if (revision !== conversationRevision) return
    if (Array.isArray(saved) && !(await read($, limitsLive))) {
      await update($, limits, () => saved as OverheadLimit[])
    }
  }
}

// `withdrawn`: an empty reading means the windows went away, not that there is no reading yet.
async function take($: EngineInterface, context: SessionContextUsage | undefined, rateLimits: SessionRateLimit[] | undefined, withdrawn: boolean, recordGrowth = true, revision = conversationRevision) {
  // A rejected breakdown may follow a compaction or model switch, so do not reuse the previous breakdown.
  const b = await localBreakdown($)
  if (revision !== conversationRevision) return
  await update($, breakdown, () => (b ? slim(b) : null))
  if (context?.window) {
    const m = await read($, model)
    // /autocompact changes rawMaxTokens while context.window stays at model capacity (2.1.296).
    const raw = b?.rawMaxTokens
    const window = raw !== undefined && Number.isFinite(raw) && raw > 0 ? Math.min(raw, context.window) : context.window
    const nextContext: OverheadCtx = {
      tokens: context.tokens, window, modelWindow: context.window,
      ...(context.tokens !== undefined && { percent: Math.trunc((context.tokens * 100) / window) }),
      ...(m && { model: m }),
    }
    const last = await read($, ctx)
    const kept = last?.model !== undefined && baseModel(last.model) === baseModel(m) ? last.compactAt : undefined
    const compactAt = b ? (b.isAutoCompactEnabled ? (b.autoCompactThreshold ?? undefined) : undefined) : kept
    if (compactAt) nextContext.compactAt = compactAt
    if (context.tokens !== undefined && context.tokens > 0 && recordGrowth) {
      const t = context.tokens
      const before = (await read($, timeline)).at(-1)
      await update($, history, samples => addSample(samples, t))
      await update($, timeline, samples => addSample(samples, t, TIMELINE))
      // A drop catches a missed compaction after its first request has already established the new prefix.
      if (before !== undefined && t < before) {
        await update($, compactions, list => addCompaction(list ?? [], { before, after: t }))
        await update($, cacheStats, s => clearRewrite(s ?? NO_CACHE_STATS))
      }
    } else if (context.tokens === undefined || context.tokens <= 0) {
      // No response in this window yet (new, cleared or just compacted): /context's local estimate.
      nextContext.estimate = b?.totalTokens
    }
    await update($, ctx, () => nextContext)
  }
  if (revision !== conversationRevision) return
  await takeLimits($, rateLimits, withdrawn)
}

async function takeLimits($: EngineInterface, rateLimits: SessionRateLimit[] | undefined, withdrawn: boolean) {
  const live = pick(rateLimits)
  if (live.length > 0 || withdrawn) {
    const before = JSON.stringify(await read($, limits))
    await update($, limits, () => live)
    await update($, limitsLive, () => true)
    // Only this session's own new reading is shared, so an idle session never overwrites a newer one.
    if (JSON.stringify(live) !== before) {
      const at = await $.clock.now()
      await update($, limitsAt, () => at)
      await $.store.set(STORE_LIMITS, live)
    }
  }
}

async function readModel($: EngineInterface) {
  const revision = conversationRevision
  let id: string | null = null
  try {
    id = await $.session.model()
  } catch {
    // Keep the last known model.
  }
  if (revision === conversationRevision && id !== null) await setModel($, id)
}

async function setModel($: EngineInterface, id: string) {
  const previous = await read($, model)
  if (previous && baseModel(previous) !== baseModel(id)) {
    await update($, effort, () => null)
    const at = await $.clock.now()
    await update($, cache, c => (c ? { at, warm: false } : c))
    await update($, cacheTtl, () => null)
    await update($, breakdown, () => null)
    await update($, ctx, () => null)
  }
  await update($, model, () => id)
}

async function takeCost($: EngineInterface, value: number | undefined) {
  const previous = await read($, cost)
  await update($, cost, () => (validCost(value) ? value : null))
  if (!validCost(value) || (previous !== null && value < previous)) {
    await update($, turnCost, () => null)
    if (validCost(value) && previous !== null && value < previous) await update($, turnCostBase, () => null)
    return
  }
  const base = await read($, turnCostBase)
  if (base !== null) await update($, turnCost, () => (value >= base ? value - base : null))
}

function themeOf(value: unknown): OverheadTheme {
  // The host reports the setting, not auto's resolved appearance; use the dark palette for auto.
  if (value === 'auto') return 'dark'
  return value === 'light' || value === 'dark' ? value : 'native'
}

// On resume the theme can initially be unreadable (2.1.289). Leave it unset so a later tick retries.
async function readTheme($: EngineInterface) {
  const rows = await $.config.list().catch(() => undefined)
  const row = rows?.find(r => r.key === 'theme')
  if (row !== undefined) await update($, theme, () => themeOf(row.value))
}

async function ensureTheme($: EngineInterface) {
  if ((await read($, theme)) === null) await readTheme($)
}

async function resetConversation($: EngineInterface) {
  conversationRevision++
  await update($, effort, () => null)
  await update($, ctx, () => null)
  await update($, breakdown, () => null)
  await update($, history, () => [])
  await update($, timeline, () => [])
  await update($, compactions, () => [])
  await update($, cache, () => null)
  await update($, cacheTtl, () => null)
  await update($, cacheStats, () => NO_CACHE_STATS)
  await update($, agents, () => [])
  await update($, cost, () => null)
  await update($, turnCostBase, () => null)
  await update($, turnCost, () => null)
  await update($, limitsAt, () => null)
  await update($, activeAgents, () => 0)
  await update($, limitsLive, () => false)
}

async function syncSession($: EngineInterface): Promise<boolean> {
  const revision = conversationRevision
  const id = await $.session.id().catch(() => null)
  if (revision !== conversationRevision || id === null) return false
  const previous = await read($, sessionId)
  await update($, sessionId, () => id)
  const changed = previous !== null && previous !== id
  if (changed) await resetConversation($)
  return changed
}

// Reuse the countdown tick to read the effective window even when tokens and model stay unchanged.
// The local breakdown sends no request; a native setting can change without delivering a hook.
async function poll($: EngineInterface) {
  await readActiveAgents($)
  await load($, true)
}

async function readActiveAgents($: EngineInterface) {
  const revision = conversationRevision
  const list = await $.agent.list().catch(() => [])
  if (revision !== conversationRevision) return
  // A teammate’s roster status can outlive its terminal pane. This is the host’s last report.
  const count = list.filter(agent => agent.status === 'running').length
  if (count !== await read($, activeAgents)) await update($, activeAgents, () => count)
  const before = await read($, agents)
  const changed = before.some(agent => {
    const info = list.find(a => a.id === agent.id)
    return info && (agent.label !== info.type || agent.description !== info.description)
  })
  if (changed) {
    // The update runs on the latest state so another agent's response is never lost while this read waits.
    await update($, agents, current => current.map(agent => {
      const info = list.find(a => a.id === agent.id)
      return info ? { ...agent, label: info.type, description: info.description } : agent
    }))
  }
}

// Only summary is local. A full breakdown can issue token-count requests for individual tools.
async function localBreakdown($: EngineInterface): Promise<SessionContextBreakdown | undefined> {
  try {
    return (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  } catch {
    return undefined
  }
}

// What the pane keeps of a breakdown: tokens by row and by MCP server, never a file's path or name.
function slim(b: SessionContextBreakdown): OverheadBreakdown {
  const servers = new Map<string, number>()
  for (const t of b.mcpTools ?? []) if (t.isLoaded) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens)
  return {
    autoCompact: b.isAutoCompactEnabled,
    rows: (b.categories ?? []).filter(c => c.kind === 'used' && c.tokens > 0).map(c => ({ name: c.name, tokens: c.tokens })),
    deferred: (b.categories ?? []).filter(c => c.kind === 'deferred').reduce((n, c) => n + c.tokens, 0),
    mcp: [...servers].map(([server, tokens]) => ({ server, tokens })),
  }
}

function withoutReading({ window, modelWindow, compactAt, model }: OverheadCtx): OverheadCtx {
  return { window, ...(modelWindow !== undefined && { modelWindow }), ...(compactAt !== undefined && { compactAt }), ...(model !== undefined && { model }) }
}

// Resume and fork carry the age and likely expiry of the previous response. Between TTLs they distinguish 5m from 1h.
async function resumed($: EngineInterface, e: { context_tokens?: number; seconds_since_last_response?: number; prompt_cache_likely_expired?: boolean }) {
  const { context_tokens: tokens, seconds_since_last_response: age, prompt_cache_likely_expired: expired } = e
  if (tokens !== undefined && tokens > 0) await update($, cacheStats, s => ({ ...s, last: tokens }))
  if (age === undefined || expired === undefined) return
  const at = (await $.clock.now()) - age * 1000
  await update($, cache, () => ({ at, warm: !expired }))
  if (age * 1000 > SHORT_TTL_MS && age * 1000 < CACHE_TTL_MS) await update($, cacheTtl, () => (expired ? SHORT_TTL_MS : CACHE_TTL_MS))
}

function pick(rateLimits: SessionRateLimit[] | undefined): OverheadLimit[] {
  return (rateLimits ?? []).map(({ kind, percentUsed, resetsAt }) => ({
    kind,
    percentUsed,
    ...(resetsAt !== undefined && !Number.isNaN(Date.parse(resetsAt)) && { resetsAt }),
  }))
}

// The host installs readings after the hook returns; one coalesced refresh reads its figures.
function refreshSoon($: EngineInterface, previous: Timer | undefined): Timer {
  previous?.cancel()
  return $.clock.after(100, async () => {
    await readActiveAgents($)
    await load($).catch(() => undefined)
  })
}
