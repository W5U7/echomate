export type PixelParticleKind =
  | 'zzz'
  | 'tear'
  | 'heart'
  | 'sparkle'
  | 'question'
  | 'bubble'
  | 'butterfly'
  | 'bone'
  | 'star'
  | 'paw_note'
  | 'gel_drop'

export interface PixelParticle {
  id: number
  kind: PixelParticleKind
  /** Position in 64x64 sprite grid coordinates */
  x: number
  y: number
  vx: number
  vy: number
  ageMs: number
  maxAgeMs: number
  phase: number
  color?: string
}

export interface SpawnPixelParticleInput {
  kind: PixelParticleKind
  x: number
  y: number
  vx?: number
  vy?: number
  maxAgeMs?: number
  phase?: number
  color?: string
}

export const MAX_PIXEL_PARTICLES = 8

let nextParticleId = 1

export function createPixelParticle(input: SpawnPixelParticleInput): PixelParticle {
  const defaults = DEFAULT_PARTICLE_MOTION[input.kind]
  return {
    id: nextParticleId++,
    kind: input.kind,
    x: input.x,
    y: input.y,
    vx: input.vx ?? defaults.vx,
    vy: input.vy ?? defaults.vy,
    ageMs: 0,
    maxAgeMs: input.maxAgeMs ?? defaults.maxAgeMs,
    phase: input.phase ?? 0,
    color: input.color
  }
}

const DEFAULT_PARTICLE_MOTION: Readonly<
  Record<PixelParticleKind, { vx: number; vy: number; maxAgeMs: number }>
> = {
  zzz: { vx: 2.2, vy: -7.5, maxAgeMs: 2100 },
  tear: { vx: -1.5, vy: 5.5, maxAgeMs: 750 },
  heart: { vx: 0, vy: -11.0, maxAgeMs: 1200 },
  sparkle: { vx: 0, vy: -6.0, maxAgeMs: 850 },
  question: { vx: 0, vy: -4.5, maxAgeMs: 1300 },
  bubble: { vx: 1.0, vy: -9.0, maxAgeMs: 1450 },
  butterfly: { vx: 14.0, vy: -1.2, maxAgeMs: 2400 },
  bone: { vx: 1.4, vy: -6.2, maxAgeMs: 1800 },
  star: { vx: 0, vy: -8.0, maxAgeMs: 1100 },
  paw_note: { vx: 1.8, vy: -8.5, maxAgeMs: 1150 },
  gel_drop: { vx: 4.5, vy: -12.0, maxAgeMs: 700 }
}

export function pushPixelParticle(
  particles: PixelParticle[],
  input: SpawnPixelParticleInput
): PixelParticle {
  if (particles.length >= MAX_PIXEL_PARTICLES) {
    particles.shift()
  }
  const particle = createPixelParticle(input)
  particles.push(particle)
  return particle
}

export function stepPixelParticles(particles: PixelParticle[], dtMs: number): void {
  const dtSec = Math.max(0, dtMs) / 1000
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]
    p.ageMs += Math.max(0, dtMs)
    if (p.ageMs >= p.maxAgeMs) {
      particles.splice(i, 1)
      continue
    }

    p.x += p.vx * dtSec
    p.y += p.vy * dtSec

    if (p.kind === 'zzz' || p.kind === 'heart' || p.kind === 'bubble' || p.kind === 'paw_note') {
      p.x += Math.sin(p.ageMs / 240 + p.phase) * 3.0 * dtSec
    } else if (p.kind === 'butterfly') {
      p.y += Math.sin(p.ageMs / 130 + p.phase) * 14.0 * dtSec
    } else if (p.kind === 'gel_drop') {
      p.vy += 32.0 * dtSec
    }
  }
}

export function renderPixelParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly PixelParticle[],
  destX: number,
  destY: number,
  scale: number
): void {
  if (particles.length === 0) return

  const prevAlpha = ctx.globalAlpha
  for (const p of particles) {
    const progress = Math.min(1, p.ageMs / Math.max(1, p.maxAgeMs))
    const fadeOut = progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1
    const fadeIn = progress < 0.12 ? progress / 0.12 : 1
    ctx.globalAlpha = prevAlpha * Math.max(0, Math.min(1, fadeIn * fadeOut))

    const gx = Math.round(p.x)
    const gy = Math.round(p.y)
    const px = (dx: number, dy: number, w: number, h: number, color: string): void => {
      ctx.fillStyle = color
      ctx.fillRect(destX + (gx + dx) * scale, destY + (gy + dy) * scale, w * scale, h * scale)
    }

    drawSingleParticle(px, p, progress)
  }
  ctx.globalAlpha = prevAlpha
}

type ParticlePlotter = (dx: number, dy: number, w: number, h: number, color: string) => void

