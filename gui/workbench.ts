import ui from "@opencode/ui"
import {
  contextUsed,
  fmtCost,
  fmtPct,
  fmtTokens,
  toUsage,
  totalTokens,
} from "./stats.ts"
import type { Range, RawSession } from "./stats.ts"
import type { BeamTarget } from "./beam.ts"
import {
  BEAM_DEFAULT_PALETTE,
  BEAM_DEFAULT_SPEED,
  BEAM_DEFAULT_STYLE,
  BEAM_DEFAULT_TARGET,
  BEAM_DEFAULT_THICKNESS,
  beamState,
  beamUniforms,
  isBeamTarget,
} from "./beam.ts"

export type Failure = { sessionId: string; serverId: string; time: number; model: string }
export type ActivitySession = Pick<Session, "id" | "serverId" | "title" | "status">
export type QuotaWindow = { percent: number; resetsAt: number; limited: boolean }
export type Quota = { data: { go?: { rolling: QuotaWindow; weekly: QuotaWindow; monthly: QuotaWindow } } | null }
export type ProjectInfo = { id: string; name?: string; canonical?: string }
export type ChipColor = "text-weak" | "text-strong" | "status-success" | "status-warning" | "status-danger" | "status-info" | "accent"

export const RANGES: Range[] = ["today", "7d", "30d", "all"]
export const DAY_MS = 86400000
export const BG_OPACITY_MIN = 5
export const BG_OPACITY_MAX = 80
export const BG_DEFAULT_OPACITY = 15
export const BG_IMAGE_MAX = 4000000
const BEAM_PREVIEW_SECONDS = 120
const BG_MAX_SIZE = 2560
const BG_MAX_SIZE_LIGHT = 1280

/** Largest decoded edge for a background image; light mode trades sharpness for memory. */
export function bgImageMaxSize(light: boolean): number {
  return light ? BG_MAX_SIZE_LIGHT : BG_MAX_SIZE
}

export const activityKey = (s: Pick<Session, "serverId" | "id">) => JSON.stringify([s.serverId, s.id])

export function bgImageExtFor(path: string): string {
  const ext = path.toLowerCase().split(".").pop() || ""
  if (ext === "jpg" || ext === "jpeg") return "jpg"
  if (ext === "webp" || ext === "gif" || ext === "bmp" || ext === "svg") return ext
  return "png"
}

export function imageMime(path: string): string {
  const ext = bgImageExtFor(path)
  if (ext === "jpg") return "image/jpeg"
  if (ext === "webp") return "image/webp"
  if (ext === "gif") return "image/gif"
  if (ext === "bmp") return "image/bmp"
  if (ext === "svg") return "image/svg+xml"
  return "image/png"
}

// Basic ECMAScript only in the desktop runtime, so no btoa. Yields between chunks so the plugin VM stays under its draw watchdog.
export async function bytesToBase64(bytes: Uint8Array): Promise<string> {
  const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  const CHUNK = 60000
  const parts: string[] = []
  let i = 0
  while (i < bytes.length) {
    const end = Math.min(bytes.length, i + CHUNK)
    let out = ""
    for (; i + 2 < end; i += 3) {
      const a = bytes[i]
      const b = bytes[i + 1]
      const c = bytes[i + 2]
      out += table[a >> 2] + table[((a & 3) << 4) | (b >> 4)]
        + table[((b & 15) << 2) | (c >> 6)] + table[c & 63]
    }
    if (end === bytes.length && i < bytes.length) {
      const a = bytes[i]
      const b = i + 1 < bytes.length ? bytes[i + 1] : 0
      out += table[a >> 2] + table[((a & 3) << 4) | (b >> 4)]
        + (i + 1 < bytes.length ? table[(b & 15) << 2] : "=") + "="
      i = bytes.length
    }
    parts.push(out)
    if (i < bytes.length) await task.wait()
  }
  return parts.join("")
}

// File-picked backgrounds live in the plugin data folder; the store only keeps this short reference.
export function bgImageRefFor(path: string): string {
  return "@plugin/bg-image." + bgImageExtFor(path)
}

export function isBgImageRef(src: string): boolean {
  return /^@plugin\/bg-image\.(?:png|jpg|webp|gif|bmp|svg)$/i.test(src)
}

export function bgImageDataFile(ref: string): string {
  return "bg-image." + bgImageExtFor(ref)
}

