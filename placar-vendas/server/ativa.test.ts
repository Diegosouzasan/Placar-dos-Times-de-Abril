import test from 'node:test'
import assert from 'node:assert/strict'
import { feedReducer, initialFeed, isAtivaDestination, parseGoal, money, percent, projectGoal, registeredTvs, remaining, tvNames, type Goal, type Sale } from '../src/services/ativa.ts'

const base: Goal = { campaign: 1, revision: 1, active: true, sold_cents: 0, opening_sold_cents: 0, seq: 0, goal_cents: 10000, started_at: null, target_tv: null }
const empty = { goal: base, scenes: [] }
const sale = (seq: number, delta_cents: number, sold_cents: number): Sale => ({
  seq, campaign: 1, seller_name: 'Ana', team_name: 'A', delta_cents, sold_cents, goal_cents: base.goal_cents,
})
const sync = (goal: Goal, ...sales: Sale[]) => ({ type: 'sync' as const, goal, sales })

test('a meta só ocupa as telas selecionadas e aceita nomes equivalentes', () => {
  assert.ok(isAtivaDestination(base, ''))
  assert.ok(isAtivaDestination(base, 'TI'))
  const target = { ...base, target_tv: 'Recepção' }
  assert.ok(isAtivaDestination(target, ' RECEPÇÃO '.normalize('NFD')))
  assert.equal(isAtivaDestination(target, 'Recepção 2'), false)
  assert.equal(isAtivaDestination(target, ''), false)
  assert.equal(isAtivaDestination({ ...target, active: false }, 'Recepção'), false)
  assert.equal(isAtivaDestination(null, 'TI'), false)
})

test('reúne as TVs sem duplicar nomes nem interpretar um slide como cadastro', () => {
  const names = registeredTvs('{"registeredTvs":["TI",null,"TV 10"," ti ",""]}')
  assert.deepEqual(tvNames([...names, 'TV 2', 'ti']), ['TI', 'TV 2', 'TV 10'])
  for (const invalid of ['{', 'imagem.png', null, '{"registeredTvs":{}}']) assert.deepEqual(registeredTvs(invalid), [])
})

test('troca de TV descarta anúncios antigos e preserva o acumulado', () => {
  const goal = { ...base, sold_cents: 8000, seq: 1 }
  const live = feedReducer(empty, sync(goal, sale(1, 8000, 8000)))
  const inBackground = feedReducer(live, { ...sync({ ...goal, revision: 2, target_tv: 'TI' }), silent: true })
  assert.deepEqual(inBackground.scenes, [])
  const back = feedReducer(inBackground, { ...sync({ ...goal, revision: 3 }), silent: true })
  assert.deepEqual(back.scenes, [])
  assert.equal(back.goal?.sold_cents, 8000)
})

test('entrada em reais, centavos e limites', () => {
  assert.equal(parseGoal('R$ 234.903,00'), 23490300)
  assert.equal(parseGoal('0,01'), 1)
  assert.equal(parseGoal('1.200,5'), 120050)
  assert.equal(parseGoal('800'), 80000)
  assert.equal(money(999999999999), 'R$ 9.999.999.999,99')
  for (const invalid of ['-1', '0', '', '0,00', '1,999', '100.50', '1abc', '10.000.000.000']) {
    assert.equal(parseGoal(invalid), null)
  }
})

test('não repete vendas ao abrir a TV ou receber a mesma sequência', () => {
  const action = sync({ ...base, sold_cents: 8000, seq: 1 }, sale(1, 8000, 8000))
  assert.deepEqual(feedReducer(initialFeed, action).scenes, [])
  const live = feedReducer(empty, action)
  assert.deepEqual(feedReducer(live, action).scenes, live.scenes)
  assert.deepEqual(live.scenes.map(s => s.kind), ['sale', 'sprint'])
  assert.equal(feedReducer(live, { type: 'finish', key: 'outra' }), live)
})

test('fila respeita vendas simultâneas, centavos, 80% e vitória com excedente', () => {
  const action = sync({ ...base, sold_cents: 10100, seq: 4 },
    sale(1, 7999, 7999), sale(2, 1, 8000), sale(3, 5, 8005), sale(4, 2095, 10100))
  const live = feedReducer(empty, action)
  assert.deepEqual(live.scenes.map(s => s.kind), ['sale', 'sale', 'sprint', 'sale', 'sale', 'victory'])
  assert.equal(percent(10000, 7999), 79)
  assert.equal(percent(10000, 10100), 100)
  assert.equal(remaining(10000, 10100), 0)
  const after = feedReducer(live, { type: 'finish', key: live.scenes[0].key })
  assert.equal(after.scenes[0].sale?.seq, 2)
})

