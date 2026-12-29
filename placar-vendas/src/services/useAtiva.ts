import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import { feedReducer, initialFeed, isAtivaDestination, type Goal, type Sale } from './ativa'

export type GoalCommand = 'ativar' | 'editar' | 'encerrar'
const setup = 'Execute supabase-recesso-ativa-setup.sql no SQL Editor do Supabase para habilitar a contagem.'
const missing = (code: string) => ['PGRST204', 'PGRST205', '42703', '42P01', 'PGRST116'].includes(code)
const disconnected = 'Sem conexão com o placar. Tentando reconectar…'

export async function configureGoal(command: GoalCommand, goal: Goal, values: { total: number, opening: number } | null, target: string | null) {
  if (command !== 'encerrar' && !values) throw new Error('Confira o valor total e o saldo que falta.')
  // As TVs de uma rodada em andamento continuam disponíveis durante a migração.
  const destination = { target_tv: target?.trim() || null }
  const change = command === 'encerrar' ? { active: false }
    : goal.opening_sold_cents == null ? destination
    : { ...destination, active: true, goal_cents: values?.total, opening_sold_cents: values?.opening }
  let query = supabase.from('recesso_ativa').update(change)
    .eq('id', 1).eq('revision', goal.revision).eq('active', command !== 'ativar')
  // Bloqueia um ajuste de saldo calculado antes de uma venda simultânea.
  if (command === 'editar' && values?.opening !== (goal.opening_sold_cents ?? 0)) query = query.eq('seq', goal.seq)
  const { data, error } = await query.select('*').maybeSingle()
  if (error) throw new Error(missing(error.code) ? setup
    : error.code === '42501' ? 'O painel está sem permissão para alterar a meta. Confira o SQL atualizado.'
    : error.code === 'P0001' ? error.message : 'Não foi possível confirmar. Confira o estado da meta antes de tentar novamente.')
  if (!data) throw new Error('A rodada mudou ou houve nova venda. Confira os valores atualizados e tente novamente.')
  return data as Goal
}

async function readSales(goal: Goal, after: number, signal: AbortSignal) {
  const sales: Sale[] = []
  let cursor = after
  while (cursor < goal.seq) {
    const { data, error } = await supabase.from('recesso_ativa_vendas')
      .select('campaign,seq,delta_cents,goal_cents,sold_cents,team_name,seller_name')
      .eq('campaign', goal.campaign).gt('seq', cursor).lte('seq', goal.seq)
      .order('seq').limit(250).abortSignal(signal)
    if (error || !data?.length) throw new Error(disconnected)
    for (const sale of data as Sale[]) {
      if (sale.seq !== cursor + 1) throw new Error(disconnected)
      sales.push(sale)
      cursor = sale.seq
    }
  }
  return sales
}

export function useAtiva(enabled: boolean, tvName?: string) {
  const [feed, dispatch] = useReducer(feedReducer, initialFeed)
  const [error, setError] = useState('')
  const wake = useRef<() => void>(() => {})
  const refresh = useCallback(() => wake.current(), [])
  const finish = useCallback((key: string) => dispatch({ type: 'finish', key }), [])

  useEffect(() => {
    if (!enabled) return
    let previous: Goal | null = null
    let stopped = false
    let reading = false
    let again = false
    let polling: number
    let request: AbortController | undefined
    async function update() {
      if (stopped) return
      if (reading) { again = true; return }
      reading = true
      window.clearTimeout(polling)
      let delay = 5000
      const abort = new AbortController()
      request = abort
      const timeout = window.setTimeout(() => abort.abort(), 15000)
      try {
        const { data, error } = await supabase.from('recesso_ativa').select('*').eq('id', 1)
          .abortSignal(abort.signal).single()
        if (error) {
          if (missing(error.code)) { delay = 30000; throw new Error(setup) }
          throw new Error(disconnected)
        }
        const goal = data as Goal
        if (!previous || previous.revision !== goal.revision || previous.seq !== goal.seq ||
          previous.target_tv !== goal.target_tv || previous.opening_sold_cents !== goal.opening_sold_cents) {
          // Uma TV que entra no meio da rodada começa no saldo atual, sem repetir anúncios.
          const animate = tvName !== undefined && isAtivaDestination(goal, tvName) && previous &&
            (!previous.active || isAtivaDestination(previous, tvName))
          const sales = animate && previous
            ? await readSales(goal, previous.campaign === goal.campaign ? previous.seq : 0, abort.signal) : []
          if (stopped) return
          previous = goal
          dispatch({ type: 'sync', goal, sales, silent: !animate })
        }
        if (!stopped) setError('')
      } catch (cause) {
        if (!stopped) setError(cause instanceof Error && cause.message === setup ? setup : disconnected)
      } finally {
        window.clearTimeout(timeout)
        reading = false
        if (!stopped) {
          polling = window.setTimeout(update, again ? 0 : delay)
          again = false
        }
      }
    }
    wake.current = update
    void update()
    const channel = supabase.channel('recesso-ativa-' + (tvName !== undefined ? 'tv' : 'painel'))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'recesso_ativa' }, update)
      .subscribe(status => { if (status === 'SUBSCRIBED') void update() })
    window.addEventListener('online', update)
    window.addEventListener('focus', update)
    return () => {
      stopped = true
      request?.abort()
      window.clearTimeout(polling)
      window.removeEventListener('focus', update)
      window.removeEventListener('online', update)
      void supabase.removeChannel(channel)
      dispatch({ type: 'reset' })
    }
  }, [enabled, tvName])
  return { ...feed, error, refresh, finish }
}
