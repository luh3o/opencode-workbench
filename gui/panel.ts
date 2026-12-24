import ui from "@opencode/ui"
import type { Workbench, ActivitySession } from "./workbench.ts"
import { activityKey, RANGES } from "./workbench.ts"
import type { ProjectInfo } from "./workbench.ts"
import type { Overview } from "./overview.ts"
import type { Speed } from "./speed.ts"
import type { Search } from "./search.ts"
import type { Turns } from "./turns.ts"
import type { Git, VcsInfo, ProjectWorktrees, GitFile, FileDiff } from "./git.ts"
import {
  cacheHitRate,
  dayIndex,
  fmtCost,
  fmtDuration,
  fmtLatency,
  fmtPct,
  fmtSpeed,
  fmtTokens,
  summaryCsv,
  summaryMarkdown,
  toUsage,
  totalTokens,
} from "./stats.ts"
import type { Summary, SpeedMessage, Usage } from "./stats.ts"

export function createPanel(wb: Workbench, deps: { overview: Overview; speed: Speed; search: Search; turns: Turns; git: Git }) {
  const { Server, Servers, Sessions, Layout, Tabs, Dialog, System, I18n, Toast, Workspace } = wb.ctx.services
  const {
    changed, dataChanged, T, modelName, dense, sessionServer, contextStats,
    failures, liveFailureMessages, failureKey,
    pillOn, footerOn, density,
    statRow, tile, card, cacheTone, recentRow, toneFor, quotaCard, usageQuota,
  } = wb
  const { currentOverview, loadOverview, overviews, buildSummary, todaySummary, liveDailyCosts, getDailyCosts, ensureDailyHistory, unreadCompletions } = deps.overview
  const { speedSummaryFor, speedErrorFor, speedMatches, speedChartCard, getState: getSpeedState } = deps.speed
  const { sessionOutline, historySearchCard, copyConversation, isExporting, clearHistorySearch } = deps.search
  const { recentTurns, turnDetails } = deps.turns
  const { branchList, gitResource, gitWorkVersion, isBranchListOpen, getDiffRequestedFor } = deps.git
  function sessionTab(view: View, props: PanelProps, turns?: Resource<{ data?: SpeedMessage[] }>, branches?: Resource<{ data?: string[] }>, vcs?: Resource<VcsInfo>, worktrees?: Resource<ProjectWorktrees>, status?: Resource<{ data?: GitFile[] }>, diff?: Resource<{ data?: FileDiff[] }>): UiNode {
    const s = Sessions.Get(props.sessionId)
    if (!s) return ui.col({ w: "full", pad: 16 }, [ui.text(T("session.noSession"), { size: 13, color: "text-weak" })])
    const { u: usageLast, info, modelId, limit, used, ratio } = contextStats(s)
    const tone = toneFor(ratio)
    const raw = overviews.get(sessionServer(s.id))?.sessions.find((x) => x.id === s.id)
    const cumulative = raw ? toUsage(raw.tokens) : null
    const speed = speedSummaryFor(s.id)
    const speedError = speedErrorFor(s.id)
    const speedLoading = speedMatches(s.id) && getSpeedState().status === "loading"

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
      ui.button({ text: T(isExporting() ? "export.loading" : "export.copy"), size: "small", variant: "outline",
        disabled: isExporting(), onPress: view.Handler(() => { void copyConversation(s) }) }),
      turnDetails(view, s, turns),
      branchList(view, s, branches, vcs, worktrees, status, diff),
      card(T("session.modelTitle"), [
        statRow(T("model.name"), (info && info.modelName) || modelId || "—"),
        statRow(T("model.provider"), (info && info.providerName) || s.usageProviderId || s.providerId || "—"),
        statRow(T("model.context"), limit > 0 ? fmtTokens(limit) : "—"),
        statRow(T("model.output"), info && info.outputLimit ? fmtTokens(info.outputLimit) : "—"),
      ]),
    ])
  }
  let openProject: string | null = null
  let overviewMetric: "cost" | "tokens" = "cost"

  async function saveReport(name: string, content: string): Promise<void> {
    if (!Workspace || typeof Workspace.SaveDownloadAsync !== "function") {
      Toast.Error(T("report.failed"))
      return
    }
    try {
      const result = await Workspace.SaveDownloadAsync(name, content)
      if (result && !result.error) Toast.Success(T("report.saved", { path: result.path || name }))
      else Toast.Error(result && result.error ? result.error : T("report.failed"))
    } catch {
      Toast.Error(T("report.failed"))
    }
  }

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
  function overviewTab(view: View, projects?: Resource<ProjectInfo[]>): UiNode {
    const overview = currentOverview()
    const summary = buildSummary()
    const daily = liveDailyCosts()
    ensureDailyHistory()
    const useTokens = overviewMetric === "tokens"
    const hasHistory = !!(daily && daily.history && daily.values.length > 0)
    const chart = hasHistory
      ? { labels: daily!.labels, values: useTokens ? daily!.tokens : daily!.values }
      : useTokens ? { labels: [], values: [] } : summary.daily
    const weekCompare = (() => {
      if (!hasHistory) return null
      const series = useTokens ? daily!.tokens : daily!.values
      if (series.length < 14) return null
      let prev = 0
      let now = 0
      for (let i = 0; i < 7; i++) {
        prev += series[i] || 0
        now += series[7 + i] || 0
      }
      if (prev <= 0 && now <= 0) return null
      const delta = prev > 0 ? Math.round(((now - prev) / prev) * 100) : 100
      const fmt = useTokens ? fmtTokens : fmtCost
      return { now: fmt(now), prev: fmt(prev), delta: (delta > 0 ? "+" : "") + delta + "%" }
    })()
    const reportLabels = {
      title: T("report.title"), generated: T("report.generated"), total: T("report.total"),
      sessions: T("overview.sessions"), cost: T("overview.totalCost"), tokens: T("overview.totalTokens"),
      cache: T("overview.cacheHit"), byModel: T("overview.byModel"), byProvider: T("overview.byProvider"),
      byAgent: T("overview.byAgent"), byProject: T("overview.byProject"), daily: T("report.daily"),
      day: T("report.day"), name: T("report.name"),
    }
    const stamp = String(dayIndex(System.Now(), System.UtcOffset(System.Now())))
    const todayCost = daily && daily.today ? daily.today.cost : todaySummary()?.cost
    const todayStats = wb.range === "today" && daily && daily.today ? daily.today : null
    const totals = todayStats
      ? { cost: todayStats.cost, usage: todayStats.usage, cacheHit: cacheHitRate(todayStats.usage), count: todayStats.sessions }
      : { cost: summary.cost, usage: summary.usage, cacheHit: summary.cacheHit, count: summary.count }
    const now = System.Now()
    const todayIdx = dayIndex(now, System.UtcOffset(now))
    const todayModelRows: Summary["models"] = todayStats ? todayStats.models.map((m) => {
      const sessions = overview.sessions.filter((s) => {
        if (s.parentID || s.model?.providerID !== m.providerID || s.model?.id !== m.modelID) return false
        const at = s.time && (s.time.updated || s.time.created)
        return !!at && dayIndex(at, System.UtcOffset(at)) === todayIdx
      }).length
      return { key: m.providerID + "/" + m.modelID, name: modelName(m.providerID, m.modelID), sessions, cost: m.cost, usage: m.usage, cacheHit: cacheHitRate(m.usage) }
    }).sort((a, b) => b.cost - a.cost) : []
    const exportReport = (kind: "csv" | "md") => {
      const name = "workbench-" + wb.range + "-" + stamp + "." + kind
      const report = {
        ...summary,
        ...totals,
        models: todayStats ? todayModelRows : summary.models,
        providers: todayStats ? [] : summary.providers,
        agents: todayStats ? [] : summary.agents,
        projects: todayStats ? [] : summary.projects,
        daily: hasHistory && daily ? { labels: daily.labels, values: daily.values } : summary.daily,
      }
      const content = kind === "csv"
        ? summaryCsv(report)
        : summaryMarkdown(report, reportLabels, T("range." + wb.range), new Date(System.Now()).toLocaleString(I18n.Locale().id))
      void saveReport(name, content)
    }
    const rowsFor = (list: Summary["models"] | Summary["providers"]) => list.slice(0, 10).map((m) => ({
      key: m.key,
      name: m.name,
      sessions: String(m.sessions),
      cost: fmtCost(m.cost),
      tokens: fmtTokens(totalTokens(m.usage)),
      cache: fmtPct(m.cacheHit),
    }))
    const sourceColumns = (title: string) => [
      { key: "name", title },
      { key: "sessions", title: T("table.sessions"), width: 52, align: "end" as const, mono: true },
      { key: "cost", title: T("table.cost"), width: 76, align: "end" as const, mono: true },
      { key: "tokens", title: T("table.tokens"), width: 64, align: "end" as const, mono: true },
      { key: "cache", title: T("table.cache"), width: 62, align: "end" as const, mono: true },
    ]
    const sourceCard = (titleKey: string, columnKey: string, list: Summary["providers"]) => list.length > 0 ? card(T(titleKey), [
      ui.table({
        columns: sourceColumns(T(columnKey)),
        rows: rowsFor(list),
        rowKey: "key",
        compact: true,
      }),
    ]) : null
    const rows = rowsFor(todayStats ? todayModelRows : summary.models)
    return ui.col({ w: "full", gap: 10 }, [
      historySearchCard(view, summary.count, () => buildSummary(overview.sessions.length).recent),
      ui.segmented({
        items: RANGES.map((r) => ({ id: r, label: T("range." + r) })),
        value: wb.range,
        showLabels: true,
        onChange: view.Handler((ev) => {
          const v = ev.value
          if (v === "today" || v === "7d" || v === "30d" || v === "all") {
            wb.range = v
            clearHistorySearch()
            changed.Fire()
          }
        }),
      }),
      ui.row({ w: "full", gap: 6, wrap: true, align: "center" }, [
        ui.button({
          text: T("report.exportCsv"), size: "small", variant: "outline",
          onPress: view.Handler(() => exportReport("csv")),
        }),
        ui.button({
          text: T("report.exportMarkdown"), size: "small", variant: "outline",
          onPress: view.Handler(() => exportReport("md")),
        }),
      ]),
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
        tile(T("overview.todayCost"), todayCost == null ? "—" : fmtCost(todayCost), "accent"),
        tile(T("overview.totalCost"), fmtCost(totals.cost)),
        tile(T("overview.totalTokens"), fmtTokens(totalTokens(totals.usage))),
        tile(T("overview.cacheHit"), fmtPct(totals.cacheHit), cacheTone(totals.cacheHit)),
        tile(T("overview.sessions"), I18n.Number(totals.count)),
      ]),
      card(T("overview.cacheRing"), [
        ui.row({ w: "full", gap: 10, align: "center" }, [
          ui.progressCircle({
            percentage: Math.min(100, Math.round(totals.cacheHit * 100)),
            size: 44,
            strokeWidth: 5,
            appearance: "indicator",
            progress: cacheTone(totals.cacheHit),
          }),
          ui.col({ gap: 2 }, [
            ui.text(fmtPct(totals.cacheHit), { size: 18, weight: "semibold", color: cacheTone(totals.cacheHit), tabular: true }),
            ui.text(T("overview.cacheRingHint"), { size: 11, color: "text-weak", wrap: true }),
          ]),
        ]),
      ]),
      card(useTokens ? T("overview.chartTitleTokens") : T("overview.chartTitle"), [
        ui.segmented({
          items: [
            { id: "cost", label: T("overview.metricCost") },
            { id: "tokens", label: T("overview.metricTokens") },
          ],
          value: overviewMetric,
          showLabels: true,
          onChange: view.Handler((ev) => {
            if (ev.value !== "cost" && ev.value !== "tokens") return
            overviewMetric = ev.value
            changed.Fire()
          }),
        }),
        chart.values.some((v) => v > 0)
          ? ui.chart({
              kind: "bar",
              w: "full",
              labels: chart.labels,
              series: [{ name: T(useTokens ? "table.tokens" : "table.cost"), values: chart.values, color: "accent" }],
              height: 110,
            })
          : ui.text(T(useTokens ? "overview.noTokens" : "overview.noCost"), { size: 12, color: "text-weaker" }),
        weekCompare
          ? ui.text(T("overview.compare", weekCompare), { size: 11, color: "text-weak", wrap: true })
          : null,
      ]),
      todayStats ? null : projectUsage(view, summary, projects),
      (todayStats ? todayModelRows.length > 0 : summary.models.length > 0)
        ? card(T("overview.byModel"), [
            ui.table({
              columns: sourceColumns(T("table.model")),
              rows,
              rowKey: "key",
              compact: true,
            }),
          ])
        : null,
      todayStats ? null : sourceCard("overview.byProvider", "table.provider", summary.providers),
      todayStats ? null : sourceCard("overview.byAgent", "table.agent", summary.agents),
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
    const dailyCosts = getDailyCosts()
    return [
      "p1",
      Servers.Current(),
      sessionId,
      wb.activeTab,
      wb.range,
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
      dailyCosts.status,
      dailyCosts.key,
      dailyCosts.loadedAt,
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
    const quota = wb.activeTab === "overview"
      ? usageQuota(props.directory, Servers.Current() ?? undefined)
      : undefined
    const session = Sessions.Get(props.sessionId)
    const turns = session && wb.activeTab === "session" ? recentTurns(session) : undefined
    const gitSession = session?.directory && wb.activeTab === "session" && isBranchListOpen() ? session : undefined
    const branches = gitSession && gitResource<{ data?: string[] }>(gitSession, "/api/vcs/branch")
    const vcs = gitSession && gitResource<VcsInfo>(gitSession, "/api/vcs")
    const worktrees = gitSession?.projectId && gitSession.projectId !== "global"
      ? Server.Resource<ProjectWorktrees>("/api/worktree?projectID=" + encodeURIComponent(gitSession.projectId), gitSession.version, { server: gitSession.serverId })
      : undefined
    const fileList = gitSession ? gitResource<{ data?: GitFile[] }>(gitSession, "/api/vcs/status", gitWorkVersion(gitSession)) : undefined
    const diff = gitSession && getDiffRequestedFor() === gitSession.id
      ? gitResource<{ data?: FileDiff[] }>(gitSession, "/api/vcs/diff", gitWorkVersion(gitSession))
      : undefined
    const projects = wb.activeTab === "overview" && overview.sessions.length
      ? Server.Resource<ProjectInfo[]>("/api/project", overview.loadedAt, { server: Servers.Current() ?? undefined })
      : undefined
    const activityVersion = wb.activeTab === "activity" ? JSON.stringify(Sessions.List().map((s) => [s.serverId, s.id, s.version])) : ""
    return view.Memo("workbench-panel", [panelVersion(props.sessionId), quota?.generation, turns?.generation, projects?.generation,
      branches?.generation, vcs?.generation, worktrees?.generation, fileList?.generation, diff?.generation, activityVersion].join("|"), () => {
      const tab = wb.activeTab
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
                wb.activeTab = v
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
          : tab === "overview" ? ui.col({ w: "full", gap: 10 }, [overviewTab(view, projects), quotaCard(quota)]) : sessionTab(view, props, turns, branches, vcs, worktrees, fileList, diff),
      ])
    })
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
  return { renderPanel, forkBefore }
}

export type Panel = ReturnType<typeof createPanel>
