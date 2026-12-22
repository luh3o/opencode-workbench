import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import {
  addUsage,
  cacheHitRate,
  contextUsed,
  conversationMarkdown,
  fmtCost,
  fmtDuration,
  fmtLatency,
  latestTaskProgress,
  fmtPct,
  fmtSpeed,
  fmtTokens,
  speedTone,
  summarize,
  summarizeSpeed,
  toUsage,
  totalTokens,
  visibleMessageText,
} from "./stats.ts"
import type { Range, RawSession, SpeedMessage, SpeedSummary, Summary, Usage } from "./stats.ts"
import type { BeamTarget } from "./beam.ts"
import {
  BEAM_DEFAULT_PALETTE,
  BEAM_DEFAULT_SPEED,
  BEAM_DEFAULT_TARGET,
  BEAM_DEFAULT_THICKNESS,
  BEAM_PALETTE_IDS,
  BEAM_SCALE_PERCENT_MAX,
  BEAM_SCALE_PERCENT_MIN,
  BEAM_TARGET_IDS,
  beamState,
  beamUniforms,
  isBeamPalette,
  isBeamTarget,
} from "./beam.ts"

type OverviewState = { status: "idle" | "loading" | "ready" | "error"; sessions: RawSession[]; error: string; loadedAt: number }
type Failure = { sessionId: string; serverId: string; time: number; model: string }
type ActivitySession = Pick<Session, "id" | "serverId" | "title" | "status">
const activityKey = (s: Pick<Session, "serverId" | "id">) => JSON.stringify([s.serverId, s.id])
type QuotaWindow = { percent: number; resetsAt: number; limited: boolean }
type Quota = { data: { go?: { rolling: QuotaWindow; weekly: QuotaWindow; monthly: QuotaWindow } } | null }
type ProjectInfo = { id: string; name?: string; canonical?: string }

const RANGES: Range[] = ["7d", "30d", "all"]