test('uma venda que cruza os dois limites vai direto à vitória', () => {
  const live = feedReducer(empty, sync({ ...base, seq: 1, sold_cents: 10000 }, sale(1, 10000, 10000)))
  assert.deepEqual(live.scenes.map(s => s.kind), ['sale', 'victory'])
  const corrected = feedReducer(live, sync({ ...base, seq: 2, sold_cents: 3000 }, sale(2, -7000, 3000)))
  assert.deepEqual(corrected.scenes.map(s => s.kind), ['sale'])
  assert.equal(corrected.goal?.sold_cents, 3000)
})

test('edição mantém vendas, encerramento cancela efeitos e nova rodada usa a abertura informada', () => {
  const live = feedReducer(empty, sync({ ...base, seq: 1, sold_cents: 5000 }, sale(1, 5000, 5000)))
  const edited = feedReducer(live, sync({ ...live.goal!, goal_cents: 6000, revision: 2 }))
  assert.deepEqual(edited.scenes.map(s => s.kind), ['sale', 'sprint'])
  assert.equal(edited.goal?.sold_cents, 5000)
  const stopped = feedReducer(edited, sync({ ...edited.goal!, active: false, revision: 3 }))
  assert.deepEqual(stopped.scenes, [])
  const fresh = feedReducer(stopped, sync({ ...base, campaign: 2, revision: 4 }))
  assert.equal(fresh.goal?.sold_cents, 0)
  assert.deepEqual(fresh.scenes, [])
})

test('total e saldo inicial independentes, sem criar venda para dias anteriores', () => {
  const values = projectGoal(null, 50_000_000, 20_000_000)
  assert.deepEqual(values, { total: 50_000_000, left: 20_000_000, sold: 30_000_000, opening: 30_000_000 })
  assert.equal(percent(values.total, values.sold), 60)
  const started = { ...base, goal_cents: values.total, opening_sold_cents: values.opening, sold_cents: values.sold }
  const activation = feedReducer({ goal: { ...base, active: false }, scenes: [] }, sync(started))
  assert.deepEqual(activation.scenes, [])
  const live = feedReducer(activation, sync({ ...started, seq: 1, sold_cents: 31_000_001 }, sale(1, 1_000_001, 31_000_001)))
  assert.deepEqual(live.scenes.map(s => s.kind), ['sale'])
  assert.equal(remaining(live.scenes[0].goal, live.scenes[0].sold), 18_999_999)
  assert.equal(percent(live.scenes[0].goal, live.scenes[0].sold), 62)
})

test('rodada antiga recebe o total sem somar novamente as vendas registradas', () => {
  const old = { ...base, goal_cents: 25_000_000, seq: 2, sold_cents: 5_000_000 }
  const next = projectGoal(old, 50_000_000, 20_000_000)!
  assert.equal(next.opening, 25_000_000)
  const updated = { ...old, goal_cents: next.total, opening_sold_cents: next.opening, sold_cents: next.sold, revision: 2 }
  assert.deepEqual(projectGoal(updated, next.total, next.left), next)
  assert.equal(projectGoal(updated, next.total, 18_000_000)?.opening, 27_000_000)
  assert.equal(projectGoal(updated, 50_000_000, 49_999_999), null)
  const after = feedReducer({ goal: old, scenes: [] }, sync(updated))
  assert.deepEqual(after.scenes, [])
  assert.equal(remaining(after.goal!.goal_cents, after.goal!.sold_cents), 20_000_000)
})

test('a abertura entra nos marcos de 80% e 100% inclusive após correção no mesmo lote', () => {
  const live = { ...base, opening_sold_cents: 7800, sold_cents: 7800 }
  const revised = { ...live, revision: 2, seq: 2, opening_sold_cents: 7900, sold_cents: 10001 }
  const result = feedReducer({ goal: live, scenes: [] },
    sync(revised, sale(1, 100, 7900), sale(2, 2001, 10001)))
  assert.deepEqual(result.scenes.map(s => [s.kind, s.sold]), [
    ['sale', 8000], ['sprint', 8000], ['sale', 10001], ['victory', 10001],
  ])
  assert.equal(projectGoal(revised, 10000, 0)?.sold, 10001)
  assert.equal(projectGoal({ ...revised, active: false }, 10000, 10000)?.opening, 0)
})

test('rejeita saldo negativo, maior que o total, centavos fracionários e total vazio', () => {
  for (const [total, left] of [[0, 0], [100, -1], [100, 101], [1.5, 1], [100, 0.5], [NaN, 0]]) {
    assert.equal(projectGoal(null, total, left), null)
  }
})
