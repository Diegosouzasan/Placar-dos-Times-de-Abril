export interface Goal {
  revision: number
  campaign: number
  active: boolean
  goal_cents: number
  opening_sold_cents: number
  sold_cents: number
  seq: number
  started_at: string | null
  target_tv: string | null
}

export const tvKey = (name: string) => name.trim().normalize('NFC').toLocaleLowerCase('pt-BR')

export function isAtivaDestination(goal: Goal | null, tvName: string) {
  return !!goal?.active && (goal.target_tv == null || tvKey(goal.target_tv) === tvKey(tvName))
}

export function tvNames(values: unknown[]) {
  const names = new Map<string, string>()
  for (const name of values) {
    if (typeof name === 'string' && tvKey(name) && !names.has(tvKey(name))) names.set(tvKey(name), name.trim())
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))
}

export function registeredTvs(overlay: string | null) {
  if (!overlay?.trim().startsWith('{')) return []
  try {
    const tvs = JSON.parse(overlay)?.registeredTvs
    return Array.isArray(tvs) ? tvNames(tvs) : []
  } catch { return [] }
}

export interface Sale {
  campaign: number
  seq: number
  delta_cents: number
  sold_cents: number
  goal_cents: number
  team_name: string
  seller_name: string
}

export type Scene = {
  key: string
  kind: 'sale' | 'sprint' | 'victory'
  goal: number
  sold: number
  sale?: Sale
}
export type Feed = { goal: Goal | null, scenes: Scene[] }
export type FeedAction = { type: 'sync', goal: Goal, sales: Sale[], silent?: boolean }
  | { type: 'finish', key: string }
  | { type: 'reset' }

export const initialFeed: Feed = { goal: null, scenes: [] }
export const duration = { sale: 3850, sprint: 4300, victory: 12000 }
export const remaining = (goal: number, sold: number) => Math.max(0, goal - sold)
export const inSprint = (goal: number, sold: number) => sold < goal && sold * 5 >= goal * 4
export const percent = (goal: number, sold: number) =>
  goal > 0 ? Math.min(100, Math.floor((sold * 100) / goal)) : 0

const brl = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const reais = (cents: number) => brl.format(cents / 100)
export const money = (cents: number) => 'R$ ' + reais(cents)

export function parseAmount(input: string): number | null {
  const raw = input.trim().replace(/^R\$\s*/i, '')
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(raw)) return null
  const [integer, fraction = ''] = raw.replaceAll('.', '').split(',')
  const value = Number(integer + fraction.padEnd(2, '0'))
  return value <= 999_999_999_999 ? value : null
}

export const parseGoal = (input: string) => parseAmount(input) || null

// A líder informa o saldo de hoje. As vendas posteriores à ativação já estão
// contabilizadas e não podem entrar novamente no saldo de abertura.
export function projectGoal(goal: Goal | null, total: number, left: number) {
  const active = goal?.active
  const tracked = active ? goal.sold_cents - (goal.opening_sold_cents ?? 0) : 0
  const unchanged = active && total === goal.goal_cents && left === remaining(total, goal.sold_cents)
  const sold = unchanged ? goal.sold_cents : total - left
  const opening = sold - tracked
  if (!Number.isSafeInteger(total) || total < 1 || total > 999_999_999_999 ||
    !Number.isSafeInteger(left) || left < 0 || left > total || opening < 0) return null
  return { total, left, sold, opening }
}

// A primeira leitura é silenciosa. As próximas usam a sequência do banco, sem
// inferir uma venda a partir de mudanças no cadastro ou nos totais diários.
export function feedReducer(state: Feed, action: FeedAction): Feed {
  if (action.type === 'reset') return initialFeed
  if (action.type === 'finish') return state.scenes[0]?.key === action.key
    ? { ...state, scenes: state.scenes.slice(1) } : state
  const { goal, sales } = action
  const prev = state.goal
  if (!prev || action.silent) return { goal, scenes: [] }
  if (goal.revision < prev.revision || (goal.campaign === prev.campaign && goal.seq < prev.seq)) return state
  if (!goal.active) return { goal, scenes: [] }
  const openingDelta = (goal.opening_sold_cents ?? 0) - (prev.opening_sold_cents ?? 0)
  const edited = prev.active && prev.campaign === goal.campaign && (prev.goal_cents !== goal.goal_cents || openingDelta !== 0)
  let scenes = prev.campaign === goal.campaign ? [...state.scenes] : []
  if (edited) {
    // Manter os anúncios ainda não exibidos e recalcular os marcos com a nova meta.
    scenes = scenes.filter(scene => scene.kind === 'sale').map(scene => ({
      ...scene, goal: goal.goal_cents, sold: scene.sold + openingDelta,
    }))
    const target = goal.goal_cents
    const sold = prev.sold_cents + openingDelta
    const key = 'edit-' + goal.revision
    if (sold >= target && prev.sold_cents < prev.goal_cents) scenes.push({ kind: 'victory', key, goal: target, sold })
    else if (inSprint(target, sold) && prev.sold_cents * 5 < prev.goal_cents * 4) scenes.push({ kind: 'sprint', key, goal: target, sold })
  }
  let cursor = goal.campaign === prev.campaign ? prev.seq : 0
  // Os registros podem anteceder uma correção do saldo recebida no mesmo lote.
  // A sequência é contínua, por isso a base atual mais os deltas é suficiente.
  let sold = prev.active && prev.campaign === goal.campaign
    ? prev.sold_cents + openingDelta : (goal.opening_sold_cents ?? 0)
  for (const sale of sales) {
    if (sale.campaign !== goal.campaign || sale.seq <= cursor || sale.seq > goal.seq) continue
    cursor = sale.seq
    sold += sale.delta_cents
    if (sale.delta_cents <= 0) {
      // Uma correção não deve deixar uma comemoração inválida na fila.
      if (sold < goal.goal_cents) {
        scenes = scenes.filter(scene => scene.kind === 'sale' ||
          (scene.kind === 'sprint' && inSprint(goal.goal_cents, sold)))
      }
      continue
    }
    const target = goal.goal_cents
    const before = sold - sale.delta_cents
    const id = goal.campaign + '-' + sale.seq
    scenes.push({ kind: 'sale', key: id, goal: target, sold, sale })
    if (before < target && sold >= target) {
      scenes.push({ kind: 'victory', key: id + '-win', goal: target, sold })
    } else if (inSprint(target, sold) && !inSprint(target, before)) {
      scenes.push({ kind: 'sprint', key: id + '-sprint', goal: target, sold })
    }
  }
  return { goal, scenes }
}
