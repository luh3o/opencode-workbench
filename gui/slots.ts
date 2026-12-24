import ui from "@opencode/ui"
import type { Workbench } from "./workbench.ts"
import { BG_DEFAULT_OPACITY, BG_OPACITY_MAX, BG_OPACITY_MIN, bgImageMaxSize, isBgImageRef } from "./workbench.ts"
import type { Overview } from "./overview.ts"
import type { Speed } from "./speed.ts"
import type { Git } from "./git.ts"
import type { VcsInfo } from "./git.ts"
import type { Turns } from "./turns.ts"
import {
  budgetState,
  cacheHitRate,
  fmtCost,
  fmtPct,
  fmtSpeed,
  fmtTokens,
  latestTaskProgress,
  speedTone,
  toUsage,
  totalTokens,
} from "./stats.ts"

export function createSlots(wb: Workbench, deps: { overview: Overview; speed: Speed; git: Git; turns: Turns }) {
  const { Sessions, Layout, Popover, I18n, Images } = wb.ctx.services
  const {
    changed, dataChanged, T, statRow, statChip, popoverCard, sessionServer, contextInfo, contextStats, toneFor,
    usageQuota, quotaWindows, quotaText, pillOn, footerOn, speedOn, summaryCards, bgImage, bgOpacity, resolveBgImage, bgImageLoadVersion,
    budgetDaily, budgetMonthly, lightMode,
  } = wb
  const { currentOverview, loadOverview, overviews, buildSummary, todaySummary, liveDailyCosts, monthlyCost, unreadCompletions } = deps.overview
  const { speedSummaryFor, speedErrorFor } = deps.speed
  const { gitResource } = deps.git
  const { recentTurns } = deps.turns
  function quickOverview(view: View): UiNode {
    const overview = currentOverview()
    const summary = buildSummary()
    const today = wb.range === "today" ? liveDailyCosts()?.today ?? todaySummary() : null
    const sessions = Sessions.List()
    const waiting = sessions.filter((s) => s.status === "waiting-permission" || s.status === "waiting-question").length
    const running = sessions.filter((s) => s.status === "busy" || (s.status == null && s.busy)).length
    const open = (tab: "overview" | "activity") => {
      Popover.Close()
      wb.activeTab = tab
      changed.Fire()
      Layout.OpenPanel("usage")
    }
    return popoverCard([
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(T("quick.title"), { size: 14, weight: "semibold", color: "text-strong" }),
        ui.text(T("range." + wb.range), { size: 11, color: "text-weak" }),
      ]),
      overview.loadedAt ? ui.col({ w: "full", gap: 4 }, [
        statRow(T("turn.cost"), fmtCost(today ? today.cost : summary.cost)),
        statRow(T("overview.totalTokens"), fmtTokens(today ? today.tokens : totalTokens(summary.usage))),
        statRow(T("overview.sessions"), I18n.Number(today ? today.sessions : summary.count)),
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
      const { u, info, modelId, limit, used, ratio } = contextStats(session)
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
  wb.ctx.AddSlot({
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
  wb.ctx.AddSlot({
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
  const workspaceSlot = wb.ctx.AddSlot({
    id: "composer-workspace-progress",
    at: "composer.before",
    render: (_view, props) => {
      changed.Version()
      dataChanged.Version()
      if (!props.sessionId) return null
      const session = Sessions.Get(props.sessionId)
      if (!session) return null
      const directory = session.directory
      const vcs = directory ? gitResource<VcsInfo>(session, "/api/vcs") : undefined
      const branch = vcs?.json?.data?.branch?.current
      const messages = recentTurns(session).json?.data
      const progress = Array.isArray(messages) ? latestTaskProgress(messages) : null
      const activeProgress = progress && progress.done < progress.total ? progress : null
      const go = usageQuota(directory, session.serverId).json?.data?.go
      const warning = go && quotaWindows.filter((key) => go[key]?.limited || go[key]?.percent >= 90)
        .sort((a, b) => Number(go[b].limited) - Number(go[a].limited) || go[b].percent - go[a].percent)[0]
      const budgetChips: UiNode[] = []
      const addBudget = (id: string, spent: number | null, limit: number) => {
        if (limit <= 0) return
        const label = T("budget." + id)
        if (spent === null) {
          budgetChips.push(ui.text(T("budget.unavailable", { label }), { key: "budget-" + id, size: 11, color: "text-weak" }))
          return
        }
        const state = budgetState(spent, limit)
        if (!state || state.level === "ok") return
        const color = state.level === "over" ? "status-danger" : "status-warning"
        budgetChips.push(ui.row({ key: "budget-" + id, gap: 5, align: "center", px: 8, py: 3, radius: 8, fill: "surface-1", border: "border-weak", borderWidth: 1 }, [
          ui.icon("alert", { size: 12, color }),
          ui.text(T("budget.line", { label, percent: fmtPct(state.ratio), spent: fmtCost(spent), limit: fmtCost(limit) }),
            { size: 11, color, wrap: true }),
        ]))
      }
      addBudget("day", liveDailyCosts()?.today?.cost ?? todaySummary()?.cost ?? null, budgetDaily.Get())
      const monthLimit = budgetMonthly.Get()
      if (monthLimit > 0) addBudget("month", monthlyCost(), monthLimit)
      if (!directory && !activeProgress && !warning && !budgetChips.length) return null
      const pill = { gap: 5, align: "center" as const, px: 8, py: 3, radius: 8, fill: "surface-1" as const, border: "border-weak" as const, borderWidth: 1 }
      return ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
        directory ? ui.row({ key: "workspace", ...pill }, [
          ui.icon("folder", { size: 12, color: "text-weak" }),
          ui.text(directory, { size: 11, color: "text-weak", truncate: true, help: directory }),
          branch ? ui.row({ gap: 4, align: "center" }, [
            ui.icon("branch", { size: 12, color: "text-weak" }),
            ui.text(branch, { size: 11, color: "text-weak", truncate: true }),
          ]) : null,
        ]) : null,
        activeProgress ? ui.row({ key: "progress", ...pill }, [
          ui.icon("checklist", { size: 12, color: "text-weak" }),
          ui.text(T("composer.progress", activeProgress) + (activeProgress.current ? " · " + activeProgress.current : ""),
            { size: 11, color: "text-weak", wrap: true }),
        ]) : null,
        go && warning ? ui.row({ key: "quota", ...pill }, [
          ui.icon("alert", { size: 12, color: "status-warning" }),
          ui.text([T("quota.title"), T("quota." + warning), quotaText(go[warning])].join(" · "),
            { size: 11, color: "status-warning", wrap: true }),
        ]) : null,
        ...budgetChips,
      ])
    },
  })
  wb.ctx.AddSlot({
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
  wb.ctx.AddSlot({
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
  wb.ctx.AddSlot({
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
        const rate = cacheHitRate(u)
        const chips: UiNode[] = [
          statChip("in", T("footer.in", { value: fmtTokens(u.input + u.cacheRead + u.cacheWrite) }), "status-info"),
          statChip("out", T("footer.out", { value: fmtTokens(u.output) }), "status-success"),
        ]
        if (u.reasoning > 0) chips.push(statChip("reasoning", T("footer.reasoning", { value: fmtTokens(u.reasoning) }), "text-weak"))
        if (u.cacheRead > 0 || u.cacheWrite > 0) chips.push(statChip("cache", T("footer.cache", { value: fmtPct(rate) }), rate >= 0.5 ? "status-success" : "status-warning"))
        if (props.cost > 0) chips.push(statChip("cost", fmtCost(props.cost), "status-warning"))
        if (props.steps > 0) chips.push(statChip("steps", T("footer.steps", { count: props.steps }), "text-weak"))
        return ui.row({ w: "full", pt: 2, gap: 4, align: "center", wrap: true }, [
          ui.icon("window-analytics", { size: 11, color: "text-weaker" }),
          ...chips,
        ])
      })
    },
  })
  wb.ctx.AddSlot({
    id: "sidebar-today",
    at: "sidebar.footer",
    render: (view) => {
      changed.Version()
      dataChanged.Version()
      if (!summaryCards.Get()) return null
      const today = todaySummary()
      if (!today) return null
      return ui.col(
        {
          key: "workbench-today",
          w: "full",
          gap: 4,
          pad: 8,
          radius: 10,
          fill: "surface-1",
          border: "border-weak",
          borderWidth: 1,
          hover: "surface-hover",
          cursor: "pointer",
          role: "button",
          label: T("today.title"),
          onPress: view.Handler(() => {
            wb.activeTab = "overview"
            changed.Fire()
            Layout.OpenPanel("usage")
          }),
        },
        [
          ui.row({ w: "full", gap: 6, align: "center" }, [
            ui.icon("window-analytics", { size: 12, color: "text-weak" }),
            ui.text(T("today.title"), { size: 12, weight: "semibold", color: "text-strong" }),
          ]),
          statRow(T("today.cost"), fmtCost(today.cost)),
          statRow(T("today.tokens"), fmtTokens(today.tokens)),
          statRow(T("today.sessions"), I18n.Number(today.sessions)),
        ],
      )
    },
  })

  wb.ctx.AddSlot({
    id: "window-bg-image",
    at: "window.overlay",
    render: () => {
      if (!Images) return null
      const src = bgImage.Get().trim()
      if (!src) return null
      bgImageLoadVersion()
      const opacity = Math.min(BG_OPACITY_MAX, Math.max(BG_OPACITY_MIN, Number(bgOpacity.Get()) || BG_DEFAULT_OPACITY)) / 100
      const maxSize = bgImageMaxSize(lightMode.Get())
      let image = null
      if (isBgImageRef(src)) {
        image = resolveBgImage(src)
        if (!image) return null
      } else {
        const isUrl = /^(?:https?:|data:image\/|\/)/i.test(src)
        try {
          let workspaceImage = null
          try {
            const candidate = !isUrl && Images.LoadWorkspace ? Images.LoadWorkspace(src, { maxSize }) : null
            if (candidate && !(Images.State && Images.State(candidate).status === "failed")) workspaceImage = candidate
          } catch {
            workspaceImage = null
          }
          image = workspaceImage || Images.Load(src, { maxSize })
        } catch {
          return null
        }
      }
      if (!image || (Images.State && Images.State(image).status === "failed")) return null
      return ui.box({ key: "workbench-bg", w: "full", h: "full", pin: { left: 0, top: 0 }, opacity }, [
        ui.image({ image, w: "full", h: "full", fit: "cover", label: T("background.label") }),
      ])
    },
  })
  return { workspaceSlot, quickOverview, contextPopover }
}

export type Slots = ReturnType<typeof createSlots>
