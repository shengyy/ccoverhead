import { expect, mock } from 'claude-code/testing'
import type { MountTarget, Mounted } from 'claude-code/testing'
import type {
  AgentInfo,
  SessionContextBreakdown,
  SessionContextUsage,
  SessionMeasureInput,
  SessionRateLimit,
  SessionStartInput,
  SessionUsage,
  TurnStepInput,
  TurnStepResult,
} from 'claude-code'

export const NOW = Date.parse('2026-10-03T15:00:00Z')
export const iso = (ms: number) => new Date(NOW + ms).toISOString()
export const MIN = 60_000
export const WINDOW = 1_000_000

export const SURFACES = ['terminal', 'desktop'] as const
export type Surface = (typeof SURFACES)[number]

export function listedAgent(id: string, fields: Partial<Pick<AgentInfo, 'type' | 'description' | 'status'>> = {}) {
  return {
    id, type: 'Explore', description: 'fictional', status: 'running' as const,
    kind: 'local_agent' as const, taskStatus: 'running' as const, label: id, startTime: NOW,
    cwd: '/work', tokenCount: 0, tokenSamples: [], hasRow: true,
    ...fields,
  }
}

export const session = (surface: Surface): SessionStartInput => ({ surface, isInteractive: true, cwd: '/work' })

const promptFlags = { hasSurvey: false, isWorking: false, isCollapsed: false }
export const band = <P extends Surface>(surface: P, bodyColumns = 160): MountTarget<P, 'AbovePrompt'> => ({
  plugin: 'ccoverhead',
  surface,
  component: 'AbovePrompt',
  props: { ...promptFlags, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 9 }, view: {} },
})

export const fill = (tokens: number, percent = Math.round(tokens / 10_000)): SessionContextUsage => ({ tokens, window: WINDOW, percent })

export const measured = (context: SessionContextUsage, rateLimits: SessionRateLimit[] = []): SessionMeasureInput => ({
  context,
  rateLimits,
  changed: ['context', 'rateLimits'],
})

export const ESTIMATE = 13_689
export const BREAKDOWN: SessionContextBreakdown = {
  categories: [],
  totalTokens: ESTIMATE,
  maxTokens: WINDOW,
  rawMaxTokens: WINDOW,
  autocompactSource: 'model-default',
  percentage: 1,
  gridRows: [],
  model: 'claude-opus-5-5',
  memoryFiles: [],
  mcpTools: [],
  agents: [],
  isAutoCompactEnabled: true,
  apiUsage: null,
}

// The host supplies only window before a response, and estimates only when requested.
export const usage = (tokens: number | undefined, rateLimits: SessionRateLimit[], breakdown: boolean | SessionContextBreakdown): SessionUsage => ({
  startedAt: 0,
  rateLimits,
  context: {
    ...(tokens === undefined ? { window: WINDOW } : fill(tokens)),
    ...(breakdown && { breakdown: breakdown === true ? BREAKDOWN : breakdown }),
  },
})

export const STEP: TurnStepInput = { turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3 }
export const cached = (read: number, created: number): TurnStepResult => ({
  turnId: 't',
  index: 0,
  answer: '',
  toolUses: [],
  stopReason: 'end_turn',
  usage: {
    model: 'claude-opus-5-5',
    input_tokens: 1,
    output_tokens: 1,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: created,
  },
})

export const DIM_HEX = '#898781'
// The 2.1.288 kit matched props.key only. Use surface elements and content for portable lookups.
export async function graphic(ui: Mounted<Surface, 'AbovePrompt'>, kind: 'bar' | 'spark', surface: Surface, glyphs: RegExp, ink: number | 'dim') {
  if (surface === 'terminal') {
    const el = await ui.find({ type: 'Text', text: glyphs })
    expect(ink === 'dim' ? el?.props.dimColor : el?.props.color).toBe(ink === 'dim' ? true : TIER_HEX[ink])
    return
  }
  const alt = kind === 'bar' ? /^context \d+% used/ : /^context added in each of the last \d+ changes$/
  const svgs = await ui.findAll({ type: 'Svg' })
  const el = svgs.find(one => alt.test(String(one.props.alt)))
  expect(String(el?.props.source)).toContain(ink === 'dim' ? DIM_HEX : TIER_HEX[ink])
  expect(await ui.find({ type: 'Text', text: /[■□▁▂▃▄▅▆▇█]/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^\s|\s$/ })).toBeUndefined()
}

export const TIER_HEX = ['#5965cd', '#4087de', '#37aae3', '#35c5db', '#49d6cc', '#b8e45c', '#f9e149', '#fea92f', '#fd7933', '#ed4b43']
export async function tiers(ui: Mounted<Surface, 'AbovePrompt'>, surface: Surface, want: number[]) {
  if (surface === 'terminal') {
    const bars = await ui.findAll({ type: 'Text', text: /^[▁▂▃▄▅▆▇█]$/ })
    expect(bars.map(b => b.props.color)).toEqual(want.map(t => TIER_HEX[t]))
    return
  }
  const svgs = await ui.findAll({ type: 'Svg' })
  const source = String(svgs.find(one => /^context added/.test(String(one.props.alt)))?.props.source)
  expect([...source.matchAll(/<rect class="t(\d)"/g)].map(m => Number(m[1]))).toEqual(want)
  for (const t of want) expect(source).toContain(`.t${t}{fill:${TIER_HEX[t]}}`)
}

// Set a known theme for palette assertions. A callback can model a delayed or failed host read.
export function mockHost(on: Parameters<typeof mock.store>[0], initial?: Parameters<typeof mock.store>[1], theme: string | (() => string | undefined) = 'dark', downstream = '') {
  mock.store(on, initial)
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Text({ children: downstream }))
  on('config.list', () => {
    const value = typeof theme === 'function' ? theme() : theme
    return { value: value === undefined ? [] : [{ key: 'theme', value, label: 'Theme', kind: 'choice', provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] }
  })
}