function drawSingleParticle(px: ParticlePlotter, p: PixelParticle, progress: number): void {
  const dark = '#2B314A'

  if (p.kind === 'zzz') {
    const main = p.color ?? '#9CC2FF'
    // Crisp 6x7 pixel 'Z' with subtle shadow border
    px(0, 0, 6, 2, dark)
    px(3, 2, 3, 2, dark)
    px(1, 3, 3, 2, dark)
    px(0, 5, 6, 2, dark)

    px(0, 0, 5, 1, main)
    px(3, 1, 2, 1, main)
    px(2, 2, 2, 1, main)
    px(1, 3, 2, 1, main)
    px(0, 4, 5, 1, main)
    return
  }

  if (p.kind === 'tear') {
    const cyan = p.color ?? '#74E1FF'
    px(0, 0, 2, 2, cyan)
    px(0, 0, 1, 1, '#FFFFFF')
    return
  }

  if (p.kind === 'heart') {
    const pink = p.color ?? '#FF6B9D'
    // Crisp 7x6 pixel heart
    px(1, 0, 2, 1, dark)
    px(4, 0, 2, 1, dark)
    px(0, 1, 7, 3, dark)
    px(1, 4, 5, 1, dark)
    px(2, 5, 3, 1, dark)
    px(3, 6, 1, 1, dark)

    px(1, 1, 2, 2, pink)
    px(4, 1, 2, 2, pink)
    px(2, 2, 3, 2, pink)
    px(3, 4, 1, 1, pink)
    px(1, 1, 1, 1, '#FFFFFF')
    return
  }

  if (p.kind === 'sparkle' || p.kind === 'star') {
    const gold = p.color ?? '#FFD866'
    px(2, 0, 1, 5, gold)
    px(0, 2, 5, 1, gold)
    px(2, 2, 1, 1, '#FFFFFF')
    return
  }

  if (p.kind === 'question') {
    const accent = p.color ?? '#5277FF'
    px(1, 0, 4, 1, dark)
    px(0, 1, 2, 1, dark)
    px(4, 1, 2, 2, dark)
    px(2, 3, 2, 2, dark)
    px(2, 6, 2, 2, dark)

    px(1, 0, 3, 1, accent)
    px(4, 1, 1, 2, accent)
    px(2, 3, 2, 1, accent)
    px(2, 6, 2, 1, accent)
    return
  }

  if (p.kind === 'bubble') {
    const rim = p.color ?? '#9EEBFF'
    if (progress > 0.85) {
      // Pop burst!
      px(0, 0, 1, 1, '#FFFFFF')
      px(4, 0, 1, 1, '#FFFFFF')
      px(0, 4, 1, 1, rim)
      px(4, 4, 1, 1, rim)
      return
    }
    px(1, 0, 3, 1, rim)
    px(0, 1, 1, 3, rim)
    px(4, 1, 1, 3, rim)
    px(1, 4, 3, 1, rim)
    px(1, 1, 3, 3, 'rgba(158, 235, 255, 0.35)')
    px(1, 1, 1, 1, '#FFFFFF')
    return
  }

  if (p.kind === 'butterfly') {
    const wing = p.color ?? '#FFE169'
    const flapUp = Math.floor(p.ageMs / 110) % 2 === 0
    if (flapUp) {
      px(0, 0, 2, 2, wing)
      px(4, 0, 2, 2, wing)
      px(1, 2, 1, 1, '#FFA94D')
      px(4, 2, 1, 1, '#FFA94D')
    } else {
      px(0, 1, 2, 2, wing)
      px(4, 1, 2, 2, wing)
    }
    px(2, 1, 2, 2, dark)
    return
  }

  if (p.kind === 'bone') {
    const cream = p.color ?? '#FFF6E8'
    px(0, 0, 2, 4, dark)
    px(6, 0, 2, 4, dark)
    px(1, 1, 6, 2, dark)
    px(0, 1, 2, 2, cream)
    px(6, 1, 2, 2, cream)
    px(1, 1, 6, 2, cream)
    return
  }

  if (p.kind === 'paw_note') {
    // Crisp 5x6 purr music note (6 px() calls)
    const noteColor = p.color ?? '#FF8CB8'
    px(2, 0, 3, 2, dark)
    px(2, 1, 1, 4, dark)
    px(0, 3, 3, 3, dark)
    px(2, 0, 2, 1, noteColor)
    px(1, 4, 2, 1, noteColor)
    px(1, 4, 1, 1, '#FFFFFF')
    return
  }

  if (p.kind === 'gel_drop') {
    // Glossy 3x4 flying translucent gel splash droplet (4 px() calls)
    const dropColor = p.color ?? '#57D0FF'
    px(1, 0, 1, 1, '#A8F0FF')
    px(0, 1, 3, 2, dropColor)
    px(1, 3, 1, 1, '#163973')
    px(0, 1, 1, 1, '#FFFFFF')
  }
}
