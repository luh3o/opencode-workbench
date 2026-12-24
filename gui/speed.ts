import ui from "@opencode/ui"
import type { Workbench } from "./workbench.ts"
import type { OverviewState } from "./overview.ts"
import type { Turns } from "./turns.ts"
import {
  cacheHitRate,
  fmtCost,
  fmtDuration,
  fmtLatency,
  fmtSpeed,
  fmtTokens,
  messagesUsage,
  summarizeSpeed,
  toUsage,
  totalTokens,
} from "./stats.ts"
import type { SpeedMessage, SpeedSummary } from "./stats.ts"

export function createSpeed(wb: Workbench, deps: { overviews: Map<string | null, OverviewState>; recentTurns: Turns["recentTurns"] }) {
  const { Server, System, Timeline, I18n, Sessions } = wb.ctx.services
  const { changed, dataChanged, T, sessionServer, modelName, speedOn, statRow, popoverCard } = wb
  const { overviews, recentTurns } = deps
  type SpeedState = { status: "idle" | "loading" | "ready" | "error"; sessionId: string; serverId: string | null; summary: SpeedSummary | null; loadedAt: number }
  let speedState: SpeedState = { status: "idle", sessionId: "", serverId: null, summary: null, loadedAt: 0 }
  let speedAttempt = 0
  let lastSpeedRequest = 0
  let speedMoreOpen = false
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
    const messageRes = s ? recentTurns(s) : null
    const version = [
      "sp2",
      sessionId || "",
      s ? s.version : 0,
      messageRes ? messageRes.generation : 0,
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
      const messageUsage = messagesUsage(messageRes?.json?.data)
      const messagePrompt = messageUsage.input + messageUsage.cacheRead + messageUsage.cacheWrite
      const cachePct = messagePrompt > 0 ? cacheHitRate(messageUsage) * 100
        : cumulative && promptTok > 0 ? cacheHitRate(cumulative) * 100 : summary.cacheHit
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
  return {
    speedMatches, speedSummaryFor, speedErrorFor, loadSpeed, routedSessionId, syncSpeed, speedPopover, speedChartCard,
    getState: () => speedState,
  }
}

export type Speed = ReturnType<typeof createSpeed>
