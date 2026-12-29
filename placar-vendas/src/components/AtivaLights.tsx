import { useEffect, useRef } from 'react'
import { duration, type Scene } from '../services/ativa'

const tau = Math.PI * 2
const colors = ['#04ead6', '#f7ffed', '#28ffb4', '#dfff66']
const clamp = (x: number) => Math.min(1, Math.max(0, x))

// The arc and its moving highlight share the same path, even on portrait displays.
function arc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number, color: string) {
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.arc(x, y, r, 0, tau)
  ctx.strokeStyle = color + '42'
  ctx.stroke()
  const px = x + r * Math.cos(angle)
  const py = y + r * Math.sin(angle)
  const tail = ctx.createLinearGradient(x + r * Math.cos(angle - .31), y + r * Math.sin(angle - .31), px, py)
  tail.addColorStop(0, 'transparent')
  tail.addColorStop(1, color)
  ctx.beginPath()
  ctx.arc(x, y, r, angle - .31, angle)
  ctx.lineWidth = 3.1
  ctx.strokeStyle = tail
  ctx.shadowColor = color
  ctx.shadowBlur = 14
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(px, py, 4.1, 0, tau)
  ctx.fillStyle = '#fff'
  ctx.fill()
  ctx.shadowBlur = 0
}

function burst(ctx: CanvasRenderingContext2D, t: number, width: number, height: number, side: number) {
  for (let i = 0; i < 110; i++) {
    const elapsed = t - (i % 11) * .043
    if (elapsed < 0) continue
    const seed = (i * 37 % 113) / 113
    const vx = (.10 + .32 * seed) * width
    const vy = (.75 + .69 * (i * 47 % 103) / 103) * height
    const x = side * (.51 * width - vx * (1 - Math.exp(-elapsed * .9)))
    const y = height * .48 - vy * elapsed + height * .355 * elapsed ** 2
    if (y > height * .53) continue
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(i + elapsed * 5 * (seed + .5))
    ctx.fillStyle = colors[i % 4]
    ctx.fillRect(-4, -8, 8 * Math.cos(i + elapsed * 8), 8 + seed * 12)
    ctx.restore()
  }
}

function draw(ctx: CanvasRenderingContext2D, width: number, height: number, kind: Scene['kind'], t: number) {
  const w = width / 2
  const h = height / 2
  const end = duration[kind] / 1000
  ctx.clearRect(-w, -h, width, height)
  ctx.save()
  ctx.globalAlpha = clamp(t * 4) * clamp((end - t) * 2)
  if (kind === 'sale') {
    // A fast pass across the numbers, then two arcs frame the seller's name.
    const travel = 1 - Math.pow(1 - clamp(t / 1.6), 3)
    const x = width * (travel * 1.35 - .75)
    const glow = ctx.createRadialGradient(x, .28 * h, 0, x, .28 * h, h * .8)
    glow.addColorStop(0, '#00e8dc59')
    glow.addColorStop(1, '#00e8dc00')
    ctx.fillStyle = glow
    ctx.fillRect(-w, -h, width, height)
    const radius = Math.max(w, h) * 1.65
    arc(ctx, w * .75, h * .78 + radius, radius, 3.75 + t * .45, colors[0])
    arc(ctx, w * .82 + radius, -h * .73, radius, 2.2 + t * .56, colors[1])
  } else {
    const win = kind === 'victory'
    const cycle = win && t > 4.5 ? t - 4.5 : t
    const entry = Math.pow(1 - clamp(cycle / 1.05), 3)
    const drift = Math.sin(t * 1.8) * .035
    const radius = Math.max(w, h) * 1.58
    const phase = (cycle * .41 + (1 - entry) * .4) % 1.58 - .79
    for (const sign of [-1, 1]) {
      const color = colors[sign === 1 ? 0 : 3]
      arc(ctx, 0, sign * (radius + h * (.67 - entry * .65 + drift)), radius, -sign * Math.PI / 2 + phase, color)
      arc(ctx, sign * (radius + w * (.81 - entry * .79 - drift)), 0, radius, Math.PI / 2 + sign * Math.PI / 2 + phase * .74, color)
      if (win) burst(ctx, cycle - .44, width, height, sign)
    }
    // Sparks travel out of the focal point, then slow down at the edges.
    if (cycle < 2.3) {
      const p = clamp((cycle - .18) / 2.12)
      ctx.globalAlpha *= 1 - p
      for (let i = 0; i < 84; i++) {
        const a = tau * i / 84
        const d = (1 - (1 - p) ** 4) * (.65 + .59 * ((i * 11) % 31) / 31)
        ctx.save()
        ctx.translate(Math.cos(a) * w * d, Math.sin(a) * h * d)
        ctx.rotate(a)
        ctx.fillStyle = colors[i % 4]
        ctx.fillRect(0, 0, 2 + 32 * (1 - p) ** 6, 2.2)
        ctx.restore()
      }
    }
  }
  ctx.restore()
}

export function AtivaLights({ kind }: { kind: Scene['kind'] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const surface = canvas.current
    const ctx = surface?.getContext('2d')
    if (!surface || !ctx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const resize = () => {
      const scale = 1800 / Math.max(1, surface.clientWidth, surface.clientHeight)
      surface.width = Math.round(surface.clientWidth * scale)
      surface.height = Math.round(surface.clientHeight * scale)
      ctx.translate(surface.width / 2, surface.height / 2)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(surface)
    const start = performance.now()
    let frame = 0
    function tick(now: number) {
      if (!ctx || !surface) return
      draw(ctx, surface.width, surface.height, kind, (now - start) / 1000)
      if (now - start < duration[kind]) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [kind])

  return <canvas aria-hidden="true" ref={canvas} className="ar-lights" />
}