export default plugin.defineWindow((ctx) => {
  const { Server, Servers, Sessions, Models, Layout, Store, I18n, System, Tabs, Shaders, App, Popover, Timeline, Dialog, Toast } = ctx.services
  const changed = ctx.CreateSignal()
  const dataChanged = ctx.CreateSignal()
  const pillOn = Store.Value<boolean>("pill", true)
  const footerOn = Store.Value<boolean>("footer", true)
  const speedOn = Store.Value<boolean>("speed", true)
  const beamOn = Store.Value<boolean>("beam", true)
  const beamPalette = Store.Value<string>("beamPalette", BEAM_DEFAULT_PALETTE)
  const beamSpeed = Store.Value<number>("beamSpeed", BEAM_DEFAULT_SPEED)
  const beamThickness = Store.Value<number>("beamThickness", BEAM_DEFAULT_THICKNESS)
  const beamTarget = Store.Value<string>("beamTarget", BEAM_DEFAULT_TARGET)
  const density = Store.Value<"comfortable" | "compact">("density", "comfortable")
  const dense = () => density.Get() === "compact"
  let beamPreview = false
  let beamShader: string | null = null
  let beamShaderTried = false
  let beamBroken = false
  let beamContribution: Contribution | null = null
  let beamSignature = ""
  let beamPreviewTimer: TaskHandle | null = null
  let beamPreviewGeneration = 0
  const BEAM_PREVIEW_SECONDS = 120

  let activeTab: "session" | "overview" | "activity" = "session"
  const failures = Store.Value<Failure[]>("failures", [])
  const liveFailureMessages = new Map<string, string>()
  const failureKey = (failure: Failure) => JSON.stringify([failure.serverId, failure.sessionId, failure.time])
  let range: Range = "30d"
  const emptyOverview: OverviewState = { status: "idle", sessions: [], error: "", loadedAt: 0 }
  const overviews = new Map<string | null, OverviewState>()
  const pendingOverview = new Set<string | null>()
  type OverviewChange = "changed" | "created" | "deleted"
  const changedOverviewSessions = new Map<string | null, Map<string, OverviewChange>>()
  const overviewReads = new Map<string | null, {
    seen: Set<string>; changedDuringPage: Set<string>; deleted: Set<string>; stale: boolean
  }>()
  const scheduledOverviewRefresh = new Set<string | null>()
  let overviewServer = Servers.Current()
  const currentOverview = () => overviews.get(Servers.Current()) ?? emptyOverview
  let pendingActivity: TaskHandle | null = null
  let lastAutoLoad = 0

  type SpeedState = { status: "idle" | "loading" | "ready" | "error"; sessionId: string; serverId: string | null; summary: SpeedSummary | null; loadedAt: number }
  let speedState: SpeedState = { status: "idle", sessionId: "", serverId: null, summary: null, loadedAt: 0 }
  let speedAttempt = 0
  let lastSpeedRequest = 0
  let speedMoreOpen = false

  function T(key: string, args?: Record<string, any>): string {
    return I18n.T(key, args)
  }

  function reducedMotion(): boolean {
    return !!(App && App.ReducedMotion && App.ReducedMotion())
  }

  function syncBeam(): void {
    let uniforms: number[] | null = null
    const state = beamState(Sessions.Routed())
    if (!beamBroken && Shaders && beamOn.Get() && !reducedMotion() && (beamPreview || state !== "off")) {
      if (!beamShaderTried) {
        beamShaderTried = true
        try {
          beamShader = Shaders.Load("beam.wgsl")
        } catch {
          beamBroken = true
        }
      }
      if (beamShader) uniforms = beamUniforms(beamPalette.Get(), beamSpeed.Get(), beamThickness.Get(), state === "waiting")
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

  function setBeamPreview(on: boolean): void {
    beamPreview = on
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
        beamPreview = false
        syncBeam()
        changed.Fire()
      })
    }
    syncBeam()
    changed.Fire()
  }

  function modelName(providerId?: string, modelId?: string): string {
    if (!modelId) return "—"
    if (!providerId) return modelId
    const info = Models.Get(providerId, modelId)
    return (info && info.modelName) || modelId
  }

  async function loadOverview(incremental = false): Promise<void> {
    const server = Servers.Current()
    const previous = currentOverview()
    if (previous.status === "loading") {
      pendingOverview.add(server)
      return
    }
    lastAutoLoad = System.Now()
    if (!Server.IsLive()) {
      overviews.set(server, { ...previous, status: "error", error: "offline" })
      dataChanged.Fire()
      return
    }
    pendingOverview.delete(server)
    const pendingChanges = changedOverviewSessions.get(server)
    const changedSessions = incremental && previous.status === "ready" ? pendingChanges : undefined
    changedOverviewSessions.delete(server)
    const deletedSessions = new Set<string>()
    const read = { seen: new Set<string>(), changedDuringPage: new Set<string>(), deleted: deletedSessions, stale: false }
    overviewReads.set(server, read)
    overviews.set(server, { ...previous, status: "loading", error: "" })
    dataChanged.Fire()
    let next = previous
    let retryChanges: Map<string, OverviewChange> | undefined
    let requestingPage = false
    let retryableFailure = false
    try {
      const previousIds = new Set(previous.sessions.map((session) => session.id))
      const expectsSession = ([id, change]: [string, OverviewChange]) =>
        !deletedSessions.has(id) && (change === "created" || (change === "changed" && previousIds.has(id)))
      for (let attempt = 0; attempt < 2; attempt++) {
        retryChanges = attempt === 1 ? changedOverviewSessions.get(server) : undefined
        if (retryChanges) changedOverviewSessions.delete(server)
        const sessions: RawSession[] = []
        const seenSessions = read.seen
        seenSessions.clear()
        read.stale = false
        const updatedSessions = new Map<string, RawSession>()
        let cursor: string | undefined
        const seenCursors = new Set<string>()
        let overlap = false
        do {
          read.changedDuringPage.clear()
          const path = "/api/session?limit=100&order=desc" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")
          requestingPage = true
          const res = await Server.RequestAsync<{ data?: RawSession[]; cursor?: { next?: string } }>("GET", path, undefined, { server: server ?? undefined })
          requestingPage = false
          retryableFailure = !res.ok && res.status >= 500
          if (server !== Servers.Current()) return
          if (!res.ok) {
            next = { ...previous, status: "error", error: res.error || "HTTP " + res.status }
            return
          }
          if (read.stale) break
          const body = res.json || {}
          const rows = body.data || []
          if (rows.some((row) => read.changedDuringPage.has(row.id) && !deletedSessions.has(row.id))) {
            read.stale = true
            break
          }
          for (const row of rows) {
            if (seenSessions.has(row.id)) overlap = true
            seenSessions.add(row.id)
            const change = changedSessions?.get(row.id)
            if (attempt === 0 && !row.parentID && change && change !== "deleted") updatedSessions.set(row.id, row)
          }
          if (overlap) break
          sessions.push(...rows)
          const queuedChanges = changedOverviewSessions.get(server)
          if (changedSessions && updatedSessions.size === changedSessions.size && ![...(queuedChanges ?? [])].some(expectsSession)) {
            const merged = previous.sessions.filter((row) => !updatedSessions.has(row.id))
            merged.push(...updatedSessions.values())
            next = { status: "ready", sessions: merged, error: "", loadedAt: System.Now() }
            return
          }
          cursor = body.cursor?.next
          if (cursor) {
            if (seenCursors.has(cursor)) throw new Error("Repeated session cursor")
            seenCursors.add(cursor)
          }
        } while (cursor)
        const requiredChanges = changedSessions ?? [...(pendingChanges ?? [])].filter(([, change]) => change === "created")
        const missingSession = [requiredChanges, retryChanges, changedOverviewSessions.get(server)].some((changes) =>
          changes && [...changes].some((entry) => expectsSession(entry) && !seenSessions.has(entry[0])))
        if (read.stale || overlap || missingSession) continue
        next = { status: "ready", sessions, error: "", loadedAt: System.Now() }
        return
      }
      throw new Error("Session pagination changed during refresh")
    } catch (err) {
      retryableFailure = requestingPage
      if (server === Servers.Current()) next = { ...previous, status: "error", error: String(err) }
    } finally {
      overviewReads.delete(server)
      if (deletedSessions.size) {
        next = { ...next, sessions: next.sessions.filter((session) => !deletedSessions.has(session.id)) }
      }
      overviews.set(server, next)
      if (retryableFailure) {
        const unprocessed = new Map([
          ...(pendingChanges ?? []),
          ...(retryChanges ?? []),
          ...(changedOverviewSessions.get(server) ?? []),
        ])
        if (unprocessed.size) {
          changedOverviewSessions.set(server, unprocessed)
          if (server === Servers.Current()) lastAutoLoad = System.Now()
        }
      }
      if (server === Servers.Current()) {
        if (pendingOverview.has(server) && Server.IsLive()) void loadOverview()
        else {
          dataChanged.Fire()
          refreshOverviewFromActivity(server)
        }
      }
    }
  }

  function syncOverviewServer(): void {
    const server = Servers.Current()
    if (server === overviewServer) return
    overviewServer = server
    dataChanged.Fire()
    void loadOverview()
  }

  function sessionServer(sessionId: string): string | null {
    const routed = Sessions.Routed()
    return (routed?.id === sessionId ? routed.serverId : undefined) ?? Sessions.Get(sessionId)?.serverId ?? Servers.Current()
  }

  function speedMatches(sessionId: string): boolean {
    return speedState.sessionId === sessionId && speedState.serverId === sessionServer(sessionId)
  }

  function speedSummaryFor(sessionId: string): SpeedSummary | null {
    return speedMatches(sessionId) && speedState.summary ? speedState.summary : null
  }

  function speedErrorFor(sessionId: string): string | undefined {
    if (!speedMatches(sessionId) || speedState.status !== "error") return
    const last = speedState.summary?.steps ? speedState.loadedAt : 0
    return last
      ? T("speed.stale", { time: new Date(last).toLocaleString(I18n.Locale().id) })
      : T("speed.loadError")
  }

  async function loadSpeed(sessionId: string, force: boolean): Promise<void> {
    if (!sessionId || !Server.IsLive() || !speedOn.Get()) return
    const now = System.Now()
    if (!force && speedMatches(sessionId)) {
      if (speedState.status === "loading") return
      if (now - lastSpeedRequest < 4000) return
    }
    lastSpeedRequest = now
    const mine = ++speedAttempt
    const serverId = sessionServer(sessionId)
    const previous = speedSummaryFor(sessionId)
    speedState = { status: "loading", sessionId, serverId, summary: previous, loadedAt: previous ? speedState.loadedAt : 0 }
    try {
      const path = "/api/session/" + encodeURIComponent(sessionId) + "/message?type=assistant&limit=20&order=desc"
      const res = await Server.RequestAsync<{ data?: SpeedMessage[] }>("GET", path, undefined, { server: serverId ?? undefined })
      if (mine !== speedAttempt || serverId !== sessionServer(sessionId)) return
      if (!res.ok) {
        speedState = { status: "error", sessionId, serverId, summary: previous, loadedAt: previous ? speedState.loadedAt : 0 }
      } else {
        const body = res.json || {}
        const rows = Array.isArray(body.data) ? body.data : []
        speedState = { status: "ready", sessionId, serverId, summary: summarizeSpeed(rows), loadedAt: System.Now() }
      }
    } catch (err) {
      if (mine !== speedAttempt || serverId !== sessionServer(sessionId)) return
      speedState = { status: "error", sessionId, serverId, summary: previous, loadedAt: previous ? speedState.loadedAt : 0 }
    }
    dataChanged.Fire()
  }

  function routedSessionId(): string | undefined {
    const routed = Sessions.Routed()
    return routed ? routed.id : undefined
  }

  function syncSpeed(force: boolean): void {
    const id = routedSessionId()
    if (id) loadSpeed(id, force)
  }

  function refreshOverviewFromActivity(server: string | null): void {
    if (server !== Servers.Current() || !changedOverviewSessions.has(server) || !Server.IsLive()) return
    if (currentOverview().status === "loading" || scheduledOverviewRefresh.has(server)) return
    const remaining = 10000 - (System.Now() - lastAutoLoad)
    if (remaining <= 0) void loadOverview(true)
    else {
      scheduledOverviewRefresh.add(server)
      task.delay(remaining / 1000, () => {
        scheduledOverviewRefresh.delete(server)
        refreshOverviewFromActivity(server)
      })
    }
  }

  function onActivity(sessionId: string, change: OverviewChange = "changed"): void {
    const server = Servers.Current()
    const read = overviewReads.get(server)
    if (change !== "deleted" && read) {
      read.changedDuringPage.add(sessionId)
      if (read.seen.has(sessionId)) read.stale = true
    }
    const ids = changedOverviewSessions.get(server) ?? new Map<string, OverviewChange>()
    if (change !== "changed" || !ids.has(sessionId)) ids.set(sessionId, change)
    changedOverviewSessions.set(server, ids)
    if (pendingActivity) return
    pendingActivity = task.delay(0.8, () => {
      pendingActivity = null
      changed.Fire()
      refreshOverviewFromActivity(Servers.Current())
      syncSpeed(false)
    })
  }

  const activityEvents = [
    "session.usage.updated",
    "session.step.ended",
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
    "session.created",
    "session.renamed",
    "session.deleted",
    "session.model.selected",
  ]
  const unreadCompletions = new Map<string, ActivitySession>()
  const syncUnreadBadge = () => {
    if (App && typeof App.SetBadge === "function") App.SetBadge(unreadCompletions.size)
  }
  syncUnreadBadge()
  for (const type of activityEvents) Server.OnEvent(type, { allServers: true }).Connect((ev) => {
    const id = ev.data?.sessionID
    if (id && type === "session.execution.succeeded") {
      const completed = { id, serverId: ev.serverId, title: Sessions.Get(id, ev.serverId)?.title || id }
      const key = activityKey(completed)
      const routed = Sessions.Routed()
      if (!routed || activityKey(routed) !== key) {
        unreadCompletions.delete(key)
        unreadCompletions.set(key, completed)
        syncUnreadBadge()
        changed.Fire()
      }
    }
    if (type === "session.deleted" && id) {
      overviewReads.get(ev.serverId)?.deleted.add(id)
      if (unreadCompletions.delete(activityKey({ id, serverId: ev.serverId }))) {
        syncUnreadBadge()
        changed.Fire()
      }
    }
    if (ev.serverId === Servers.Current()) {
      const change = type === "session.deleted" ? "deleted" : type === "session.created" && id ? "created" : "changed"
      onActivity(id ?? "", change)
    }
  })
  for (const type of ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]) {
    Server.OnEvent(type, { allServers: true }).Connect((ev: any) => {
      const id = ev && ev.data && ev.data.sessionID
      if (id && id === routedSessionId() && ev.serverId === sessionServer(id)) syncSpeed(true)
    })
  }
  Server.OnEvent<{ sessionID: string; error?: { message?: string } }>("session.execution.failed", { allServers: true }).Connect((ev) => {
    if (!ev.data?.sessionID) return
    const session = Sessions.Get(ev.data.sessionID, ev.serverId)
    const failure = {
      sessionId: ev.data.sessionID,
      serverId: ev.serverId,
      time: System.Now(),
      model: session?.modelId ? modelName(session.providerId, session.modelId) : "",
    }
    const previous = failures.Get()
    const latest = previous[0]
    const record = latest?.sessionId === failure.sessionId && latest.serverId === failure.serverId
      && latest.model === failure.model && Math.abs(failure.time - latest.time) < 500 && !liveFailureMessages.has(failureKey(latest))
      ? latest : failure
    const entries = record === latest ? previous : [record, ...previous].slice(0, 20)
    liveFailureMessages.set(failureKey(record), ev.data.error?.message?.trim().slice(0, 300) || "")
    const retained = new Set(entries.map(failureKey))
    for (const key of liveFailureMessages.keys()) if (!retained.has(key)) liveFailureMessages.delete(key)
    failures.Set(entries)
    if (activeTab === "activity") changed.Fire()
  })
  Sessions.Changed.Connect((session) => {
    if (session?.busy && unreadCompletions.delete(activityKey(session))) {
      syncUnreadBadge()
      changed.Fire()
    }
    if (session?.serverId === Servers.Current()) onActivity(session.id)
  })
  Servers.Changed.Connect(syncOverviewServer)
  Sessions.RoutedChanged.Connect(() => {
    const routed = Sessions.Routed()
    if (routed && unreadCompletions.delete(activityKey(routed))) syncUnreadBadge()
    syncOverviewServer()
    syncBeam()
    changed.Fire()
    syncSpeed(true)
  })
  Sessions.Changed.Connect(() => {
    syncBeam()
    if (activeTab === "activity") changed.Fire()
  })
  beamOn.Changed.Connect(() => {
    if (!beamOn.Get() && beamPreview) {
      setBeamPreview(false)
      return
    }
    syncBeam()
    changed.Fire()
  })
  for (const store of [beamPalette, beamSpeed, beamThickness, beamTarget]) {
    store.Changed.Connect(() => {
      syncBeam()
      changed.Fire()
    })
  }
  if (App && App.ReducedMotionChanged) {
    App.ReducedMotionChanged.Connect(() => {
      syncBeam()
      changed.Fire()
    })
  }
  syncBeam()
  I18n.Changed.Connect(() => {
    changed.Fire()
    registerStatic()
  })
  Models.Changed.Connect(() => changed.Fire())
  Server.Connected.Connect(() => {
    if (Server.IsLive()) {
      loadOverview()
      syncSpeed(true)
    }
  })
  loadOverview()
  syncSpeed(true)

  function buildSummary(recentLimit = 10): Summary {
    const now = System.Now()
    return summarize(currentOverview().sessions, {
      range,
      now,
      utcOffset: (at) => System.UtcOffset(at),
      resolveModel: (providerId: string, modelId: string) => modelName(providerId, modelId),
      recentLimit,
    })
  }

  function statRow(label: string, value: string): UiNode {
    return ui.row({ w: "full", justify: "between", align: "center", gap: dense() ? 4 : 8 }, [
      ui.text(label, { size: 12, color: "text-weak" }),
      ui.text(value, { size: 12, color: "text-base", tabular: true, truncate: true }),
    ])
  }

  function tile(label: string, value: string): UiNode {
    return ui.col(
      { grow: 1, minW: 92, gap: dense() ? 1 : 2, pad: dense() ? 6 : 10, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10 },
      [
        ui.text(label, { size: 11, color: "text-weak", truncate: true }),
        ui.text(value, { size: 16, weight: "semibold", color: "text-strong", tabular: true }),
      ],
    )
  }

  function card(title: string, children: (UiNode | null | undefined | false)[]): UiNode {
    return ui.col({ w: "full", gap: dense() ? 5 : 8, pad: dense() ? 8 : 12, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10 }, [
      ui.text(title, { size: 12, weight: "semibold", color: "text-strong" }),
      ...children,
    ])
  }

  function toneFor(ratio: number): "success" | "accent" | "warning" | "danger" {
    return ratio >= 0.9 ? "danger" : ratio >= 0.75 ? "warning" : ratio >= 0.4 ? "accent" : "success"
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
  let openTurn: string | null = null
  let turnFilter: "recent" | "cost" | "errors" = "recent"
  let outlineOpen = false
  const outlineSearch = ctx.CreateEditor()
  let outlineSearchRoute = Sessions.Routed()
  type SearchHit = { messageId: string; role: "user" | "assistant"; title: string; terminalLabel?: "history.command" | "history.output" }
  let fullSearch: { sessionKey: string; status: "loading" | "ready" | "error"; hits: Map<string, SearchHit> } | null = null
  let exportingConversation = false

  outlineSearch.Changed.Connect(() => {
    fullSearch = null
    changed.Fire()
  })
  Sessions.RoutedChanged.Connect(() => {
    const next = Sessions.Routed()
    const previous = outlineSearchRoute
    outlineSearchRoute = next
    if (next?.id !== previous?.id || next?.serverId !== previous?.serverId) {
      fullSearch = null
      if (outlineSearch.Text()) outlineSearch.SetText("")
    }
  })

  Timeline?.Changed?.Connect(() => {
    if (activeTab === "session") changed.Fire()
  })
  Timeline?.ActiveMessageChanged?.Connect(() => {
    if (activeTab === "session" && outlineOpen) changed.Fire()
  })

  function jumpToMessage(session: Session, messageId: string): void {
    const server = Sessions.Routed()?.serverId ?? Servers.Current()
    if (server !== session.serverId || !Timeline?.ScrollToMessage(session.id, messageId, { highlight: true })) {
      Toast.Error(T("outline.jumpFailed"))
    }
  }

  function searchSnippet(source: string, query: string): string | null {
    const text = source.replace(/\s+/g, " ").trim()
    const match = text.toLowerCase().indexOf(query)
    if (match < 0) return null
    const start = Math.max(0, match - 24)
    const end = Math.min(text.length, match + Math.max(query.length, 84))
    return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "")
  }

  function matchMessage(message: SpeedMessage, query: string): SearchHit | null {
    if (!message.id || (message.type !== "user" && message.type !== "assistant")) return null
    const title = searchSnippet(visibleMessageText(message), query)
    if (title) return { messageId: message.id, role: message.type, title }
    if (message.type === "assistant") {
      for (const part of message.content ?? []) {
        if (part.type !== "tool" || (part.name !== "shell" && part.name !== "bash")) continue
        const input = part.state?.input
        if (input && typeof input === "object" && "command" in input && typeof input.command === "string") {
          const command = searchSnippet(input.command, query)
          if (command) return { messageId: message.id, role: message.type, title: command, terminalLabel: "history.command" }
        }
        for (const block of part.state?.content ?? []) {
          if (block.type !== "text" || typeof block.text !== "string") continue
          const output = searchSnippet(block.text, query)
          if (output) return { messageId: message.id, role: message.type, title: output, terminalLabel: "history.output" }
        }
      }
    }
    return null
  }

  async function searchConversation(session: Session, query: string): Promise<void> {
    const state: NonNullable<typeof fullSearch> = { sessionKey: activityKey(session), status: "loading", hits: new Map() }
    fullSearch = state
    changed.Fire()
    try {
      await visitConversation(session, (messages) => {
        for (const message of messages) {
          const hit = matchMessage(message, query)
          if (hit) state.hits.set(hit.messageId, hit)
        }
      }, () => fullSearch === state)
      state.status = "ready"
    } catch {
      state.status = "error"
    }
    if (fullSearch === state) changed.Fire()
  }

  function sessionOutline(view: View, session: Session): UiNode | null {
    const routed = Sessions.Routed()
    if ((routed?.serverId ?? Servers.Current()) !== session.serverId) return null
    const turns = Timeline?.Turns(session.id) ?? []
    const prompts = turns.filter((turn) => turn.role === "user" && turn.messageId)
    const query = outlineSearch.Text().replace(/\s+/g, " ").trim().toLowerCase()
    const search = fullSearch?.sessionKey === activityKey(session) ? fullSearch : null
    const anchor = outlineOpen && routed?.id === session.id ? Timeline?.ActiveMessage() : null
    let activePrompt: string | undefined
    if (anchor) {
      for (const turn of turns) {
        if (turn.role === "user" && turn.messageId) activePrompt = turn.messageId
        if (turn.messageId === anchor) break
      }
      if (!turns.some((turn) => turn.messageId === anchor)) activePrompt = undefined
    }
    const results: SearchHit[] = !outlineOpen || !query ? [] : search?.status === "ready" ? [...search.hits.values()] : turns.flatMap((turn) => {
      if (!turn.messageId) return []
      const title = searchSnippet(turn.text, query)
      return title ? [{ messageId: turn.messageId, role: turn.role, title }] : []
    })
    const entries = !outlineOpen ? [] : query ? results.map((result) => ({ ...result, marker: T(result.terminalLabel ?? "export." + result.role) }))
      : prompts.map((turn, index) => ({ messageId: turn.messageId, title: turn.text.replace(/\s+/g, " ").trim() || T("outline.untitled"), marker: I18n.Number(index + 1) }))
    return ui.collapsible({
      key: "session-outline",
      title: T("outline.title"),
      badge: I18n.Number(outlineOpen && query ? results.length : prompts.length),
      open: outlineOpen,
      onToggle: view.Handler(({ open }) => {
        if (open === undefined) return
        outlineOpen = open
        changed.Fire()
      }),
    }, outlineOpen ? [
      ui.field({ key: "outline-search", w: "full", size: "small", editor: outlineSearch,
        label: T("outline.search"), placeholder: T("outline.search"), clearable: true,
        focusDown: entries[0]?.messageId,
        onSubmit: view.Handler(() => {
          if (results[0]) jumpToMessage(session, results[0].messageId)
        }),
      }),
      query ? ui.button({ text: T(search?.status === "loading" ? "outline.searching" : "outline.fullSearch"),
        disabled: search?.status === "loading", size: "small", variant: "outline",
        onPress: view.Handler(() => { void searchConversation(session, query) }),
      }) : null,
      search?.status === "error" ? ui.text(T("outline.searchFailed"), { size: 12, color: "status-warning", wrap: true }) : null,
      entries.length || search?.status === "loading" ? null : ui.text(T(!query ? "outline.empty" : search?.status === "ready" ? "outline.noFullResults" : "outline.noResults"),
        { size: 12, color: "text-weak", wrap: true }),
      ...entries.map(({ messageId, title, marker }) => {
        const current = messageId === (query ? anchor : activePrompt)
        return ui.row({
          key: messageId, w: "full", align: "center", gap: 8, pad: 7, radius: 6,
          fill: current ? "surface-2" : undefined, hover: "surface-hover", role: "button", focusable: true,
          label: T(current ? "outline.current" : "outline.jumpTo", { title }), help: title,
          cursor: "pointer", onPress: view.Handler(() => jumpToMessage(session, messageId)),
        }, [
          ui.text(marker, { size: 11, color: "text-weak", tabular: true }),
          ui.text(title, { size: 12, truncate: true, shrink: true, grow: 1, weight: current ? "semibold" : undefined }),
        ])
      }),
    ] : [])
  }

  async function* conversationPages(session: Pick<Session, "id" | "serverId">, current: () => boolean) {
    const path = "/api/session/" + encodeURIComponent(session.id) + "/message?limit=100&"
    const cursors = new Set<string>()
    let page = "order=asc"
    while (page && current()) {
      const response = await Server.RequestAsync<{ data?: SpeedMessage[]; cursor?: { next?: string } }>(
        "GET", path + page, undefined, { server: session.serverId },
      )
      if (!current()) return
      if (!response.ok || !Array.isArray(response.json?.data)) throw new Error("Conversation page unavailable")
      yield response.json.data
      const next = response.json.cursor?.next
      if (!next) return
      if (cursors.has(next)) throw new Error("Repeated conversation cursor")
      cursors.add(next)
      page = "cursor=" + encodeURIComponent(next)
    }
  }

  async function visitConversation(session: Pick<Session, "id" | "serverId">, visit: (messages: SpeedMessage[]) => void, current = () => true): Promise<void> {
    for await (const page of conversationPages(session, current)) visit(page)
  }

  const historyEditor = ctx.CreateEditor()
  type HistoryGroup = { session: RawSession; hits: SearchHit[]; matches: AsyncGenerator<SearchHit>; done: boolean; loading: boolean }
  let historySearch: { server: string; sessions: RawSession[]; offset: number; loading: boolean; failures: number; groups: HistoryGroup[] } | null = null
  let pendingHistoryJump: { id: string; serverId: string; messageId: string } | null = null
  historyEditor.Changed.Connect(() => { historySearch = null; changed.Fire() })
  Servers.Changed.Connect(() => { historySearch = null; pendingHistoryJump = null; changed.Fire() })
  Sessions.RoutedChanged.Connect(() => {
    const target = pendingHistoryJump
    pendingHistoryJump = null
    const routed = Sessions.Routed()
    if (target && routed?.id === target.id && routed.serverId === target.serverId) jumpToMessage(routed, target.messageId)
  })

  function historySearchCard(view: View, recent: RawSession[]): UiNode {
    const server = Servers.Current()
    const query = historyEditor.Text().replace(/\s+/g, " ").trim().toLowerCase()
    const state = historySearch?.server === server ? historySearch : null
    async function loadMatches(search: NonNullable<typeof historySearch>, group: HistoryGroup): Promise<void> {
      if (historySearch !== search || group.loading || group.done) return
      group.loading = true
      changed.Fire()
      try {
        for (let count = 0; count < 5 && historySearch === search; count++) {
          const next = await group.matches.next()
          if (next.done) { group.done = true; break }
          group.hits.push(next.value)
        }
      } catch {
        search.failures++
        group.done = true
      } finally {
        group.loading = false
        if (historySearch === search) changed.Fire()
      }
    }
    async function run(more = false): Promise<void> {
      if (!server || !query || !recent.length || historySearch?.loading) return
      if (more && (!state || historySearch !== state)) return
      const search = more && state ? state : { server, sessions: recent, offset: 0, loading: false, failures: 0, groups: [] as HistoryGroup[] }
      historySearch = search
      search.loading = true
      changed.Fire()
      const current = () => historySearch === search && Servers.Current() === server
      const batch = search.sessions.slice(search.offset, search.offset + 10)
      for (const session of batch) {
        if (!current()) return
        async function* matches(): AsyncGenerator<SearchHit, void, unknown> {
          for await (const messages of conversationPages({ id: session.id, serverId: search.server }, current)) {
            for (const message of messages) {
              const hit = matchMessage(message, query)
              if (hit) yield hit
            }
          }
        }
        const group: HistoryGroup = { session, hits: [], matches: matches(), done: false, loading: false }
        search.groups.push(group)
        await loadMatches(search, group)
      }
      search.offset += batch.length
      search.loading = false
      if (current()) changed.Fire()
    }
    return card(T("history.title"), [
      ui.field({ key: "history-search", editor: historyEditor, w: "full", size: "small", clearable: true,
        label: T("history.title"), placeholder: T("history.title"), onSubmit: view.Handler(() => { void run() }) }),
      ui.text(T("history.scope"), { size: 11, color: "text-weak", wrap: true }),
      ui.button({ text: T(state?.loading ? "outline.searching" : "history.run"), size: "small", variant: "outline",
        disabled: !query || !server || !recent.length || !!state?.loading, onPress: view.Handler(() => { void run() }) }),
      state && !state.loading && state.offset < state.sessions.length ? ui.button({
        text: T("history.more"), size: "small", variant: "outline", onPress: view.Handler(() => { void run(true) }),
      }) : null,
      state && !state.loading && state.failures ? ui.text(T("history.partial"), { size: 12, color: "status-warning", wrap: true }) : null,
      state && !state.loading && !state.groups.some((group) => group.hits.length) && !state.failures ? ui.text(T("history.empty"), { size: 12, color: "text-weak" }) : null,
      ...(state ? state.groups.filter((group) => group.hits.length).map((group) => ui.col({ key: group.session.id, w: "full", gap: 4 }, [
        ...group.hits.map((hit) => ui.row({
          key: hit.messageId + ":" + (hit.terminalLabel ?? hit.role),
          w: "full", align: "center", gap: 8, pad: 6, radius: 6,
          fill: "surface-2", hover: "surface-hover", role: "button", focusable: true,
          label: [group.session.title || group.session.id, hit.title].join(" · "), help: hit.title,
          cursor: "pointer", onPress: view.Handler(() => {
            if (historySearch !== state || Servers.Current() !== state.server) return
            const routed = Sessions.Routed()
            if (routed?.id === group.session.id && routed.serverId === state.server) jumpToMessage(routed, hit.messageId)
            else {
              const target = { id: group.session.id, serverId: state.server, messageId: hit.messageId }
              pendingHistoryJump = target
              if (!Tabs.Open({ sessionId: target.id, server: target.serverId, focus: true }) && pendingHistoryJump === target) {
                pendingHistoryJump = null
                Toast.Error(T("outline.jumpFailed"))
              }
            }
          }),
        }, [
          ui.col({ grow: 1, shrink: true, gap: 2 }, [
            ui.text(group.session.title || group.session.id, { size: 12, color: "text-base", truncate: true }),
            ui.text([hit.terminalLabel ? T(hit.terminalLabel) : null, hit.title].filter(Boolean).join(" · "),
              { size: 11, color: "text-weak", truncate: true }),
          ]),
        ])),
        !group.done ? ui.button({ text: T(group.loading ? "outline.searching" : "history.moreMatches"), size: "small", variant: "outline",
          disabled: group.loading || state.loading, onPress: view.Handler(() => { void loadMatches(state, group) }),
        }) : null,
      ])) : []),
    ])
  }

  async function copyConversation(session: Session): Promise<void> {
    if (exportingConversation) return
    exportingConversation = true
    changed.Fire()
    try {
      const messages: SpeedMessage[] = []
      await visitConversation(session, (page) => messages.push(...page))
      System.CopyText(conversationMarkdown(session.title || session.id, messages, {
        user: T("export.user"), assistant: T("export.assistant"),
      }))
      Toast.Success(T("export.copied"))
    } catch {
      Toast.Error(T("export.failed"))
    } finally {
      exportingConversation = false
      changed.Fire()
    }
  }

  function recentTurns(session: Session) {
    const path = "/api/session/" + encodeURIComponent(session.id) + "/message?limit=100&order=desc"
    return Server.Resource<{ data?: SpeedMessage[] }>(path, session.messagesVersion, { server: session.serverId })
  }

  function turnDetails(view: View, session: Session, turns?: Resource<{ data?: SpeedMessage[] }>): UiNode | null {
    const messages = turns?.json?.data
    if (!Array.isArray(messages) || !messages.length) return null
    const groups: { prompt: SpeedMessage; replies: SpeedMessage[] }[] = []
    for (const message of messages.slice().reverse()) {
      if (message.type === "user" && message.id) groups.push({ prompt: message, replies: [] })
      if (message.type === "assistant") groups.at(-1)?.replies.push(message)
    }
    const complete = groups.reverse().filter(({ replies }) => replies.length).map(({ prompt, replies }) => {
      let cost: number | null = null
      for (const reply of replies) {
        if (typeof reply.cost === "number" && Number.isFinite(reply.cost)) cost = (cost ?? 0) + reply.cost
      }
      return { prompt, replies, cost, failed: replies.some((reply) => reply.error != null || reply.finish === "error") }
    })
    if (!complete.length) return null
    const visible = turnFilter === "errors" ? complete.filter((turn) => turn.failed)
      : turnFilter === "cost" ? complete.slice().sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1)) : complete
    return card(T("turn.title"), [
      ui.segmented({
        items: (["recent", "cost", "errors"] as const).map((id) => ({ id, label: T("turn.filter." + id) })),
        value: turnFilter,
        onChange: view.Handler((event) => {
          const value = event.value
          if (value !== "recent" && value !== "cost" && value !== "errors") return
          turnFilter = value
          openTurn = null
          changed.Fire()
        }),
      }),
      visible.length ? null : ui.text(T("turn.noErrors"), { size: 12, color: "text-weak" }),
      ...visible.map(({ prompt, replies, cost, failed }) => {
        const key = prompt.id!
        let usage: Usage | null = null
        const models = new Set<string>()
        for (const reply of replies) {
          if (reply.tokens) usage = usage ? addUsage(usage, toUsage(reply.tokens)) : toUsage(reply.tokens)
          if (reply.model?.id) models.add(modelName(reply.model.providerID, reply.model.id))
        }
        const first = replies[0]?.time
        const latency = first?.firstToken != null && first.created != null
          ? Math.max(0, first.firstToken - first.created) : null
        const title = [prompt.time?.created ? I18n.Date(prompt.time.created, "dateTime") : null,
          ...models].filter(Boolean).join(" · ")
        return ui.collapsible({ key, title: title || key, badge: failed ? T("turn.failed") : cost == null ? undefined : fmtCost(cost), open: openTurn === key,
          onToggle: view.Handler(({ open }) => {
            if (open === undefined) return
            openTurn = open ? key : null
            changed.Fire()
          }),
        }, [
          statRow(T("turn.tokens"), usage ? fmtTokens(totalTokens(usage)) : "—"),
          statRow(T("overview.cacheHit"), usage && usage.input + usage.cacheRead + usage.cacheWrite > 0
            ? fmtPct(cacheHitRate(usage)) : "—"),
          statRow(T("turn.cost"), cost == null ? "—" : fmtCost(cost)),
          statRow(T("speed.ttft"), fmtLatency(latency)),
          ui.button({ text: T("outline.jump"), size: "small", variant: "ghost",
            onPress: view.Handler(() => jumpToMessage(session, key)) }),
        ])
      }),
    ])
  }

  type VcsInfo = { data?: { branch?: { current?: string } } }
  type ProjectWorktrees = { directory: string }[]
  type GitFile = { file: string; additions?: number; deletions?: number; status?: string }
  const branchSearch = ctx.CreateEditor()
  let branchListOpen = false
  branchSearch.Changed.Connect(() => changed.Fire())
  Sessions.RoutedChanged.Connect(() => { if (branchSearch.Text()) branchSearch.SetText("") })

  function gitResource<T>(session: Session, path: string): Resource<T> {
    return Server.Resource<T>(path + "?location%5Bdirectory%5D=" + encodeURIComponent(session.directory), branchVersion, { server: session.serverId })
  }

  function worktreeList(session: Session, resource: Resource<ProjectWorktrees>): UiNode {
    const normalize = (path: string) => {
      const windows = /^[a-z]:|^[\\/]{2}/i.test(path)
      const value = windows ? path.replace(/\\/g, "/").toLowerCase() : path
      return value.replace(/\/+$/, "") || "/"
    }
    const current = normalize(session.directory)
    const directories = new Map<string, string>([[current, session.directory]])
    if (resource.status === "ready" && Array.isArray(resource.json)) {
      for (const entry of resource.json) {
        if (typeof entry?.directory !== "string" || !entry.directory) continue
        const key = normalize(entry.directory)
        if (!directories.has(key)) directories.set(key, entry.directory)
      }
    }
    return ui.col({ w: "full", gap: 4 }, [
      ui.divider({}),
      ui.text(T("git.worktrees"), { size: 12, weight: "semibold" }),
      resource.status !== "ready" ? ui.text(T(resource.status === "loading" ? "git.worktreesLoading" : "git.worktreesUnavailable"),
        { size: 12, color: "text-weak", wrap: true }) : null,
      ...[...directories].map(([key, directory]) => ui.row({ key, w: "full", align: "center", gap: 8 }, [
        ui.text(directory, { size: 12, grow: 1, shrink: true, truncate: true, help: directory }),
        key === current ? ui.badge({ text: T("git.currentWorktree"), variant: "neutral" }) : null,
      ])),
    ])
  }

  function fileStatus(status: Resource<{ data?: GitFile[] }>): UiNode[] {
    const files = status.status === "ready" && Array.isArray(status.json?.data)
      ? status.json.data.filter((entry) => typeof entry?.file === "string" && entry.file) : []
    if (!files.length) return [ui.divider({}), ui.text(T(status.status === "loading" ? "git.statusLoading"
      : status.status === "error" ? "git.statusUnavailable" : "git.statusClean"), { size: 12, color: "text-weak", wrap: true })]
    const rows: UiNode[] = [
      ui.divider({}),
      ui.text(T("git.statusCount", { count: files.length }), { size: 12, weight: "semibold" }),
      ...files.slice(0, 100).map((entry, index) => {
        const adds = typeof entry.additions === "number" && entry.additions > 0 ? "+" + entry.additions : ""
        const dels = typeof entry.deletions === "number" && entry.deletions > 0 ? "-" + entry.deletions : ""
        const label = typeof entry.status === "string" ? T("git.state." + entry.status) : ""
        return ui.row({ key: entry.file + ":" + index, w: "full", align: "center", gap: 8 }, [
          ui.text(entry.file, { size: 12, grow: 1, shrink: true, truncate: true, help: entry.file }),
          label.startsWith("git.state.") ? null : ui.badge({ text: label, variant: "neutral" }),
          adds || dels ? ui.text([adds, dels].filter(Boolean).join(" "), { size: 11, color: "text-weak", tabular: true }) : null,
        ])
      }),
    ]
    if (files.length > 100) rows.push(ui.text(T("git.statusTruncated"), { size: 11, color: "text-weak" }))
    return rows
  }

  function branchList(view: View, session: Session, branches?: Resource<{ data?: string[] }>, vcs?: Resource<VcsInfo>, worktrees?: Resource<ProjectWorktrees>, status?: Resource<{ data?: GitFile[] }>): UiNode | null {
    if (!session.directory) return null
    const current = vcs?.json?.data?.branch?.current
    const query = branchSearch.Text().trim().toLowerCase()
    const names = branches?.status === "ready" && Array.isArray(branches.json?.data) ? [...new Set(branches.json.data)] : []
    const filtered = names.filter((name) => name.toLowerCase().includes(query))
    return ui.collapsible({ key: "git-branches", title: T("git.branches"), open: branchListOpen,
      badge: branchListOpen && branches?.status === "ready" ? I18n.Number(filtered.length) : undefined,
      onToggle: view.Handler(({ open }) => {
        if (open === undefined) return
        branchListOpen = open
        changed.Fire()
      }),
    }, branchListOpen ? [
      ui.field({ key: "git-branch-search", editor: branchSearch, w: "full", size: "small", clearable: true,
        label: T("git.search"), placeholder: T("git.search") }),
      !filtered.length ? ui.text(T(branches?.status === "loading" ? "git.loading" : branches?.status === "error" ? "git.unavailable" : query ? "git.noMatches" : "git.empty"),
        { size: 12, color: "text-weak", wrap: true }) : null,
      ...filtered.map((name) => statRow(name, name === current ? T("git.current") : "")),
      worktrees ? worktreeList(session, worktrees) : null,
      ...(status ? fileStatus(status) : []),
    ] : [])
  }

  function sessionTab(view: View, props: PanelProps, turns?: Resource<{ data?: SpeedMessage[] }>, branches?: Resource<{ data?: string[] }>, vcs?: Resource<VcsInfo>, worktrees?: Resource<ProjectWorktrees>, status?: Resource<{ data?: GitFile[] }>): UiNode {
    const s = Sessions.Get(props.sessionId)
    if (!s) return ui.col({ w: "full", pad: 16 }, [ui.text(T("session.noSession"), { size: 13, color: "text-weak" })])
    const usageLast = s.usage ? toUsage(s.usage) : null
    const providerId = s.usageProviderId || s.providerId
    const modelId = s.usageModelId || s.modelId
    const info = providerId && modelId ? Models.Get(providerId, modelId) : undefined
    const limit = info && info.contextLimit ? info.contextLimit : 0
    const used = usageLast ? contextUsed(usageLast) : 0
    const ratio = limit > 0 ? used / limit : 0
    const tone = toneFor(ratio)
    const raw = overviews.get(sessionServer(s.id))?.sessions.find((x) => x.id === s.id)
    const cumulative = raw ? toUsage(raw.tokens) : null
    const speed = speedSummaryFor(s.id)
    const speedError = speedErrorFor(s.id)
    const speedLoading = speedMatches(s.id) && speedState.status === "loading"

    const tokenRows = (u: Usage): UiNode[] => [
      statRow(T("tokens.input"), fmtTokens(u.input)),
      statRow(T("tokens.output"), fmtTokens(u.output)),
      statRow(T("tokens.reasoning"), fmtTokens(u.reasoning)),
      statRow(T("tokens.cacheRead"), fmtTokens(u.cacheRead)),
      statRow(T("tokens.cacheWrite"), fmtTokens(u.cacheWrite)),
      ui.divider({}),
      statRow(T("tokens.total"), fmtTokens(totalTokens(u))),
    ]

    return ui.col({ w: "full", gap: 10 }, [
      sessionOutline(view, s),
      card(T("session.context"), [
        usageLast
          ? ui.progressBar({ value: Math.min(100, Math.round(ratio * 100)), max: 100, tone, height: 8 })
          : null,
        ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
          usageLast
            ? ui.text(limit > 0 ? T("session.usedOf", { used: fmtTokens(used), limit: fmtTokens(limit) }) : fmtTokens(used), {
                size: 12,
                color: "text-base",
                tabular: true,
              })
            : ui.text(T("session.noUsage"), { size: 12, color: "text-weaker" }),
          ui.badge({ text: limit > 0 ? fmtPct(ratio) : "—", variant: usageLast ? tone : "neutral" }),
        ]),
      ]),
      ui.row({ w: "full", gap: 8, wrap: true, align: "stretch" }, [
        tile(T("session.cost"), fmtCost(s.cost || 0)),
        tile(T("session.cacheHit"), cumulative ? fmtPct(cacheHitRate(cumulative)) : "—"),
        tile(T("session.totalTokens"), cumulative ? fmtTokens(totalTokens(cumulative)) : "—"),
      ]),
      cumulative ? card(T("session.tokensTitle"), tokenRows(cumulative)) : null,
      usageLast
        ? card(T("session.lastTurn"), [
            ...tokenRows(usageLast),
            statRow(T("session.cacheHit"), fmtPct(cacheHitRate(usageLast))),
          ])
        : null,
      speed && (!speedError || speed.steps > 0)
        ? card(T("speed.title"), [
            speedError ? ui.text(speedError, { size: 11, color: "status-warning", wrap: true }) : null,
            ui.text(T("speed.sampleScope"), { size: 11, color: "text-weak", wrap: true }),
            statRow(T("speed.avg"), fmtSpeed(speed.avgTps)),
            statRow(T("speed.peak"), fmtSpeed(speed.peakTps)),
            statRow(T("speed.latest"), fmtSpeed(speed.latestTps)),
            speedChartCard(speed, true),
            statRow(T("speed.ttft"), fmtLatency(speed.avgTtftMs)),
            statRow(T("speed.modelTime"), fmtDuration(speed.modelTimeMs)),
            statRow(T("speed.toolTime"), fmtDuration(speed.toolTimeMs)),
          ])
        : speedError || speedLoading
          ? card(T("speed.title"), [
              ui.row({ w: "full", gap: 6, align: "center" }, [
                speedLoading ? ui.loader({ size: 12 }) : null,
                ui.text(speedError ?? T("speed.loading"), { size: 11, color: speedError ? "status-warning" : "text-weaker", wrap: true }),
              ]),
            ])
          : null,
      speed && speed.models.length > 1 ? card(T("speed.byModel"), speed.models.map((model) =>
        statRow(modelName(model.providerID, model.modelId), fmtSpeed(model.avgTps) + " · " + fmtCost(model.cost)),
      )) : null,
      ui.button({ text: T(exportingConversation ? "export.loading" : "export.copy"), size: "small", variant: "outline",
        disabled: exportingConversation, onPress: view.Handler(() => { void copyConversation(s) }) }),
      turnDetails(view, s, turns),
      branchList(view, s, branches, vcs, worktrees, status),
      card(T("session.modelTitle"), [
        statRow(T("model.name"), (info && info.modelName) || modelId || "—"),
        statRow(T("model.provider"), (info && info.providerName) || providerId || "—"),
        statRow(T("model.context"), limit > 0 ? fmtTokens(limit) : "—"),
        statRow(T("model.output"), info && info.outputLimit ? fmtTokens(info.outputLimit) : "—"),
      ]),
    ])
  }

  let openProject: string | null = null

  function projectUsage(view: View, summary: Summary, resource?: Resource<ProjectInfo[]>): UiNode | null {
    if (!summary.projects.length) return null
    const projects = new Map((Array.isArray(resource?.json) ? resource.json : []).map((project) => [project.id, project]))
    return card(T("overview.byProject"), summary.projects.map((project) => {
      const info = project.projectID ? projects.get(project.projectID) : undefined
      const directory = info?.canonical || project.directory
      const name = info?.name || directory?.split(/[\\/]/).filter(Boolean).at(-1) || directory || T("overview.noProject")
      const key = JSON.stringify([Servers.Current(), project.key])
      const open = openProject === key
      return ui.collapsible({ key, title: name, help: directory, open,
        badge: fmtCost(project.cost),
        onToggle: view.Handler(({ open: expanded }) => {
          if (expanded === undefined) return
          openProject = expanded ? key : null
          changed.Fire()
        }),
      }, open ? [
        statRow(T("overview.sessions"), I18n.Number(project.sessions.length)),
        statRow(T("overview.totalTokens"), fmtTokens(totalTokens(project.usage))),
        statRow(T("overview.cacheHit"), fmtPct(cacheHitRate(project.usage))),
        ...project.sessions.slice(0, 10).map((session) => recentRow(view, session)),
      ] : [])
    }))
  }

  function overviewTab(view: View, props: PanelProps, projects?: Resource<ProjectInfo[]>): UiNode {
    const overview = currentOverview()
    const summary = buildSummary(Math.max(10, overview.sessions.length))
    const rows = summary.models.slice(0, 10).map((m) => ({
      key: m.key,
      name: m.name,
      sessions: String(m.sessions),
      cost: fmtCost(m.cost),
      tokens: fmtTokens(totalTokens(m.usage)),
      cache: fmtPct(cacheHitRate(m.usage)),
    }))
    return ui.col({ w: "full", gap: 10 }, [
      historySearchCard(view, summary.recent),
      ui.segmented({
        items: RANGES.map((r) => ({ id: r, label: T("range." + r) })),
        value: range,
        showLabels: true,
        onChange: view.Handler((ev) => {
          const v = ev.value
          if (v === "7d" || v === "30d" || v === "all") {
            range = v
            historySearch = null
            changed.Fire()
          }
        }),
      }),
      ui.text(T("overview.note"), { size: 11, color: "text-weaker", wrap: true }),
      overview.status === "error"
        ? ui.col({ w: "full", gap: 8, pad: 12, fill: "surface-1", border: "border-weak", borderWidth: 1, radius: 10 }, [
            ui.text(
              T("overview.error", { message: overview.error === "offline" ? T("overview.offline") : overview.error }) +
                (overview.sessions.length > 0 ? " " + T("overview.stale") : ""),
              { size: 12, color: "status-danger", wrap: true },
            ),
            ui.button({
              text: T("actions.refresh"),
              icon: "refresh",
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => {
                loadOverview()
              }),
            }),
          ])
        : null,
      ui.row({ w: "full", gap: 8, wrap: true, align: "stretch" }, [
        tile(T("overview.totalCost"), fmtCost(summary.cost)),
        tile(T("overview.totalTokens"), fmtTokens(totalTokens(summary.usage))),
        tile(T("overview.cacheHit"), fmtPct(summary.cacheHit)),
        tile(T("overview.sessions"), I18n.Number(summary.count)),
      ]),
      card(T("overview.chartTitle"), [
        summary.daily.values.some((v) => v > 0)
          ? ui.chart({
              kind: "bar",
              w: "full",
              labels: summary.daily.labels,
              series: [{ name: T("table.cost"), values: summary.daily.values, color: "accent" }],
              height: 110,
            })
          : ui.text(T("overview.noCost"), { size: 12, color: "text-weaker" }),
      ]),
      projectUsage(view, summary, projects),
      summary.models.length > 0
        ? card(T("overview.byModel"), [
            ui.table({
              columns: [
                { key: "name", title: T("table.model") },
                { key: "sessions", title: T("table.sessions"), width: 52, align: "end", mono: true },
                { key: "cost", title: T("table.cost"), width: 76, align: "end", mono: true },
                { key: "tokens", title: T("table.tokens"), width: 64, align: "end", mono: true },
                { key: "cache", title: T("table.cache"), width: 62, align: "end", mono: true },
              ],
              rows,
              rowKey: "key",
              compact: true,
            }),
          ])
        : null,
      card(
        T("overview.recent"),
        summary.recent.length > 0
          ? summary.recent.slice(0, 10).map((raw) => recentRow(view, raw))
          : [ui.text(T("overview.empty"), { size: 12, color: "text-weaker" })],
      ),
      overview.status === "loading"
        ? ui.row({ w: "full", gap: 6, align: "center" }, [
            ui.loader({ size: 12 }),
            ui.text(T("overview.loading"), { size: 11, color: "text-weaker" }),
          ])
        : null,
    ])
  }
  function panelVersion(sessionId: string): string {
    const overview = currentOverview()
    const s = Sessions.Get(sessionId)
    return [
      "p1",
      Servers.Current(),
      sessionId,
      activeTab,
      range,
      changed.Version(),
      dataChanged.Version(),
      pillOn.Version(),
      footerOn.Version(),
      density.Version(),
      failures.Version(),
      I18n.Locale().id,
      overview.status,
      overview.loadedAt,
      overview.sessions.length,
      s ? s.version : 0,
    ].join("|")
  }

  function activityTab(view: View): UiNode {
    const sessions = Sessions.List()
    const waiting = sessions.filter((s) => s.status === "waiting-permission" || s.status === "waiting-question")
    const running = sessions.filter((s) => s.status === "busy" || (s.status == null && s.busy))
    const active = new Set([...waiting, ...running])
    const key = activityKey
    const byId = new Map(sessions.map((s) => [key(s), s]))
    const children = new Map<string, Set<Session>>()
    const roots = new Set<Session>()
    for (const session of active) {
      const seen = new Set([session])
      let child = session
      while (child.parentId) {
        const parent = byId.get(JSON.stringify([child.serverId, child.parentId]))
        if (!parent || seen.has(parent)) break
        const siblings = children.get(key(parent)) ?? new Set<Session>()
        siblings.add(child)
        children.set(key(parent), siblings)
        seen.add(parent)
        child = parent
      }
      roots.add(child)
    }
    const rows: UiNode[] = []
    const rendered = new Set<Session>()
    function activityRow(s: ActivitySession, depth: number, running = false): UiNode {
      const status = s.status === "waiting-permission" ? "activity.permission"
        : s.status === "waiting-question" ? "activity.question" : running ? "activity.running" : null
      return ui.row({
        key: key(s),
        w: "full",
        gap: 8,
        align: "center",
        pad: 8,
        pl: 8 + Math.min(depth, 5) * 16,
        radius: 8,
        fill: "surface-2",
        hover: "surface-hover",
        cursor: "pointer",
        role: "button",
        focusable: true,
        label: s.title || s.id,
        onPress: view.Handler(() => Tabs.Open({ sessionId: s.id, server: s.serverId, focus: true })),
      }, [
        ui.text(s.title || s.id, { size: 12, grow: 1, shrink: true, truncate: true }),
        status ? ui.text(T(status), { size: 11, color: status === "activity.running" ? "text-weak" : "status-warning" }) : null,
      ])
    }
    function render(s: Session, depth: number): void {
      if (rendered.has(s)) return
      rendered.add(s)
      rows.push(activityRow(s, depth, active.has(s)))
      for (const child of children.get(key(s)) ?? []) render(child, depth + 1)
    }
    for (const root of roots) render(root, 0)
    return ui.col({ w: "full", gap: 10 }, [
      card(T("tab.activity"), rows.length ? rows : [
        ui.text(T("activity.empty"), { size: 12, color: "text-weak", wrap: true }),
      ]),
      unreadCompletions.size ? card(T("activity.completed"), [...unreadCompletions.values()].reverse().map((s) => activityRow(s, 0))) : null,
    ])
  }

  function failureLog(view: View): UiNode {
    const locale = I18n.Locale().id === "vi" ? "vi" : "en"
    const rows = failures.Get().map((failure) => {
      const session = Sessions.Get(failure.sessionId, failure.serverId)
      const title = session?.title || failure.sessionId
      const time = new Date(failure.time).toLocaleString(locale)
      return ui.col({ w: "full", gap: 4, pad: 8, radius: 8, fill: "surface-2" }, [
        ui.button({
          text: title,
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => Tabs.Open({ sessionId: failure.sessionId, server: failure.serverId, focus: true })),
        }),
        ui.text(failure.model ? time + " · " + failure.model : time, { size: 11, color: "text-weak", wrap: true }),
        ui.text(liveFailureMessages.get(failureKey(failure)) || T("activity.failureUnknown"), { size: 12, wrap: true }),
      ])
    })
    return card(T("activity.failures"), [
      ui.text(T("activity.failuresScope"), { size: 11, color: "text-weak", wrap: true }),
      rows.length ? ui.button({ text: T("activity.clearFailures"), variant: "ghost", size: "small", onPress: view.Handler(async () => {
        if (await Dialog.ConfirmAsync({ title: T("activity.clearFailures") })) {
          liveFailureMessages.clear()
          failures.Set([])
        }
      }) }) : null,
      ...(rows.length ? rows : [ui.text(T("activity.failuresEmpty"), { size: 12, color: "text-weak", wrap: true })]),
    ])
  }

  function renderPanel(view: View, props: PanelProps): UiNode | null {
    const overview = currentOverview()
    const quota = activeTab === "overview"
      ? usageQuota(props.directory, Servers.Current() ?? undefined, overview.loadedAt)
      : undefined
    const session = Sessions.Get(props.sessionId)
    const turns = session && activeTab === "session" ? recentTurns(session) : undefined
    const gitSession = session?.directory && activeTab === "session" && branchListOpen ? session : undefined
    const branches = gitSession && gitResource<{ data?: string[] }>(gitSession, "/api/vcs/branch")
    const vcs = gitSession && gitResource<VcsInfo>(gitSession, "/api/vcs")
    const worktrees = gitSession?.projectId && gitSession.projectId !== "global"
      ? Server.Resource<ProjectWorktrees>("/api/worktree?projectID=" + encodeURIComponent(gitSession.projectId), gitSession.version, { server: gitSession.serverId })
      : undefined
    const fileList = gitSession ? gitResource<{ data?: GitFile[] }>(gitSession, "/api/vcs/status") : undefined
    const projects = activeTab === "overview" && overview.sessions.length
      ? Server.Resource<ProjectInfo[]>("/api/project", overview.loadedAt, { server: Servers.Current() ?? undefined })
      : undefined
    const activityVersion = activeTab === "activity" ? JSON.stringify(Sessions.List().map((s) => [s.serverId, s.id, s.version])) : ""
    return view.Memo("workbench-panel", [panelVersion(props.sessionId), quota?.generation, turns?.generation, projects?.generation,
      branches?.generation, vcs?.generation, worktrees?.generation, fileList?.generation, activityVersion].join("|"), () => {
      const tab = activeTab
      return ui.col({ w: "full", h: "full", gap: dense() ? 8 : 10, pad: dense() ? 10 : 14, fill: "bg-base", scrollY: true }, [
        ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
          ui.tabs({
            items: [
              { id: "session", label: T("tab.session") },
              { id: "overview", label: T("tab.overview") },
              { id: "activity", label: T("tab.activityShort") + (unreadCompletions.size ? ` (${unreadCompletions.size})` : "") },
            ],
            value: tab,
            variant: "underline",
            size: "small",
            onChange: view.Handler((ev) => {
              const v = ev.value
              if (v === "session" || v === "overview" || v === "activity") {
                activeTab = v
                changed.Fire()
              }
            }),
          }),
          ui.row({ gap: 4, align: "center" }, [
            overview.status === "loading" ? ui.loader({ size: 12 }) : null,
            ui.iconButton({
              icon: "refresh",
              size: "small",
              variant: "ghost",
              help: T("actions.refresh"),
              onPress: view.Handler(() => {
                loadOverview()
              }),
            }),
            ui.iconButton({
              icon: "settings-gear",
              size: "small",
              variant: "ghost",
              help: T("actions.openSettings"),
              onPress: view.Handler(() => Layout.OpenSettings("workbench")),
            }),
          ]),
        ]),
        tab === "activity" ? ui.col({ w: "full", gap: 10 }, [activityTab(view), failureLog(view)])
          : tab === "overview" ? ui.col({ w: "full", gap: 10 }, [overviewTab(view, props, projects), quotaCard(quota)]) : sessionTab(view, props, turns, branches, vcs, worktrees, fileList),
      ])
    })
  }

  function usageQuota(directory?: string, server?: string, version = Math.floor(System.Now() / 60_000)) {
    const path = "/api/experimental/usage/limits" + (directory ? "?location%5Bdirectory%5D=" + encodeURIComponent(directory) : "")
    return Server.Resource<Quota>(path, version, { server })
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

  const displayStores = { pill: pillOn, footer: footerOn, speed: speedOn, beam: beamOn }
  function exportSettings(): void {
    System.CopyText(JSON.stringify({ version: 1,
      ...Object.fromEntries(Object.entries(displayStores).map(([name, store]) => [name, store.Get()])),
      beamPalette: beamPalette.Get(), beamTarget: beamTarget.Get(),
      beamSpeed: beamSpeed.Get(), beamThickness: beamThickness.Get(),
      density: dense() ? "compact" : "comfortable",
    }))
    Toast.Success(T("settings.copied"))
  }

  async function importSettings(): Promise<void> {
    const text = await Dialog.PromptAsync({ title: T("settings.import"), body: T("settings.importHint") })
    if (text == null) return
    let value
    try {
      value = JSON.parse(text)
    } catch {
      Toast.Error(T("settings.importError"))
      return
    }
    const validScale = (scale: unknown): scale is number => typeof scale === "number"
      && scale >= BEAM_SCALE_PERCENT_MIN && scale <= BEAM_SCALE_PERCENT_MAX
    if (value?.version !== 1 || !Object.keys(displayStores).every((name) => typeof value[name] === "boolean")
      || !isBeamPalette(value.beamPalette) || !isBeamTarget(value.beamTarget)
      || !validScale(value.beamSpeed) || !validScale(value.beamThickness)
      || (value.density !== undefined && value.density !== "comfortable" && value.density !== "compact")) {
      Toast.Error(T("settings.importError"))
      return
    }
    if (!await Dialog.ConfirmAsync({ title: T("settings.import"), body: T("settings.importConfirm") })) return
    for (const [name, store] of Object.entries(displayStores)) store.Set(value[name])
    beamPalette.Set(value.beamPalette)
    beamTarget.Set(value.beamTarget)
    beamSpeed.Set(value.beamSpeed)
    beamThickness.Set(value.beamThickness)
    if (value.density === "comfortable" || value.density === "compact") density.Set(value.density)
    Toast.Success(T("settings.imported"))
  }

  async function forkBefore(messageId: string, sessionId: string): Promise<void> {
    const server = Sessions.Get(sessionId)?.serverId
    try {
      const response = await Server.RequestAsync<{ data?: { id: string } }>("POST",
        "/api/session/" + encodeURIComponent(sessionId) + "/fork", { before: messageId }, { server })
      const id = response.ok && response.json?.data?.id
      if (id) Tabs.Open({ sessionId: id, server, focus: true })
      else Toast.Error(T("fork.error"), response.error)
    } catch {
      Toast.Error(T("fork.error"))
    }
  }

  function contextInfo(sessionId: string | undefined) {
    const session = sessionId ? Sessions.Get(sessionId) : null
    if (!session) return null
    const u = session.usage ? toUsage(session.usage) : null
    if (!u && !(session.cost > 0)) return null
    const providerId = session.usageProviderId || session.providerId
    const modelId = session.usageModelId || session.modelId
    const info = providerId && modelId ? Models.Get(providerId, modelId) : undefined
    const limit = info && info.contextLimit ? info.contextLimit : 0
    const used = u ? contextUsed(u) : 0
    const ratio = u && limit > 0 ? used / limit : 0
    return { session, u, info, modelId, limit, used, ratio }
  }
  function popoverCard(children: (UiNode | string | number | null | undefined | false)[]): UiNode {
    // The host adds no card styling around plugin popovers, so each root draws its own like built-in popovers.
    return ui.col({ w: 300, maxH: 520, scrollY: true, gap: 8, pad: 12, radius: 12, fill: "bg-base", shadow: "floating" }, children)
  }

  function quickOverview(view: View): UiNode {
    const overview = currentOverview()
    const summary = buildSummary()
    const sessions = Sessions.List()
    const waiting = sessions.filter((s) => s.status === "waiting-permission" || s.status === "waiting-question").length
    const running = sessions.filter((s) => s.status === "busy" || (s.status == null && s.busy)).length
    const open = (tab: "overview" | "activity") => {
      Popover.Close()
      activeTab = tab
      changed.Fire()
      Layout.OpenPanel("usage")
    }
    return popoverCard([
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(T("quick.title"), { size: 14, weight: "semibold", color: "text-strong" }),
        ui.text(T("range." + range), { size: 11, color: "text-weak" }),
      ]),
      overview.loadedAt ? ui.col({ w: "full", gap: 4 }, [
        statRow(T("turn.cost"), fmtCost(summary.cost)),
        statRow(T("overview.totalTokens"), fmtTokens(totalTokens(summary.usage))),
        statRow(T("overview.sessions"), I18n.Number(summary.count)),
        overview.status === "error" ? ui.text(T("overview.stale"), { size: 11, color: "text-weak", wrap: true }) : null,
      ]) : ui.text(T(overview.status === "loading" ? "quick.loading" : "quick.unavailable"), { size: 12, color: "text-weak", wrap: true }),
      ui.divider({}),
      statRow(T("activity.running"), I18n.Number(running)),
      statRow(T("quick.waiting"), I18n.Number(waiting)),
      unreadCompletions.size ? statRow(T("activity.completed"), I18n.Number(unreadCompletions.size)) : null,
      ui.row({ w: "full", gap: 6, wrap: true }, [
        ui.button({ text: T("tab.overview"), size: "small", variant: "outline", onPress: view.Handler(() => open("overview")) }),
        ui.button({ text: T("tab.activityShort"), size: "small", variant: "outline", onPress: view.Handler(() => open("activity")) }),
      ]),
    ])
  }
  function contextPopover(view: View, props: PopoverProps<{ sessionId?: string }>): UiNode | null {
    const routed = Sessions.Routed()
    const sessionId = (props.data && props.data.sessionId) || (routed ? routed.id : undefined)
    const s = sessionId ? Sessions.Get(sessionId) : null
    const version = [
      "m1",
      sessionId || "",
      s ? s.version : 0,
      changed.Version(),
      dataChanged.Version(),
      I18n.Locale().id,
    ].join("|")
    return view.Memo("workbench-context-pop", version, () => {
      const session = sessionId ? Sessions.Get(sessionId) : null
      if (!session || !sessionId) return popoverCard([ui.text(T("session.noSession"), { size: 12, color: "text-weak" })])
      const u = session.usage ? toUsage(session.usage) : null
      const providerId = session.usageProviderId || session.providerId
      const modelId = session.usageModelId || session.modelId
      const info = providerId && modelId ? Models.Get(providerId, modelId) : undefined
      const limit = info && info.contextLimit ? info.contextLimit : 0
      const used = u ? contextUsed(u) : 0
      const ratio = limit > 0 ? used / limit : 0
      const raw = overviews.get(sessionServer(session.id))?.sessions.find((x) => x.id === session.id)
      const cumulative = raw ? toUsage(raw.tokens) : null
      return popoverCard([
        ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
          ui.text(T("pill.title"), { size: 12, weight: "semibold", color: "text-strong" }),
          ui.text((info && info.modelName) || modelId || "", { size: 11, color: "text-weaker", truncate: true }),
        ]),
        limit > 0
          ? ui.col({ w: "full", gap: 4 }, [
              ui.progressBar({ value: Math.min(100, Math.round(ratio * 100)), max: 100, tone: toneFor(ratio), height: 6 }),
              ui.row({ w: "full", justify: "between" }, [
                ui.text(T("session.usedOf", { used: fmtTokens(used), limit: fmtTokens(limit) }), {
                  size: 11,
                  color: "text-weak",
                  tabular: true,
                }),
                ui.text(fmtPct(ratio), { size: 11, color: "text-weak", tabular: true }),
              ]),
            ])
          : null,
        ui.divider({}),
        statRow(T("session.cost"), fmtCost(session.cost || 0)),
        u ? statRow(T("tokens.input"), fmtTokens(u.input)) : null,
        u ? statRow(T("tokens.output"), fmtTokens(u.output)) : null,
        u ? statRow(T("tokens.reasoning"), fmtTokens(u.reasoning)) : null,
        u ? statRow(T("tokens.cacheRead"), fmtTokens(u.cacheRead)) : null,
        u ? statRow(T("tokens.cacheWrite"), fmtTokens(u.cacheWrite)) : null,
        u ? statRow(T("session.cacheHit"), cumulative ? fmtPct(cacheHitRate(cumulative)) : "—") : null,
        ui.row({ w: "full", gap: 6, justify: "end" }, [
          ui.button({
            text: T("actions.refresh"),
            icon: "refresh",
            variant: "ghost",
            size: "small",
            onPress: view.Handler(() => {
              loadOverview()
            }),
          }),
          ui.button({
            text: T("actions.openPanel"),
            icon: "window-analytics",
            variant: "primary",
            size: "small",
            onPress: view.Handler(() => Layout.OpenPanel("usage", { sessionId })),
          }),
        ]),
      ])
    })
  }
  function pctText(value: number | null): string {
    if (value == null || !isFinite(value)) return "—"
    return (Math.round(value * 10) / 10) + "%"
  }

  function speedChartCard(summary: SpeedSummary, mini: boolean): UiNode | null {
    const series = summary.series
    if (series.length < 2) return null
    const labels: string[] = []
    const speeds: number[] = []
    let lo = series[0].tps
    let hi = series[0].tps
    for (const sample of series) {
      labels.push("#" + sample.idx)
      speeds.push(sample.tps)
      if (sample.tps < lo) lo = sample.tps
      if (sample.tps > hi) hi = sample.tps
    }
    const base = summary.seriesAvgTps != null ? summary.seriesAvgTps : lo
    const min = Math.max(0, Math.floor(Math.min(lo, base) * 0.72))
    const max = Math.max(min + 1, Math.ceil(Math.max(hi, base) * 1.08))
    let hasCache = true
    const caches: number[] = []
    for (const sample of series) {
      if (sample.cacheHit == null) {
        hasCache = false
        break
      }
      caches.push(sample.cacheHit)
    }
    const speedChart = ui.chart({
      kind: "line",
      w: "full",
      height: mini ? 56 : 64,
      labels,
      series: [{ name: T("speed.seriesSpeed"), values: speeds, color: "accent" }],
      range: [min, max],
    })
    const cacheChart = hasCache
      ? ui.chart({
          kind: "line",
          w: "full",
          height: mini ? 32 : 38,
          labels,
          series: [{ name: T("speed.seriesCache"), values: caches, color: "status-success" }],
          range: [0, 100],
        })
      : null
    const last = series[series.length - 1]
    const meta =
      summary.seriesAvgTps != null
        ? T("speed.chartMeta", { count: series.length, avg: fmtSpeed(summary.seriesAvgTps) })
        : T("speed.chartCount", { count: series.length })
    return ui.col({ w: "full", gap: 4, pad: 8, fill: "surface-2", radius: 8 }, [
      ui.row({ w: "full", justify: "between", align: "center", gap: 6 }, [
        ui.text(hasCache ? T("speed.chartBoth") : T("speed.chartSpeed"), { size: 11, weight: "semibold", color: "text-weak" }),
        ui.text(meta, { size: 10, color: "text-weaker", tabular: true, truncate: true }),
      ]),
      ui.row({ w: "full", gap: 10, align: "center", wrap: true }, [
        ui.text("● " + T("speed.seriesSpeed"), { size: 10, color: "accent" }),
        hasCache ? ui.text("● " + T("speed.seriesCache"), { size: 10, color: "status-success" }) : null,
      ]),
      speedChart,
      cacheChart,
      ui.text(T("speed.detail", { output: fmtTokens(last.outputTokens), ttft: fmtLatency(last.ttftMs) }), {
        size: 10,
        color: "text-weaker",
        tabular: true,
      }),
    ])
  }

  function speedPopover(view: View, props: PopoverProps<{ sessionId?: string }>): UiNode | null {
    const routed = Sessions.Routed()
    const sessionId = (props.data && props.data.sessionId) || (routed ? routed.id : undefined)
    const serverId = sessionId ? sessionServer(sessionId) : null
    const s = sessionId ? Sessions.Get(sessionId, serverId ?? undefined) : null
    const version = [
      "sp1",
      sessionId || "",
      s ? s.version : 0,
      changed.Version(),
      dataChanged.Version(),
      serverId,
      speedState.loadedAt,
      speedMoreOpen ? "o1" : "o0",
      I18n.Locale().id,
    ].join("|")
    return view.Memo("workbench-speed-pop", version, () => {
      const session = s
      if (!session || !sessionId) {
        return popoverCard([ui.text(T("session.noSession"), { size: 12, color: "text-weak" })])
      }
      const summary = speedSummaryFor(sessionId)
      const speedError = speedErrorFor(sessionId)
      if (!summary || summary.steps === 0) {
        const loading = speedMatches(sessionId) && speedState.status === "loading"
        return popoverCard([
          ui.row({ w: "full", gap: 6, align: "center" }, [
            loading ? ui.loader({ size: 12 }) : null,
            ui.text(speedError ?? (loading ? T("speed.loading") : T("speed.empty")), { size: 12, color: "text-weak", wrap: true }),
          ]),
        ])
      }
      const raw = overviews.get(sessionServer(sessionId))?.sessions.find((x) => x.id === sessionId)
      const cumulative = raw && raw.tokens ? toUsage(raw.tokens) : null
      const totalTok = cumulative ? totalTokens(cumulative) : summary.totalTokens
      const promptTok = cumulative ? cumulative.input + cumulative.cacheRead + cumulative.cacheWrite : 0
      const cachePct = cumulative && promptTok > 0 ? cacheHitRate(cumulative) * 100 : summary.cacheHit
      const cost = session.cost || (raw && raw.cost) || 0
      let turnsText = "— / " + summary.steps
      if (Timeline && Timeline.Turns) {
        try {
          const list = Timeline.Turns(sessionId) || []
          let userTurns = 0
          let assistantSteps = 0
          for (const turn of list) {
            if (!turn) continue
            if (turn.role === "user") userTurns++
            else if (turn.role === "assistant" && typeof turn.steps === "number") assistantSteps += turn.steps
          }
          if (userTurns > 0 || assistantSteps > 0) {
            turnsText = userTurns + " / " + (assistantSteps > 0 ? assistantSteps : summary.steps)
          }
        } catch {}
      }
      const modelLabel = summary.latestModel
        ? modelName(summary.latestModel.providerID, summary.latestModel.id)
        : modelName(session.usageProviderId || session.providerId, session.usageModelId || session.modelId)
      const content: UiNode[] = [
        ui.text(T("speed.title"), { size: 12, weight: "semibold", color: "text-strong" }),
        statRow(T("speed.turns"), turnsText),
        statRow(T("speed.actualModel"), modelLabel),
        statRow(T(cumulative ? "speed.totalTokens" : "speed.sampleTokens"), fmtTokens(totalTok)),
        statRow(T("speed.cost"), fmtCost(cost)),
        ui.text(T("speed.sampleScope"), { size: 11, color: "text-weak", wrap: true }),
        ui.divider({}),
        statRow(T("speed.avg"), fmtSpeed(summary.avgTps)),
        statRow(T("speed.peak"), fmtSpeed(summary.peakTps)),
        statRow(T("speed.latest"), fmtSpeed(summary.latestTps)),
      ]
      if (speedError) content.unshift(ui.text(speedError, { size: 11, color: "status-warning", wrap: true }))
      const chart = speedChartCard(summary, false)
      if (chart) content[content.length] = chart
      content[content.length] = statRow(T("speed.cacheHit"), pctText(cachePct))
      const moreRows: UiNode[] = [
        statRow(T("tokens.input"), fmtTokens(summary.inputTokens)),
        statRow(T("tokens.cacheRead"), fmtTokens(summary.cacheReadTokens)),
        statRow(T("speed.output"), fmtTokens(summary.outputTokens)),
        statRow(
          T("tokens.reasoning"),
          summary.outputTokens > 0 && summary.reasoningTokens > 0
            ? fmtTokens(summary.reasoningTokens) + " (" + Math.min(100, Math.round((summary.reasoningTokens / summary.outputTokens) * 100)) + "%)"
            : fmtTokens(summary.reasoningTokens),
        ),
        statRow(T("speed.requests"), String(summary.requestCount)),
        statRow(T("speed.errors"), String(summary.errorCount)),
      ]
      if (summary.retries > 0) moreRows[moreRows.length] = statRow(T("speed.retries"), String(summary.retries))
      moreRows[moreRows.length] = statRow(T("speed.toolCalls"), String(summary.toolCount))
      if (summary.models.length > 1) {
        moreRows[moreRows.length] = ui.divider({})
        moreRows[moreRows.length] = ui.text(T("speed.byModel"), { size: 11, weight: "semibold", color: "text-weak" })
        for (const row of summary.models) {
          moreRows[moreRows.length] = statRow(
            modelName(row.providerID, row.modelId) + " · " + row.requests,
            fmtSpeed(row.avgTps) + (row.cost > 0 ? " · " + fmtCost(row.cost) : ""),
          )
        }
      }
      content[content.length] = ui.collapsible(
        {
          key: "speed-more",
          title: T("speed.more"),
          open: speedMoreOpen,
          ghost: true,
          arrow: "start",
          size: "small",
          onToggle: view.Handler((ev: any) => {
            speedMoreOpen = ev && typeof ev.open === "boolean" ? ev.open : !speedMoreOpen
            changed.Fire()
          }),
        },
        moreRows,
      )
      content[content.length] = ui.divider({})
      content[content.length] = statRow(T("speed.modelTime"), fmtDuration(summary.modelTimeMs))
      content[content.length] = statRow(T("speed.toolTime"), fmtDuration(summary.toolTimeMs))
      content[content.length] = statRow(T("speed.ttft"), fmtLatency(summary.avgTtftMs))
      return popoverCard(content)
    })
  }
  ctx.AddSlot({
    id: "workbench-usage-shortcut",
    at: "titlebar.end",
    render: (view) => {
      const anchor = "workbench-quick-overview-anchor"
      const count = unreadCompletions.size
      const help = count ? T("activity.unread", { count }) : T("quick.title")
      const onPress = view.Handler(() => {
        Popover.Toggle({ id: "quick-overview", anchorKey: anchor, triggerKey: anchor, side: "bottom", align: "end", gap: 6 })
      })
      return ui.row({ align: "center" }, [count
        ? ui.button({ key: anchor, text: count > 99 ? "99+" : String(count), icon: "window-analytics", size: "small", variant: "ghost", help, onPress })
        : ui.iconButton({ key: anchor, icon: "window-analytics", size: "small", variant: "ghost", help, onPress }),
      ])
    },
  })
  ctx.AddSlot({
    id: "workbench-settings-shortcut",
    at: "titlebar.end",
    render: (view) => ui.iconButton({
      icon: "outline-sliders",
      size: "small",
      variant: "ghost",
      help: T("command.settings"),
      onPress: view.Handler(() => Layout.OpenSettings("workbench")),
    }),
  })
  let branchVersion = 0
  const workspaceSlot = ctx.AddSlot({
    id: "composer-workspace-progress",
    at: "composer.before",
    render: (_view, props) => {
      if (!props.sessionId) return null
      const session = Sessions.Get(props.sessionId)
      if (!session) return null
      const directory = session.directory
      const vcs = directory ? gitResource<VcsInfo>(session, "/api/vcs") : undefined
      const branch = vcs?.json?.data?.branch?.current
      const messages = recentTurns(session).json?.data
      const progress = Array.isArray(messages) ? latestTaskProgress(messages) : null
      const go = usageQuota(directory, session.serverId).json?.data?.go
      const warning = go && quotaWindows.filter((key) => go[key]?.limited || go[key]?.percent >= 90)
        .sort((a, b) => Number(go[b].limited) - Number(go[a].limited) || go[b].percent - go[a].percent)[0]
      if (!directory && !progress && !warning) return null
      return ui.col({ w: "full", gap: 2 }, [
        directory ? ui.text(branch ? T("composer.workspaceBranch", { directory, branch }) : directory,
          { size: 11, color: "text-weak", truncate: true, help: directory }) : null,
        progress ? ui.text(T("composer.progress", progress) + (progress.current ? " · " + progress.current : ""),
          { size: 11, color: "text-weak", wrap: true }) : null,
        go && warning ? ui.text([T("quota.title"), T("quota." + warning), quotaText(go[warning])].join(" · "),
          { size: 11, color: "status-warning", wrap: true }) : null,
      ])
    },
  })
  Server.OnEvent("vcs.branch.updated", { allServers: true }).Connect(() => {
    branchVersion++
    workspaceSlot.Refresh()
    if (branchListOpen) changed.Fire()
  })

  ctx.AddSlot({
    id: "context-ring",
    at: "composer.toolbar",
    render: (view, props) => {
      if (!pillOn.Get()) return null
      const c = contextInfo(props.sessionId)
      if (!c || !props.sessionId) return null
      const hasCtx = !!c.u && c.limit > 0
      const pct = hasCtx ? Math.min(100, Math.round(c.ratio * 100)) : 0
      const tone = c.ratio >= 0.9 ? "status-danger" : c.ratio >= 0.5 ? "status-warning" : "status-success"
      const parts: string[] = []
      if (hasCtx) parts.push(T("pill.context", { value: fmtPct(c.ratio) }))
      if (c.u) parts.push(T("pill.cache", { value: fmtPct(cacheHitRate(c.u)) }))
      parts.push(fmtCost(c.session.cost || 0))
      const anchor = "workbench-context-" + props.sessionId
      const showLabel = !props.compact && hasCtx
      const button = ui.box(
        {
          key: anchor,
          w: showLabel ? 68 : 28,
          h: 28,
          radius: 6,
          align: "center",
          justify: "center",
          role: "button",
          label: T("pill.title"),
          help: parts.join(" · "),
          cursor: "pointer",
          focusable: true,
          hover: "surface-hover",
          onPress: view.Handler(() => {
            Popover.Toggle({ id: "context", anchorKey: anchor, triggerKey: anchor, side: "top", align: "end", gap: 6, data: { sessionId: props.sessionId } })
          }),
        },
        [
          showLabel
            ? ui.row({ gap: 4, align: "center" }, [
                ui.progressCircle({ percentage: pct, size: 18, strokeWidth: 2, progress: tone }),
                ui.text(fmtPct(c.ratio), { size: 12, color: tone, tabular: true }),
              ])
            : hasCtx
              ? ui.progressCircle({ percentage: pct, size: 18, strokeWidth: 2, progress: tone })
              : ui.icon("window-analytics", { size: 16, color: "icon-weak" }),
        ],
      )
      // The host memoizes the slot surface and re-keys its root element, so the popover anchor key sits on a child.
      return ui.row({ gap: 0, align: "center" }, [button])
    },
  })
  ctx.AddSlot({
    id: "speed-gauge",
    at: "composer.toolbar",
    render: (view, props) => {
      if (!speedOn.Get() || !props.sessionId) return null
      const summary = speedSummaryFor(props.sessionId)
      if (!summary) return null
      const tps = summary.latestTps != null ? summary.latestTps : summary.avgTps
      if (tps == null) return null
      const color = speedTone(tps) ?? "text-strong"
      const speedError = speedErrorFor(props.sessionId)
      const anchor = "workbench-speed-" + props.sessionId
      const help = [speedError, T("speed.help", { value: fmtSpeed(tps), avg: fmtSpeed(summary.avgTps), peak: fmtSpeed(summary.peakTps) })]
        .filter(Boolean).join(" · ")
      const button = ui.box(
        {
          key: anchor,
          w: 100,
          h: 28,
          radius: 6,
          align: "center",
          justify: "center",
          role: "button",
          label: T("speed.title"),
          help,
          cursor: "pointer",
          focusable: true,
          hover: "surface-hover",
          onPress: view.Handler(() => {
            Popover.Toggle({ id: "speed", anchorKey: anchor, triggerKey: anchor, side: "top", align: "end", gap: 6, data: { sessionId: props.sessionId } })
          }),
        },
        [
          ui.row({ gap: 4, align: "center" }, [
            ui.icon("clock", { size: 15, color }),
            ui.text(fmtSpeed(tps), { size: 12, color, tabular: true }),
          ]),
        ],
      )
      return ui.row({ gap: 0, align: "center" }, [button])
    },
  })
  pillOn.Changed.Connect(() => changed.Fire())
  footerOn.Changed.Connect(() => changed.Fire())
  speedOn.Changed.Connect(() => {
    changed.Fire()
    if (speedOn.Get()) syncSpeed(true)
  })

  ctx.AddSlot({
    id: "message-stats",
    at: "session.message.footer",
    render: (view, props) => {
      const version = [
        "f1",
        props.messageId,
        props.inputTokens,
        props.outputTokens,
        props.reasoningTokens,
        props.cacheReadTokens,
        props.cacheWriteTokens,
        props.cost,
        props.steps,
        props.completed,
        footerOn.Version(),
        changed.Version(),
        I18n.Locale().id,
      ].join("|")
      return view.Memo("workbench-msg:" + props.messageId, version, () => {
        if (!footerOn.Get()) return null
        const u = toUsage({
          input: props.inputTokens,
          output: props.outputTokens,
          reasoning: props.reasoningTokens,
          cacheRead: props.cacheReadTokens,
          cacheWrite: props.cacheWriteTokens,
        })
        if (totalTokens(u) <= 0 && !(props.cost > 0)) return null
        const parts: string[] = []
        parts.push(T("footer.in", { value: fmtTokens(u.input + u.cacheRead + u.cacheWrite) }))
        parts.push(T("footer.out", { value: fmtTokens(u.output) }))
        if (u.reasoning > 0) parts.push(T("footer.reasoning", { value: fmtTokens(u.reasoning) }))
        if (u.cacheRead > 0 || u.cacheWrite > 0) parts.push(T("footer.cache", { value: fmtPct(cacheHitRate(u)) }))
        if (props.cost > 0) parts.push(fmtCost(props.cost))
        if (props.steps > 0) parts.push(T("footer.steps", { count: props.steps }))
        return ui.row({ w: "full", pt: 2, gap: 6, align: "center" }, [
          ui.icon("window-analytics", { size: 11, color: "text-weaker" }),
          ui.text(parts.join(" · "), { size: 11, color: "text-weaker", tabular: true, wrap: true }),
        ])
      })
    },
  })

  const staticContributions: Contribution[] = []
  function registerStatic(): void {
    for (const c of staticContributions) c.Withdraw()
    staticContributions.length = 0
    staticContributions.push(
      ctx.AddPanel({
        id: "usage",
        title: T("panel.title"),
        description: T("panel.description"),
        icon: "window-analytics",
        order: 40,
        render: (view, props) => renderPanel(view, props),
      }),
      ctx.AddMenuItem({
        id: "fork-before",
        title: T("fork.before"),
        menu: "session.message",
        when: (_id, context) => !!context?.sessionId,
        run: (id, context) => { if (context?.sessionId) void forkBefore(id, context.sessionId) },
      }),
      ctx.AddSettingsPage({
        id: "workbench",
        title: T("settings.title"),
        description: T("settings.description"),
        icon: "sliders",
        entries: [
          { id: "pill", title: T("settings.pill"), description: T("settings.pillDesc") },
          { id: "footer", title: T("settings.footer"), description: T("settings.footerDesc") },
          { id: "speed", title: T("settings.speed"), description: T("settings.speedDesc") },
          { id: "density", title: T("settings.density"), description: T("settings.densityDesc") },
          { id: "beam", title: T("settings.beam"), description: T("settings.beamDesc") },
          { id: "beamTarget", title: T("settings.beamTarget"), description: T("settings.beamTargetDesc") },
          { id: "beamPalette", title: T("settings.beamPalette"), description: T("settings.beamPaletteDesc") },
          { id: "beamSpeed", title: T("settings.beamSpeed"), description: T("settings.beamSpeedDesc") },
          { id: "beamThickness", title: T("settings.beamThickness"), description: T("settings.beamThicknessDesc") },
          { id: "beamPreview", title: T("settings.beamPreview"), description: T("settings.beamPreviewDesc") },
        ],
        render: (view) => {
          const version = [
            "s2",
            changed.Version(),
            pillOn.Version(),
            footerOn.Version(),
            speedOn.Version(),
            density.Version(),
            beamOn.Version(),
            beamPalette.Version(),
            beamSpeed.Version(),
            beamThickness.Version(),
            beamTarget.Version(),
            reducedMotion() ? "rm1" : "rm0",
            I18n.Locale().id,
          ].join("|")
          return view.Memo("workbench-settings", version, () =>
            ui.col({ w: "full", maxW: 720, gap: 16, pb: 24 }, [
              ui.settingsList({ title: T("settings.group") }, [
                ui.settingsRow(
                  { id: "pill", title: T("settings.pill"), description: T("settings.pillDesc") },
                  ui.switch({
                    checked: pillOn.Get(),
                    onChange: view.Handler((ev) => {
                      pillOn.Set(ev.checked === true)
                      changed.Fire()
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "footer", title: T("settings.footer"), description: T("settings.footerDesc") },
                  ui.switch({
                    checked: footerOn.Get(),
                    onChange: view.Handler((ev) => {
                      footerOn.Set(ev.checked === true)
                      changed.Fire()
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "speed", title: T("settings.speed"), description: T("settings.speedDesc") },
                  ui.switch({
                    checked: speedOn.Get(),
                    onChange: view.Handler((ev) => {
                      speedOn.Set(ev.checked === true)
                      changed.Fire()
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "density", title: T("settings.density"), description: T("settings.densityDesc") },
                  ui.segmented({
                    items: [
                      { id: "comfortable", label: T("settings.density.comfortable") },
                      { id: "compact", label: T("settings.density.compact") },
                    ],
                    value: dense() ? "compact" : "comfortable",
                    onChange: view.Handler((ev) => {
                      if (ev.value !== "comfortable" && ev.value !== "compact") return
                      density.Set(ev.value)
                      changed.Fire()
                    }),
                  }),
                ),
              ]),
              ui.row({ w: "full" }, [
                ui.button({
                  text: T("actions.openPanel"),
                  icon: "window-analytics",
                  variant: "outline",
                  size: "small",
                  onPress: view.Handler(() => Layout.OpenPanel("usage")),
                }),
              ]),
              ui.settingsList({ title: T("settings.beamGroup") }, [
                ui.settingsRow(
                  { id: "beam", title: T("settings.beam"), description: T("settings.beamDesc") },
                  ui.switch({
                    checked: beamOn.Get(),
                    onChange: view.Handler((ev) => {
                      beamOn.Set(ev.checked === true)
                      changed.Fire()
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "beamTarget", title: T("settings.beamTarget"), description: T("settings.beamTargetDesc") },
                  ui.select({
                    w: 150,
                    value: beamTarget.Get(),
                    disabled: !beamOn.Get(),
                    options: BEAM_TARGET_IDS.map((id) => ({ value: id, label: T("beam.target." + id) })),
                    onChange: view.Handler((ev) => {
                      if (ev.value && isBeamTarget(ev.value)) beamTarget.Set(ev.value)
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "beamPalette", title: T("settings.beamPalette"), description: T("settings.beamPaletteDesc") },
                  ui.select({
                    w: 150,
                    value: beamPalette.Get(),
                    disabled: !beamOn.Get(),
                    options: BEAM_PALETTE_IDS.map((id) => ({ value: id, label: T("beam.palette." + id) })),
                    onChange: view.Handler((ev) => {
                      if (ev.value) beamPalette.Set(ev.value)
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "beamSpeed", title: T("settings.beamSpeed"), description: T("settings.beamSpeedDesc") },
                  ui.slider({
                    w: 150,
                    value: beamSpeed.Get(),
                    min: BEAM_SCALE_PERCENT_MIN,
                    max: BEAM_SCALE_PERCENT_MAX,
                    step: 5,
                    showValue: true,
                    size: "small",
                    disabled: !beamOn.Get(),
                    onChange: view.Handler((ev) => {
                      if (typeof ev.numberValue === "number") beamSpeed.Set(Math.round(ev.numberValue))
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "beamThickness", title: T("settings.beamThickness"), description: T("settings.beamThicknessDesc") },
                  ui.slider({
                    w: 150,
                    value: beamThickness.Get(),
                    min: BEAM_SCALE_PERCENT_MIN,
                    max: BEAM_SCALE_PERCENT_MAX,
                    step: 5,
                    showValue: true,
                    size: "small",
                    disabled: !beamOn.Get(),
                    onChange: view.Handler((ev) => {
                      if (typeof ev.numberValue === "number") beamThickness.Set(Math.round(ev.numberValue))
                    }),
                  }),
                ),
                ui.settingsRow(
                  { id: "beamPreview", title: T("settings.beamPreview"), description: T("settings.beamPreviewDesc") },
                  ui.switch({
                    checked: beamPreview,
                    disabled: !beamOn.Get() || reducedMotion(),
                    onChange: view.Handler((ev) => {
                      setBeamPreview(ev.checked === true)
                    }),
                  }),
                ),
              ]),
              ui.col({ w: "full", gap: 4 }, [
                reducedMotion() ? ui.text(T("settings.beamReducedMotion"), { size: 12, color: "text-weak", wrap: true }) : null,
                ui.text(T("settings.beamNote"), { size: 12, color: "text-weak", wrap: true }),
                ui.text(T("settings.themeNote"), { size: 12, color: "text-weak", wrap: true }),
                ui.text(T("settings.languageNote"), { size: 12, color: "text-weak", wrap: true }),
              ]),
              ui.row({ w: "full", gap: 8, wrap: true }, [
                ui.button({ text: T("settings.export"), variant: "outline", size: "small", onPress: view.Handler(exportSettings) }),
                ui.button({ text: T("settings.import"), variant: "outline", size: "small", onPress: view.Handler(importSettings) }),
                ui.button({
                  text: T("settings.reset"),
                  icon: "reset",
                  variant: "ghost",
                  size: "small",
                  onPress: view.Handler(() => {
                    pillOn.Set(true)
                    footerOn.Set(true)
                    speedOn.Set(true)
                    density.Set("comfortable")
                    beamOn.Set(true)
                    beamPalette.Set(BEAM_DEFAULT_PALETTE)
                    beamSpeed.Set(BEAM_DEFAULT_SPEED)
                    beamThickness.Set(BEAM_DEFAULT_THICKNESS)
                    beamTarget.Set(BEAM_DEFAULT_TARGET)
                    setBeamPreview(false)
                  }),
                }),
              ]),
            ]),
          )
        },
      }),
      ctx.AddCommand({
        id: "usage",
        title: T("command.usage"),
        description: T("command.usageDesc"),
        section: "navigation",
        slash: { name: "workbench" },
        run: () => {
          Layout.OpenPanel("usage")
        },
      }),
      ctx.AddCommand({
        id: "settings",
        title: T("command.settings"),
        section: "navigation",
        run: () => {
          Layout.OpenSettings("workbench")
        },
      }),
      ctx.AddPopover<{ sessionId?: string }>({
        id: "context",
        title: T("pill.title"),
        width: 300,
        render: (view, props) => contextPopover(view, props),
      }),
      ctx.AddPopover<{ sessionId?: string }>({
        id: "speed",
        title: T("speed.title"),
        width: 300,
        render: (view, props) => speedPopover(view, props),
      }),
      ctx.AddPopover({ id: "quick-overview", title: T("quick.title"), width: 300, render: quickOverview }),
    )
  }
  registerStatic()

  ctx.AddTheme({
    id: "ocean",
    name: "Workbench Ocean",
    light: {
      seeds: {
        neutral: "#64748b",
        primary: "#0284c7",
        success: "#16a34a",
        warning: "#d97706",
        error: "#dc2626",
        info: "#2563eb",
        interactive: "#0369a1",
        diffAdd: "#16a34a",
        diffDelete: "#dc2626",
      },
    },
    dark: {
      seeds: {
        neutral: "#475569",
        primary: "#38bdf8",
        success: "#34d399",
        warning: "#fbbf24",
        error: "#f87171",
        info: "#60a5fa",
        interactive: "#7dd3fc",
        diffAdd: "#34d399",
        diffDelete: "#f87171",
      },
    },
  })
  ctx.AddTheme({
    id: "sunset",
    name: "Workbench Sunset",
    light: {
      seeds: {
        neutral: "#78716c",
        primary: "#ea580c",
        success: "#16a34a",
        warning: "#ca8a04",
        error: "#dc2626",
        info: "#2563eb",
        interactive: "#c2410c",
        diffAdd: "#16a34a",
        diffDelete: "#dc2626",
      },
    },
    dark: {
      seeds: {
        neutral: "#57534e",
        primary: "#fb923c",
        success: "#4ade80",
        warning: "#facc15",
        error: "#f87171",
        info: "#60a5fa",
        interactive: "#fdba74",
        diffAdd: "#4ade80",
        diffDelete: "#f87171",
      },
    },
  })
})
