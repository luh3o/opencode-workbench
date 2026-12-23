export type BeamPaletteId = "gemini" | "aurora" | "colorful" | "neon" | "pastel" | "ember" | "ice"

export type BeamStyle = "flow" | "breathe"

export const BEAM_PALETTES: Record<BeamPaletteId, readonly (readonly number[])[]> = {
  gemini: [
    [0.26, 0.52, 0.96, 1],
    [0.61, 0.45, 0.8, 1],
    [0.92, 0.26, 0.21, 1],
    [0.98, 0.55, 0.2, 1],
    [0.98, 0.74, 0.02, 1],
    [0.2, 0.66, 0.33, 1],
  ],
  aurora: [
    [0.16, 0.88, 0.62, 1],
    [0.15, 0.74, 0.98, 1],
    [0.46, 0.38, 0.98, 1],
    [0.86, 0.44, 0.98, 1],
  ],
  colorful: [
    [0.2, 0.82, 0.44, 1],
    [0.18, 0.58, 0.95, 1],
    [0.68, 0.34, 0.95, 1],
    [0.98, 0.34, 0.64, 1],
    [0.98, 0.62, 0.22, 1],
  ],
  neon: [
    [0, 0.84, 0.98, 1],
    [0.28, 0.4, 1, 1],
    [0.82, 0.2, 0.98, 1],
    [0.98, 0.2, 0.58, 1],
  ],
  pastel: [
    [0.98, 0.72, 0.8, 1],
    [0.98, 0.86, 0.68, 1],
    [0.72, 0.92, 0.78, 1],
    [0.7, 0.86, 0.98, 1],
    [0.84, 0.76, 0.98, 1],
  ],
  ember: [
    [0.98, 0.76, 0.25, 1],
    [0.98, 0.52, 0.16, 1],
    [0.92, 0.28, 0.18, 1],
    [0.74, 0.16, 0.28, 1],
  ],
  ice: [
    [0.86, 0.96, 1, 1],
    [0.62, 0.88, 0.98, 1],
    [0.42, 0.74, 0.98, 1],
    [0.62, 0.62, 0.98, 1],
  ],
}

export type BeamTarget = "content" | "timeline" | "sidebar"

export const BEAM_WAITING_PALETTE: readonly (readonly number[])[] = [
  [0.86, 0.35, 0.02, 0.35],
  [0.96, 0.62, 0.04, 1],
  [1, 0.8, 0.25, 1],
  [0.96, 0.62, 0.04, 1],
  [0.86, 0.35, 0.02, 0.35],
]
const BEAM_WAITING_SPEED_SCALE = 0.35

export const BEAM_PALETTE_IDS: BeamPaletteId[] = ["gemini", "aurora", "colorful", "neon", "pastel", "ember", "ice"]
export const BEAM_DEFAULT_PALETTE: BeamPaletteId = "gemini"
export const BEAM_STYLE_IDS: BeamStyle[] = ["flow", "breathe"]
export const BEAM_DEFAULT_STYLE: BeamStyle = "flow"
export const BEAM_TARGET_IDS: BeamTarget[] = ["content", "timeline", "sidebar"]
export const BEAM_DEFAULT_TARGET: BeamTarget = "timeline"
export const BEAM_DEFAULT_SPEED = 100
export const BEAM_DEFAULT_THICKNESS = 100
export const BEAM_SCALE_PERCENT_MIN = 25
export const BEAM_SCALE_PERCENT_MAX = 200

// Uses indexOf and loops rather than includes/fill: the desktop runtime only guarantees basic ECMAScript.
export function isBeamPalette(value: unknown): value is BeamPaletteId {
  return typeof value === "string" && (BEAM_PALETTE_IDS as string[]).indexOf(value) >= 0
}

export function isBeamTarget(value: unknown): value is BeamTarget {
  return typeof value === "string" && (BEAM_TARGET_IDS as string[]).indexOf(value) >= 0
}

export function isBeamStyle(value: unknown): value is BeamStyle {
  return typeof value === "string" && (BEAM_STYLE_IDS as string[]).indexOf(value) >= 0
}

function clampScale(percent: number): number {
  const ratio = Number(percent) / 100
  if (!Number.isFinite(ratio)) return 1
  return Math.min(2, Math.max(0.25, ratio))
}

export type BeamState = "off" | "working" | "waiting"

// Waiting for permission or an answer gets a slow amber cue even when the session is no longer
// marked busy (sessions on another server report waiting-permission with busy false).
export function beamState(session: { busy?: boolean; status?: string } | null | undefined): BeamState {
  if (!session) return "off"
  if (session.status === "waiting-permission" || session.status === "waiting-question") return "waiting"
  return session.busy ? "working" : "off"
}

// 37 floats for the shader's u_rune.params: 8 RGBA colors, count, speed, thickness, top inset (set by init), style.
export function beamUniforms(palette: string, speedPercent: number, thicknessPercent: number, waiting = false, style = "flow"): number[] {
  const colors = waiting ? BEAM_WAITING_PALETTE : BEAM_PALETTES[isBeamPalette(palette) ? palette : BEAM_DEFAULT_PALETTE]
  const out: number[] = []
  for (let i = 0; i < 37; i++) out.push(0)
  for (let i = 0; i < colors.length; i++) {
    for (let c = 0; c < 4; c++) out[i * 4 + c] = colors[i][c]
  }
  out[32] = colors.length
  const speed = clampScale(speedPercent)
  out[33] = waiting ? Math.min(2, Math.max(0.25, speed * BEAM_WAITING_SPEED_SCALE)) : speed
  out[34] = clampScale(thicknessPercent)
  out[36] = style === "breathe" ? 1 : 0
  return out
}
