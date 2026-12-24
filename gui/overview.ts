import { DAY_MS } from "./workbench.ts"
import type { Workbench, ActivitySession } from "./workbench.ts"
import { cacheHitRate, dayIndex, dayLabel, summarize, toUsage, totalTokens } from "./stats.ts"
import type { RawSession, Summary, Usage } from "./stats.ts"

export type OverviewState = { status: "idle" | "loading" | "ready" | "error"; sessions: RawSession[]; error: string; loadedAt: number }

export function createOverview(wb: Workbench, hooks: { syncSpeed?: (force: boolean) => void }) {
  const { Server, Servers, System, App, Models } = wb.ctx.services
  const { changed, dataChanged, modelName } = wb
  const emptyOverview: OverviewState = { status: "idle", sessions: [], error: "", loadedAt: 0 }
  const overviews = new Map<string | null, OverviewState>()
  const pendingOverview = new Set<string | null>()
  type TodayModel = { providerID: string; modelID: string; cost: number; usage: Usage; steps: number }
  type DailyCostState = {
    key: string
    status: "idle" | "loading" | "ready" | "error"
    labels: string[]
    values: number[]
    tokens: number[]
    cache: number[]
    history: boolean
    today: { cost: number; tokens: number; sessions: number; usage: Usage; models: TodayModel[] } | null
    loadedAt: number
  }
  const emptyDailyCosts: DailyCostState = { key: "", status: "idle", labels: [], values: [], tokens: [], cache: [], history: false, today: null, loadedAt: 0 }
  let dailyCosts = emptyDailyCosts
  let dailyCostRequest = 0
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
        void loadDailyCosts(!incremental)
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
      hooks.syncSpeed?.(false)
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
  let summaryCache: { overview: OverviewState; range: typeof wb.range; recentLimit: number; bucket: number; summary: Summary } | null = null
  Models.Changed.Connect(() => { summaryCache = null })
  function buildSummary(recentLimit = 10): Summary {
    const now = System.Now()
    const overview = currentOverview()
    const range = wb.range
    const bucket = range === "all" ? 0
      : range === "today" ? dayIndex(now, System.UtcOffset(now))
        : Math.floor(now / 60000)
    if (summaryCache && summaryCache.overview === overview && summaryCache.range === range
      && summaryCache.recentLimit === recentLimit && summaryCache.bucket === bucket) {
      return summaryCache.summary
    }
    const sessions = overview.sessions
    const providerNames = new Map<string, string | undefined>()
    const summary = summarize(sessions, {
      range: wb.range,
      now,
      utcOffset: (at) => System.UtcOffset(at),
      resolveModel: (providerId: string, modelId: string) => modelName(providerId, modelId),
      resolveProvider: (providerId: string) => {
        if (!providerNames.has(providerId)) {
          const sample = sessions.find((s) => s.model?.providerID === providerId && s.model?.id)
          const info = sample?.model?.id ? Models.Get(providerId, sample.model.id) : undefined
          providerNames.set(providerId, info?.providerName)
        }
        return providerNames.get(providerId)
      },
      recentLimit,
    })
    summaryCache = { overview, range, recentLimit, bucket, summary }
    return summary
  }
  function dailyKey(now = System.Now()): string {
    return [Servers.Current(), dayIndex(now, System.UtcOffset(now))].join("|")
  }

  function liveDailyCosts(): DailyCostState | null {
    return dailyCosts.loadedAt && dailyCosts.key === dailyKey() ? dailyCosts : null
  }

  function localMidnight(day: number): number {
    const guess = day * DAY_MS - System.UtcOffset(day * DAY_MS) * 1000
    return day * DAY_MS - System.UtcOffset(guess) * 1000
  }

  async function rangeStats(from: number, to: number, server: string | null) {
    const path = `/api/experimental/session/stats?from=${from}&to=${to}&timezone=UTC&tools=none`
    const res = await Server.RequestAsync<any>("GET", path, undefined, { server: server ?? undefined })
    if (!res.ok && (res.status >= 500 || res.status === 429 || res.status === 408 || res.status === 0)) {
      throw new Error(res.error || "HTTP " + res.status)
    }
    const data = res.ok ? res.json?.data : null
    const cost = data && typeof data === "object" && !Array.isArray(data) ? data.cost : null
    return cost != null && Number.isFinite(Number(cost)) ? { ...data, cost: Number(cost) } : null
  }

  // Daily cost comes from the server's message-level stats so a session spanning days is split by when each step happened.
  // Boundaries are local midnights; timezone=UTC only affects the unused activity grouping, not the range sum.
  let historyRetryKey = ""
  let historyRetryAt = 0
  async function loadDailyCosts(full: boolean, wantHistory = false): Promise<void> {
    if (!Server.IsLive()) return
    const now = System.Now()
    const offset = System.UtcOffset(now)
    const today = dayIndex(now, offset)
    const server = Servers.Current()
    const key = [server, today].join("|")
    const previous = dailyCosts
    const sameKey = previous.key === key
    if (sameKey && previous.status === "loading") return
    const refetchAll = wantHistory || (full && sameKey && previous.history && (historyRetryKey !== key || now >= historyRetryAt))
    if (!refetchAll && sameKey && previous.status === "ready" && now - previous.loadedAt < 4000) return
    const request = ++dailyCostRequest
    const allDays: number[] = []
    for (let i = 13; i >= 0; i--) allDays.push(today - i)
    const days = refetchAll ? allDays : [today]
    const cached = sameKey ? previous : emptyDailyCosts
    const next: DailyCostState = { ...cached, key, status: "loading" }
    dailyCosts = next
    if (previous.status === "error") changed.Fire()
    let retryHistory = false
    try {
      const results = await Promise.all(days.map((day) => rangeStats(localMidnight(day), localMidnight(day + 1), server)))
      if (request !== dailyCostRequest) return
      if (results.some((r) => !r)) {
        dailyCosts = { ...cached, key, status: "error" }
      } else {
        const values = refetchAll
          ? results.map((r) => r!.cost)
          : sameKey && previous.history && previous.values.length >= 14
            ? [...previous.values.slice(0, 13), results[0]!.cost]
            : [results[0]!.cost]
        const usages = results.map((r) => toUsage(r!.tokens))
        const lastDayUsage = usages[usages.length - 1]
        const lastDayTokens = totalTokens(lastDayUsage)
        const lastDayCache = cacheHitRate(lastDayUsage) * 100
        const tail = (prev: number[], all: number[], today: number) => refetchAll
          ? all
          : sameKey && previous.history && prev.length >= 14
            ? [...prev.slice(0, 13), today]
            : [today]
        const tokenValues = tail(previous.tokens, usages.map(totalTokens), lastDayTokens)
        const cacheValues = tail(previous.cache, usages.map((u) => cacheHitRate(u) * 100), lastDayCache)
        const last = results[results.length - 1]!
        const todayUsage = toUsage(last.tokens)
        const todayModels: TodayModel[] = (Array.isArray(last.models) ? last.models : []).map((m: any) => ({
          providerID: String(m?.model?.providerID ?? ""),
          modelID: String(m?.model?.id ?? ""),
          cost: Number(m?.cost) || 0,
          usage: toUsage(m?.tokens),
          steps: Number(m?.steps) || 0,
        })).filter((m: TodayModel) => m.providerID || m.modelID)
        dailyCosts = {
          key,
          status: "ready",
          labels: allDays.map(dayLabel),
          values,
          tokens: tokenValues,
          cache: cacheValues,
          history: refetchAll || (sameKey && previous.history),
          today: { cost: last.cost, tokens: totalTokens(todayUsage), sessions: Number(last.sessions) || 0, usage: todayUsage, models: todayModels },
          loadedAt: System.Now(),
        }
      }
    } catch {
      if (request !== dailyCostRequest) return
      dailyCosts = { ...cached, key, status: "error" }
      retryHistory = refetchAll
    }
    if (refetchAll) {
      if (dailyCosts.status === "error") {
        historyRetryKey = key
        historyRetryAt = System.Now() + 10000
        if (retryHistory) task.delay(10, () => {
          if (dailyKey() === key) dataChanged.Fire()
        })
      } else if (historyRetryKey === key) {
        historyRetryKey = ""
      }
    }
    changed.Fire()
    dataChanged.Fire()
  }

  function ensureDailyHistory(): void {
    if (!Server.IsLive()) return
    const now = System.Now()
    const key = [Servers.Current(), dayIndex(now, System.UtcOffset(now))].join("|")
    if (dailyCosts.key === key && dailyCosts.status === "loading") return
    if (historyRetryKey === key ? now < historyRetryAt : dailyCosts.key === key && dailyCosts.history) return
    void loadDailyCosts(false, true)
  }

  let todayCache: { overview: OverviewState; day: number; value: { cost: number; tokens: number; sessions: number } | null } | null = null
  function todaySummary(): { cost: number; tokens: number; sessions: number } | null {
    const daily = liveDailyCosts()
    if (daily && daily.today) {
      return { cost: daily.today.cost, tokens: daily.today.tokens, sessions: daily.today.sessions }
    }
    const overview = currentOverview()
    if (!overview.loadedAt) return null
    const now = System.Now()
    const today = dayIndex(now, System.UtcOffset(now))
    if (todayCache && todayCache.overview === overview && todayCache.day === today) return todayCache.value
    const sessions = overview.sessions.filter((s) => {
      if (s.parentID) return false
      const at = s.time && (s.time.updated || s.time.created)
      return !!at && dayIndex(at, System.UtcOffset(at)) === today
    })
    const value = sessions.length === 0 ? null : (() => {
      const t = summarize(sessions, { range: "all", now, utcOffset: (at) => System.UtcOffset(at), recentLimit: 0 })
      return { cost: t.cost, tokens: totalTokens(t.usage), sessions: t.count }
    })()
    todayCache = { overview, day: today, value }
    return value
  }
  let monthCost: { key: string; cost: number | null; pending: boolean; requestedAt: number } | undefined
  function monthlyCost(): number | null {
    const now = System.Now()
    const today = dayIndex(now, System.UtcOffset(now))
    const monthStart = new Date(today * DAY_MS).setUTCDate(1) / DAY_MS
    const server = Servers.Current()
    const key = [server, monthStart].join("|")
    const previous = monthCost?.key === key ? monthCost : undefined
    if (!Server.IsLive()) return null
    if (!previous || (!previous.pending && now - previous.requestedAt >= 10000)) {
      const request = { key, cost: previous?.cost ?? null, pending: true, requestedAt: now }
      monthCost = request
      void rangeStats(localMidnight(monthStart), now, server).then(
        (stats) => { request.cost = stats?.cost ?? null },
        () => { request.cost = null },
      ).finally(() => {
        request.pending = false
        request.requestedAt = System.Now()
        if (monthCost === request && Servers.Current() === server) changed.Fire()
      })
    }
    return monthCost?.cost ?? null
  }

  const noteDeleted = (server: string | null, id: string) => { overviewReads.get(server)?.deleted.add(id) }
  return {
    overviews, currentOverview, loadOverview, syncOverviewServer, buildSummary,
    todaySummary, monthlyCost, liveDailyCosts, getDailyCosts: () => dailyCosts, ensureDailyHistory,
    onActivity, noteDeleted, unreadCompletions, syncUnreadBadge, activityEvents,
  }
}

export type Overview = ReturnType<typeof createOverview>