/** Shared window state, host services and small UI helpers passed to every feature module. */
export function createWorkbench(ctx: WindowContext) {
  const { Server, Servers, Sessions, Models, Layout, Store, I18n, System, Tabs, Shaders, App, Popover, Timeline, Dialog, Toast, Images, Workspace } = ctx.services
  const changed = ctx.CreateSignal()
  const dataChanged = ctx.CreateSignal()
  const settingsChanged = ctx.CreateSignal()
  const bgImageChanged = ctx.CreateSignal()
  const pillOn = Store.Value<boolean>("pill", true)
  const footerOn = Store.Value<boolean>("footer", true)
  const speedOn = Store.Value<boolean>("speed", true)
  const beamOn = Store.Value<boolean>("beam", true)
  const beamPalette = Store.Value<string>("beamPalette", BEAM_DEFAULT_PALETTE)
  const beamSpeed = Store.Value<number>("beamSpeed", BEAM_DEFAULT_SPEED)
  const beamThickness = Store.Value<number>("beamThickness", BEAM_DEFAULT_THICKNESS)
  const beamTarget = Store.Value<string>("beamTarget", BEAM_DEFAULT_TARGET)
  const beamStyle = Store.Value<string>("beamStyle", BEAM_DEFAULT_STYLE)
  const summaryCards = Store.Value<boolean>("summaryCards", true)
  const lightMode = Store.Value<boolean>("lightMode", false)
  const notifyDone = Store.Value<boolean>("notifyDone", true)
  const budgetDaily = Store.Value<number>("budgetDaily", 0)
  const budgetMonthly = Store.Value<number>("budgetMonthly", 0)
  const bgImage = Store.Value<string>("bgImage", "")
  const bgOpacity = Store.Value<number>("bgOpacity", BG_DEFAULT_OPACITY)
  const density = Store.Value<"comfortable" | "compact">("density", "comfortable")
  const dense = () => density.Get() === "compact"
  const failures = Store.Value<Failure[]>("failures", [])
  const liveFailureMessages = new Map<string, string>()
  const failureKey = (failure: Failure) => JSON.stringify([failure.serverId, failure.sessionId, failure.time])

  function T(key: string, args?: Record<string, any>): string {
    return I18n.T(key, args)
  }

  function reducedMotion(): boolean {
    return !!(App && App.ReducedMotion && App.ReducedMotion())
  }

  const beam = { preview: false }
  let windowVisible = true
  let beamShader: string | null = null
  let beamShaderTried = false
  let beamBroken = false
  let beamContribution: Contribution | null = null
  let beamSignature = ""
  let beamPreviewTimer: TaskHandle | null = null
  let beamPreviewGeneration = 0

  function syncBeam(): void {
    let uniforms: number[] | null = null
    const state = beamState(Sessions.Routed())
    if (!beamBroken && Shaders && beamOn.Get() && !lightMode.Get() && windowVisible && !reducedMotion() && (beam.preview || state !== "off")) {
      if (!beamShaderTried) {
        beamShaderTried = true
        try {
          beamShader = Shaders.Load("beam.wgsl")
        } catch {
          beamBroken = true
        }
      }
      if (beamShader) uniforms = beamUniforms(beamPalette.Get(), beamSpeed.Get(), beamThickness.Get(), state === "waiting", beamStyle.Get())
    }
    const rawTarget = beamTarget.Get()
    const target: BeamTarget = isBeamTarget(rawTarget) ? rawTarget : BEAM_DEFAULT_TARGET
    // Place the timeline beam just past the session header's clipping edge.
    if (uniforms && target === "timeline") uniforms[35] = 48
    const signature = uniforms && beamShader ? target + "|" + beamShader + "|" + uniforms.join(",") : ""
    if (signature === beamSignature) return
    if (beamContribution) {
      beamContribution.Withdraw()
      beamContribution = null
    }
    beamSignature = signature
    if (!uniforms || !beamShader) return
    try {
      beamContribution = Shaders.SetWindowShader(target, {
        shader: beamShader,
        uniforms,
        clock: true,
        pending: "unshaded",
      })
    } catch {
      beamBroken = true
      beamSignature = ""
    }
  }

  if (App && App.VisibilityChanged) {
    App.VisibilityChanged.Connect((visible: boolean) => {
      windowVisible = visible !== false
      syncBeam()
    })
  }

  function setBeamPreview(on: boolean): void {
    beam.preview = on
    const generation = ++beamPreviewGeneration
    if (beamPreviewTimer) {
      beamPreviewTimer.cancel()
      beamPreviewTimer = null
    }
    if (on) {
      // shortcut: preview self-clears after 2 minutes so a forgotten preview cannot animate forever.
      beamPreviewTimer = task.delay(BEAM_PREVIEW_SECONDS, () => {
        if (generation !== beamPreviewGeneration) return
        beamPreviewTimer = null
        beam.preview = false
        syncBeam()
        settingsChanged.Fire()
        changed.Fire()
      })
    }
    syncBeam()
    settingsChanged.Fire()
    changed.Fire()
  }

  function modelName(providerId?: string, modelId?: string): string {
    if (!modelId) return "—"
    if (!providerId) return modelId
    const info = Models.Get(providerId, modelId)
    return (info && info.modelName) || modelId
  }

  function sessionServer(sessionId: string): string | null {
    const routed = Sessions.Routed()
    return (routed?.id === sessionId ? routed.serverId : undefined) ?? Sessions.Get(sessionId)?.serverId ?? Servers.Current()
  }

  function contextStats(session: Session) {
    const u = session.usage ? toUsage(session.usage) : null
    const providerId = session.usageProviderId || session.providerId
    const modelId = session.usageModelId || session.modelId
    const info = providerId && modelId ? Models.Get(providerId, modelId) : undefined
    const limit = info && info.contextLimit ? info.contextLimit : 0
    const used = u ? contextUsed(u) : 0
    const ratio = u && limit > 0 ? used / limit : 0
    return { session, u, info, modelId, limit, used, ratio }
  }

  function contextInfo(sessionId: string | undefined) {
    const session = sessionId ? Sessions.Get(sessionId) : null
    if (!session) return null
    const stats = contextStats(session)
    if (!stats.u && !(session.cost > 0)) return null
    return stats
  }

  function statRow(label: string, value: string): UiNode {
    return ui.row({ w: "full", justify: "between", align: "center", gap: dense() ? 4 : 8 }, [
      ui.text(label, { size: 12, color: "text-weak" }),
      ui.text(value, { size: 12, color: "text-base", tabular: true, truncate: true }),
    ])
  }

  function tile(label: string, value: string, color: ChipColor = "text-strong"): UiNode {
    return ui.col(
      { grow: 1, minW: 92, gap: dense() ? 1 : 2, pad: dense() ? 6 : 10, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10 },
      [
        ui.text(label, { size: 11, color: "text-weak", truncate: true }),
        ui.text(value, { size: 16, weight: "semibold", color, tabular: true }),
      ],
    )
  }

  function cacheTone(ratio: number): ChipColor {
    return ratio >= 0.5 ? "status-success" : ratio >= 0.2 ? "status-warning" : "text-strong"
  }

  function statChip(key: string, label: string, color: ChipColor = "text-weak", help?: string): UiNode {
    return ui.row(
      { key, gap: 3, align: "center", px: 6, py: 1, radius: 6, fill: "surface-1", border: "border-weak", borderWidth: 1, help },
      [ui.text(label, { size: 11, color, tabular: true, truncate: true })],
    )
  }

  function card(title: string, children: (UiNode | null | undefined | false)[]): UiNode {
    return ui.col({ w: "full", gap: dense() ? 5 : 8, pad: dense() ? 8 : 12, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10 }, [
      ui.text(title, { size: 12, weight: "semibold", color: "text-strong" }),
      ...children,
    ])
  }

  function toneFor(ratio: number): "success" | "warning" | "danger" {
    return ratio >= 0.9 ? "danger" : ratio >= 0.5 ? "warning" : "success"
  }

  function recentRow(view: View, s: RawSession): UiNode {
    const server = Servers.Current() ?? undefined
    const u = toUsage(s.tokens)
    const providerId = s.model && s.model.providerID
    const modelId = s.model && s.model.id
    return ui.row(
      {
        key: s.id,
        w: "full",
        gap: 8,
        align: "center",
        pad: dense() ? 5 : 8,
        radius: 8,
        fill: "surface-2",
        hover: "surface-hover",
        cursor: "pointer",
        onPress: view.Handler(() => {
          Tabs.Open({ sessionId: s.id, server, focus: true })
        }),
      },
      [
        ui.col({ grow: 1, shrink: true, gap: 2 }, [
          ui.text(s.title || s.id, { size: 12, color: "text-base", truncate: true }),
          ui.text(modelName(providerId, modelId) + " · " + fmtTokens(totalTokens(u)), { size: 11, color: "text-weaker", truncate: true }),
        ]),
        ui.text(fmtCost(s.cost || 0), { size: 12, color: "text-weak", tabular: true }),
      ],
    )
  }

  function popoverCard(children: (UiNode | string | number | null | undefined | false)[]): UiNode {
    // The host adds no card styling around plugin popovers, so each root draws its own like built-in popovers.
    return ui.col({ w: 300, maxH: 520, scrollY: true, gap: 8, pad: 12, radius: 12, fill: "bg-base", shadow: "floating" }, children)
  }

  function usageQuota(directory?: string, server?: string, version = Math.floor(System.Now() / 60_000)) {
    const path = "/api/experimental/usage/limits" + (directory ? "?location%5Bdirectory%5D=" + encodeURIComponent(directory) : "")
    return Server.Resource<Quota>(path, version, { server })
  }

  let bgImageCache: { src: string; image: ImageId | null } | null = null
  let bgImageLoading = ""
  function clearBgImageCache(): void {
    bgImageCache = null
    bgImageLoading = ""
  }
  function invalidateBgImage(): void {
    clearBgImageCache()
    bgImageChanged.Fire()
  }
  bgImage.Changed.Connect(clearBgImageCache)
  function resolveBgImage(src: string): ImageId | null {
    if (!isBgImageRef(src)) return null
    if (bgImageCache && bgImageCache.src === src) return bgImageCache.image
    if (bgImageLoading !== src && App && typeof App.ReadDataBytesAsync === "function") {
      bgImageLoading = src
      const dataFile = bgImageDataFile(src)
      App.ReadDataBytesAsync(dataFile).then(async (bytes) => {
        let image: ImageId | null = null
        try {
          if (bytes && bytes.length > 0 && Images && bgImage.Get().trim() === src) {
            const encoded = await bytesToBase64(bytes)
            if (bgImage.Get().trim() !== src) return
            image = Images.Load("data:" + imageMime(dataFile) + ";base64," + encoded, { maxSize: bgImageMaxSize(lightMode.Get()) })
          }
        } catch {
          image = null
        }
        if (bgImage.Get().trim() !== src) return
        if (bgImageLoading === src) bgImageLoading = ""
        bgImageCache = { src, image }
        bgImageChanged.Fire()
      }).catch(() => {
        if (bgImageLoading === src) bgImageLoading = ""
      })
    }
    return null
  }

  const quotaWindows = ["rolling", "weekly", "monthly"] as const
  function quotaText(window: QuotaWindow): string {
    return T(window.limited ? "quota.limited" : "quota.used", {
      percent: fmtPct(window.percent / 100),
      reset: window.resetsAt > 0 ? I18n.Date(window.resetsAt, "dateTime") : "—",
    })
  }

  function quotaCard(resource?: Resource<Quota>): UiNode | null {
    const go = resource?.json?.data?.go
    if (!go) return card(T("quota.title"), [
      ui.text(T(resource?.status === "loading" ? "quota.loading" : "quota.unavailable"), { size: 12, color: "text-weak", wrap: true }),
    ])
    return card(T("quota.title"), quotaWindows.filter((key) => go[key]).map((key) => statRow(T("quota." + key), quotaText(go[key]))))
  }

  return {
    ctx, Server, Servers, Sessions, Models, Layout, Store, I18n, System, Tabs, Shaders, App, Popover, Timeline, Dialog, Toast, Images, Workspace,
    changed, dataChanged, settingsChanged, RANGES, activityKey,
    pillOn, footerOn, speedOn, beamOn, beamPalette, beamSpeed, beamThickness, beamTarget, beamStyle,
    summaryCards, lightMode, notifyDone, budgetDaily, budgetMonthly,
    bgImage, bgOpacity, density, dense,
    failures, liveFailureMessages, failureKey,
    activeTab: "session" as "session" | "overview" | "activity",
    range: "30d" as Range,
    T, reducedMotion, modelName, sessionServer, contextStats, contextInfo,
    beam, syncBeam, setBeamPreview,
    statRow, tile, cacheTone, statChip, card, toneFor, recentRow, popoverCard,
    usageQuota, quotaWindows, quotaText, quotaCard, resolveBgImage, invalidateBgImage, bgImageLoadVersion: () => bgImageChanged.Version(),
  }
}

export type Workbench = ReturnType<typeof createWorkbench>
