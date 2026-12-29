import { useEffect, useState } from 'react'
import { ArrowUpRight, Flag, MonitorPlay, Play, Radio, Square } from 'lucide-react'
import { isAtivaDestination, money, parseAmount, parseGoal, percent, projectGoal, reais, registeredTvs, remaining, tvKey, tvNames, type Goal } from '../services/ativa'
import { configureGoal, useAtiva, type GoalCommand } from '../services/useAtiva'
import { supabase } from '../services/supabaseClient'
import './AtivaControls.css'

interface Draft {
  total: string
  balance?: string
  balanceSeq?: number
  revision: number
  target: string | null
  custom?: string
}

async function loadDestinations() {
  const [settings, teams] = await Promise.all([
    supabase.from('placar_settings').select('overlay_url').in('category', ['INSS', 'CLT']),
    supabase.from('teams').select('name').in('category', ['INSS', 'CLT']),
  ])
  if (!settings.data && !teams.data) return null
  return tvNames([
    ...(settings.data ?? []).flatMap(row => registeredTvs(row.overlay_url)),
    ...(teams.data ?? []).map(row => row.name),
  ])
}

function useDestinations() {
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    let disposed = false
    const reload = () => {
      void loadDestinations().then(result => {
        if (!disposed && result) setNames(result)
      })
    }
    reload()
    window.addEventListener('focus', reload)
    return () => {
      disposed = true
      window.removeEventListener('focus', reload)
    }
  }, [])
  return names
}

export default function AtivaControls({ localTvs }: { localTvs: string[] }) {
  const { goal, error, refresh } = useAtiva(true)
  const names = useDestinations()
  const [draft, setDraft] = useState<Draft>()
  const [confirmed, setConfirmed] = useState<Goal>()
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const legacy = goal !== null && goal.opening_sold_cents == null
  const stale = draft && goal && draft.revision !== goal.revision
  const newSale = draft?.balanceSeq !== undefined && goal?.seq !== draft.balanceSeq
  const current: Draft = draft ?? {
    total: goal?.goal_cents ? reais(goal.goal_cents) : '',
    revision: goal?.revision ?? 0,
    target: goal?.target_tv ?? null,
  }
  const liveBalance = goal?.active ? reais(remaining(goal.goal_cents, goal.sold_cents)) : ''
  const balance = current.balance ?? liveBalance
  const total = parseGoal(current.total)
  const left = parseAmount(balance)
  const values = total && left !== null ? projectGoal(goal, total, left) : null
  const preview = values && (!goal?.active || goal.goal_cents !== total || goal.sold_cents !== values.sold)
  const locked = !goal || busy || !!stale || newSale
  const thisTv = localStorage.getItem('tvName') || ''
  const options = tvNames([current.target, goal?.target_tv, ...localTvs, ...names, thisTv])
  const target = current.custom?.trim() ?? current.target
  const command = goal?.active ? 'editar' : 'ativar'
  const sameAmount = goal?.active && goal.goal_cents === total && goal.sold_cents === values?.sold
  const unchanged = sameAmount && tvKey(goal?.target_tv ?? '') === tvKey(target ?? '')
  const canSwitchTv = sameAmount && goal.target_tv !== undefined
  const disabled = locked || !values || unchanged || target === '' || (legacy && !canSwitchTv)
  const button = goal?.active ? sameAmount && !unchanged ? 'Atualizar TV' : 'Atualizar meta'
    : target === null ? 'Ativar nas TVs' : 'Ativar na TV'
  const message = confirmed && goal?.revision === confirmed.revision
    ? confirmed.active ? 'Meta de ' + money(confirmed.goal_cents) + ' salva para ' + (confirmed.target_tv || 'todas as TVs') + '.'
      : 'Rodada encerrada. As TVs voltaram aos placares anteriores.' : ''

  function edit(change: Partial<Draft>) {
    setDraft({ ...current, ...change })
    setConfirmed(undefined)
    setFailure('')
  }

  async function save(action: GoalCommand) {
    if (locked || (action === 'encerrar' ? goal.target_tv === undefined : disabled)) return
    if (action === 'encerrar' && !window.confirm('Encerrar a rodada e voltar aos placares anteriores? A próxima ativação usará o novo saldo informado.')) return
    setFailure('')
    setConfirmed(undefined)
    setBusy(true)
    try {
      const result = await configureGoal(action, goal, values, target)
      setDraft(undefined)
      setConfirmed(result)
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'Não foi possível atualizar a meta.')
    } finally {
      setBusy(false)
      refresh()
    }
  }

  return (
    <section className="ativa-admin" aria-label="Meta Recesso Ativa">
      <div className="aa-intro">
        <div className="aa-title">
          <Flag size={21} aria-hidden />
          <h2>Meta Recesso Ativa</h2>
          {goal?.active && <span><Radio size={14} /> No ar · {goal.target_tv || 'Todas as TVs'}</span>}
        </div>
        <p>O total define os 100% da barra. Cada venda de INSS e CLT reduz o saldo que falta.</p>
        <div className="aa-links">
          {import.meta.env.DEV && <a href="#/meta-recesso-ativa/demo" target="_blank" rel="noopener noreferrer">
            <MonitorPlay size={17} /> Testar animações
          </a>}
          {isAtivaDestination(goal, thisTv) && <a href="#/meta-recesso-ativa" target="_blank" rel="noopener noreferrer">
            Abrir placar <ArrowUpRight size={16} />
          </a>}
        </div>
      </div>
      <form className="aa-form" onSubmit={event => { event.preventDefault(); void save(command) }}>
        <div className="aa-fields">
          <MoneyField id="ativa-total" label="Valor total da meta" hint="Título do placar" value={current.total}
            disabled={locked} onEdit={value => edit({ total: value })} />
          <MoneyField id="ativa-goal" label="Valor da meta conjunta" hint="Quanto falta agora" value={balance}
            disabled={locked} onEdit={value => edit({
              balance: value, balanceSeq: goal?.active ? goal.seq : undefined,
            })} />
          <div>
            <label htmlFor="ativa-tv">Exibir em</label>
            <select id="ativa-tv" disabled={locked}
              value={current.custom !== undefined ? 'other' : current.target ? 'tv:' + current.target : 'all'}
              onChange={event => {
                const value = event.target.value
                edit({ target: value.startsWith('tv:') ? value.slice(3) : null, custom: value === 'other' ? '' : undefined })
              }}>
              <option value="all">Todas as TVs</option>
              {options.map(tv => <option key={tv} value={'tv:' + tv}>{tv}</option>)}
              <option value="other">Outra TV…</option>
            </select>
          </div>
          <button type="submit" className="aa-primary" disabled={disabled}>
            <Play size={16} fill="currentColor" /> {busy ? 'Salvando…' : button}
          </button>
        </div>
        {current.custom !== undefined && <div className="aa-custom">
          <label htmlFor="ativa-other">Nome cadastrado na TV</label>
          <input id="ativa-other" className="aa-input" value={current.custom} required maxLength={120}
            disabled={locked} onChange={event => edit({ custom: event.target.value })} />
        </div>}
        {stale || newSale ? <p className="aa-error" role="alert">
          {stale ? 'Outro líder alterou a rodada.' : 'O saldo mudou durante a edição. Agora faltam R$ ' + liveBalance + '.'}{' '}
          <button type="button" onClick={() => {
            setDraft(stale ? undefined : { ...current, balance: undefined, balanceSeq: undefined })
            setFailure('')
          }}>{stale ? 'Carregar alterações' : 'Usar saldo atualizado'}</button>
        </p> : <>
          {current.total && !total && <p className="aa-error" role="alert">Informe um total positivo, como 500.000,00.</p>}
          {balance && left === null && <p className="aa-error" role="alert">Informe quanto falta em reais, como 200.000,00.</p>}
          {total !== null && left !== null && !values && <p className="aa-error" role="alert">
            {left > total ? 'O saldo não pode ser maior que a meta total.' : 'Confira os valores. O total precisa cobrir o saldo e as vendas já registradas nesta rodada.'}
          </p>}
          {values && preview && <p className="aa-preview" role="status">
            <strong>{percent(values.total, values.sold)}% da meta</strong> · {money(values.sold)} já vendidos · {values.left ? 'Falta ' + money(values.left) : 'Meta batida'}
          </p>}
        </>}
      </form>
      {goal?.active && <Progress goal={goal} busy={locked || goal.target_tv === undefined} close={() => void save('encerrar')} />}
      {(legacy || error || failure || message) && <div role="status" className="aa-feedback">
        {legacy || error ? <p className="aa-error">{error || 'Execute o arquivo supabase-recesso-ativa-setup.sql atualizado no Supabase para liberar o total e o saldo.'} <button onClick={refresh}>Verificar novamente</button></p>
          : failure ? <p className="aa-error">{failure}</p> : message}
      </div>}
    </section>
  )
}

