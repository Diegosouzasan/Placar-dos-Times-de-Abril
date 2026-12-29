import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { ArrowLeft, Play, RotateCcw, Settings2, VolumeX } from 'lucide-react'
import {
  duration, feedReducer, inSprint, isAtivaDestination, money, percent, reais, remaining,
  type Feed, type Goal, type Sale, type Scene,
} from '../services/ativa'
import { AtivaLights } from './AtivaLights'
import './AtivaBoard.css'

const sounds = {
  sale: '/audio/recesso-venda.mp3',
  sprint: '/audio/recesso-reta.mp3',
  victory: '/audio/recesso-vitoria.mp3',
}

interface Props extends Feed {
  error?: string
  admin?: string
  audioEnabled?: boolean
  onAudioEnabled?: (enabled: boolean) => void
  tvName?: string
  finish: (key: string) => void
  preview?: { start: () => void, label: string }
}

function CompanyLogo() {
  return <img className="ar-logo" src="/img/Logo Nosso Consignado.png" alt="Nosso Consignado" />
}

function useSound(scene: Scene | undefined, enabled: boolean, onAudioEnabled?: (enabled: boolean) => void) {
  const audio = useRef<HTMLAudioElement>(null)
  const kind = scene?.kind
  const key = scene?.key
  const [audible, setAudible] = useState(enabled)
  const play = useCallback((src: string, test = false) => {
    const player = audio.current
    if (!player) return
    player.src = src
    player.volume = test ? 0 : .9
    player.play().then(() => {
      setAudible(true)
      onAudioEnabled?.(true)
    }).catch((err: DOMException) => {
      if (err.name === 'NotAllowedError') {
        setAudible(false)
        onAudioEnabled?.(false)
      }
    })
  }, [onAudioEnabled])

  useEffect(() => {
    const player = audio.current
    if (kind) play(sounds[kind])
    return () => player?.pause()
  }, [kind, key, play])

  function enable() {
    if (!audible) play(scene ? sounds[scene.kind] : sounds.sale, !scene)
  }
  return { audio, audible, enable }
}

function Counter({ from, to, won }: { from: number, to: number, won: boolean }) {
  const [value, setValue] = useState(from)
  useEffect(() => {
    if (from === to) return
    const start = performance.now()
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame: number
    function tick(now: number) {
      const t = reduced ? 1 : Math.min(1, Math.max(0, (now - start - 170) / 1490))
      const eased = t < .4 ? 6.25 * t ** 3 : 1 - (1 - t) ** 3 / .36
      setValue(Math.round(from + (to - from) * eased))
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [from, to])

  const formatted = reais(value)
  const split = formatted.search(/[.,]/)
  // A mesma largura para todos os algarismos evita que a moeda pulse a cada quadro.
  const length = formatted.replace(/[.,]/g, '').length * 97 + (formatted.match(/[.,]/g)?.length ?? 0) * 36
  const width = Math.min(827, length)
  const height = 161 * width / length
  return <svg className="ar-type" viewBox="0 0 1000 260" role="img"
    aria-label={(won ? 'Meta batida. Total vendido ' : 'Falta ') + money(to)}>
    <text x={won ? -4 : -2} y="83" fontSize={won ? 104 : 62} letterSpacing="-1" textLength={won ? 727 : 189} lengthAdjust="spacingAndGlyphs">
      {won ? 'META BATIDA!' : 'FALTA'}
    </text>
    <g transform={'translate(0 ' + (169 - height / 2) + ')'}>
      <text x="-4" y={height * .727} fontSize={height * .67} letterSpacing="4" textLength={height * .94} lengthAdjust="spacingAndGlyphs">R$</text>
      <text className="ar-digits" x={height * 1.025} y={height * .84} fontSize={height} textLength={width}
        lengthAdjust="spacingAndGlyphs">{formatted.slice(0, split)}<tspan fill="var(--aqua)">{formatted.slice(split)}</tspan></text>
    </g>
  </svg>
}

function SaleMessage({ sale }: { sale: Sale }) {
  const size = Math.max(sale.seller_name.length, sale.team_name.length)
  return <div className={'ar-sale' + (size > 27 ? ' ar-long' : '')} role="status">
    <div><span>{sale.team_name}</span><strong>{sale.seller_name}</strong></div>
    <div><span>Vendeu</span><strong>{money(sale.delta_cents)}</strong></div>
  </div>
}

function Celebration({ scene }: { scene: Scene }) {
  const win = scene.kind === 'victory'
  return <div className={'ar-celebration ' + (win ? 'ar-victory' : 'ar-sprint')} role="status">
    <div className="ar-halo" />
    <AtivaLights kind={scene.kind} />
    <div className="ar-chapter">
      <div className="ar-kicker">{win ? '100% DA META' : percent(scene.goal, scene.sold) + '% DA META'}</div>
      <h2><span>{win ? 'META' : 'RETA'}</span>{' '}<em>{win ? 'BATIDA!' : 'FINAL'}</em></h2>
      <p>{win ? 'Juntos, vendemos ' + money(scene.sold) : 'Só faltam ' + money(scene.goal - scene.sold)}</p>
    </div>
    {win && <div className="ar-finale">
      <h2><span>Parabéns,</span>{' '}<em>equipe!</em></h2>
      <p>Cada venda fez a diferença.</p>
      <CompanyLogo />
    </div>}
  </div>
}

export function AtivaBoard({ goal, scenes, error, admin, audioEnabled = false, onAudioEnabled, tvName, finish, preview }: Props) {
  const scene = scenes[0]
  const { audio, audible, enable } = useSound(scene, audioEnabled, onAudioEnabled)
  const key = scene?.key
  const kind = scene?.kind
  const speed = !preview && scenes.length > 6 && kind === 'sale' ? 2500 : undefined
  useEffect(() => {
    if (!key || !kind) return
    const timer = window.setTimeout(() => finish(key), speed ?? duration[kind])
    return () => window.clearTimeout(timer)
  }, [key, kind, finish, speed])

  const soundButton = !audible && <button onClick={enable}><VolumeX size={18} /> Ativar som</button>
  if (!goal || !isAtivaDestination(goal, tvName ?? '')) return <main className="ar-board ar-wait">
    <audio ref={audio} preload="auto" />
    <div className="ar-actions">{soundButton}</div>
    <CompanyLogo />
    <h1>Aguardando ativação</h1>
    <p role="status">{error || (goal ? (tvName ? 'TV ' + tvName : 'Identifique esta TV no placar do INSS ou da CLT.') : 'Conectando ao placar…')}</p>
    <a href="#/">Voltar ao menu</a>
  </main>

  const target = scene?.goal ?? goal.goal_cents
  const sold = scene?.sold ?? goal.sold_cents
  const left = remaining(target, sold)
  const sale = scene?.sale
  const before = sold - (sale?.delta_cents ?? 0)
  const won = left === 0 && before >= target
  const sprint = inSprint(target, sold)
  const pct = percent(target, sold)
  return <main className={'ar-board' + (sprint ? ' ar-last' : '')}>
    <audio ref={audio} preload="auto" />
    <div className="ar-stars" aria-hidden="true" />
    {sprint && <div className="ar-heading">Reta final</div>}
    <div className="ar-actions">
      {preview && !scene && <button className="ar-play" onClick={() => { enable(); preview.start() }}>
        {won ? <RotateCcw size={17} /> : <Play size={17} fill="currentColor" />}
        {preview.label}
      </button>}
      {soundButton}
      <a href={admin ?? '#/'} className="ar-quiet" aria-label={admin ? 'Painel dos líderes' : 'Voltar ao menu'}>
        {admin ? <Settings2 size={19} /> : <ArrowLeft size={19} />}
      </a>
    </div>
    {sale && <AtivaLights key={scene.key} kind="sale" />}
    <div className="ar-hero">
      <Counter key={scene?.key ?? [goal.campaign, goal.seq, goal.revision].join('-')}
        from={won ? before : remaining(target, before)} to={won ? sold : left} won={won} />
      {won && !sale && <p className="ar-thanks">Parabéns a todas as equipes!</p>}
    </div>
    {sale && <SaleMessage key={scene.key} sale={sale} />}
    <footer className="ar-progress">
      <div className="ar-progress-text">
        <strong>{pct}%</strong>
        <span>Meta de {money(target)}</span>
      </div>
      <div className="ar-track" role="progressbar" aria-valuenow={pct} aria-label="Meta alcançada">
        <div style={{ transform: 'scaleX(' + Math.min(1, sold / target) + ')' }} />
      </div>
    </footer>
    <CompanyLogo />
    {scene && !sale && <Celebration key={scene.key} scene={scene} />}
    {error && <p className="ar-offline" role="alert">{error}</p>}
  </main>
}

export function AtivaDemo() {
  const example: Goal = { active: true, revision: 1, campaign: 1, goal_cents: 30000000, opening_sold_cents: 6509700, sold_cents: 6509700, seq: 0, started_at: null, target_tv: null }
  const [feed, dispatch] = useReducer(feedReducer, { goal: example, scenes: [] })
  const finish = useCallback((key: string) => dispatch({ type: 'finish', key }), [])
  function start() {
    const sampleSales: Sale[] = [
      { seq: 1, team_name: 'Águias', seller_name: 'Ana Lima', delta_cents: 4090300, sold_cents: 10600000 },
      { seq: 2, team_name: 'Tropa de Elite', seller_name: 'Rafael Costa', delta_cents: 13400000, sold_cents: 24000000 },
      { seq: 3, team_name: 'Patroas', seller_name: 'Júlia Alves', delta_cents: 6000000, sold_cents: 30000000 },
    ].map(sale => ({ ...sale, goal_cents: example.goal_cents, campaign: 1 }))
    dispatch({ type: 'reset' })
    dispatch({ type: 'sync', goal: example, sales: [] })
    dispatch({ type: 'sync', goal: { ...example, seq: 3, sold_cents: example.goal_cents }, sales: sampleSales })
  }
  return <AtivaBoard {...feed} preview={{ start, label: feed.goal?.seq ? 'Repetir' : 'Iniciar teste' }} finish={finish} />
}