interface MoneyFieldProps {
  id: string
  label: string
  hint: string
  value: string
  disabled: boolean
  onEdit: (value: string) => void
}

function MoneyField({ id, label, hint, value, disabled, onEdit }: MoneyFieldProps) {
  return <div>
    <span className="aa-hint" id={id + '-hint'}>{hint}</span>
    <label htmlFor={id}>{label}</label>
    <div className="aa-input">
      <span>R$</span>
      <input id={id} aria-describedby={id + '-hint'} placeholder="0,00" inputMode="decimal" autoComplete="off"
        value={value} disabled={disabled} maxLength={23} onChange={event => onEdit(event.target.value)}
        onBlur={() => {
          const cents = parseAmount(value)
          if (!disabled && cents !== null && reais(cents) !== value) onEdit(reais(cents))
        }} />
    </div>
  </div>
}

function Progress({ goal, busy, close }: { goal: Goal, busy: boolean, close: () => void }) {
  const pct = percent(goal.goal_cents, goal.sold_cents)
  const left = remaining(goal.goal_cents, goal.sold_cents)
  return <div className="aa-status">
    <div>
      <div><b>{pct}%</b> · {money(goal.sold_cents)} em vendas <strong>{left ? 'Falta ' + money(left) : 'Meta batida!'}</strong></div>
      <progress aria-label="Percentual da meta" max={goal.goal_cents} value={Math.min(goal.sold_cents, goal.goal_cents)} />
    </div>
    <button onClick={close} disabled={busy}><Square size={13} fill="currentColor" /> Encerrar rodada</button>
  </div>
}
