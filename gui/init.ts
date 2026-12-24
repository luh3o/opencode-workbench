import plugin from "@opencode/plugin"
import { createWorkbench } from "./workbench.ts"
import { createOverview } from "./overview.ts"
import { createSpeed } from "./speed.ts"
import { createSearch } from "./search.ts"
import { createTurns } from "./turns.ts"
import { createGit } from "./git.ts"
import { createSettings } from "./settings.ts"
import { createPanel } from "./panel.ts"
import { createSlots } from "./slots.ts"
import { registerThemes } from "./themes.ts"

export default plugin.defineWindow((ctx) => {
  const wb = createWorkbench(ctx)
  const { Server, Servers, Sessions, Models, Layout, I18n, App, Notifications } = ctx.services
  const {
    changed, T, modelName, activityKey, failures, liveFailureMessages, failureKey,
    pillOn, footerOn, speedOn, beamOn, beamPalette, beamSpeed, beamThickness, beamTarget, beamStyle,
    lightMode, notifyDone, budgetDaily, budgetMonthly,
    bgImage, bgOpacity,
  } = wb

  const overviewHooks: { syncSpeed?: (force: boolean) => void } = {}
  const overview = createOverview(wb, overviewHooks)
  const speed = createSpeed(wb, { overviews: overview.overviews })
  overviewHooks.syncSpeed = speed.syncSpeed
  const search = createSearch(wb)
  const turns = createTurns(wb, { jumpToMessage: search.jumpToMessage })
  const gitHooks: { onBranchUpdated?: () => void } = {}
  const git = createGit(wb, gitHooks)
  const settings = createSettings(wb)
  const panel = createPanel(wb, { overview, speed, search, turns, git })
  const slots = createSlots(wb, { overview, speed, git, turns })
  gitHooks.onBranchUpdated = () => slots.workspaceSlot.Refresh()

  for (const type of overview.activityEvents) Server.OnEvent(type, { allServers: true }).Connect((ev) => {
    const id = ev.data?.sessionID
    if (id && type === "session.execution.succeeded") {
      const completed = { id, serverId: ev.serverId, title: Sessions.Get(id, ev.serverId)?.title || id }
      const key = activityKey(completed)
      const routed = Sessions.Routed()
      if (!routed || activityKey(routed) !== key) {
        const alreadyUnread = overview.unreadCompletions.has(key)
        overview.unreadCompletions.delete(key)
        overview.unreadCompletions.set(key, completed)
        overview.syncUnreadBadge()
        changed.Fire()
        if (!alreadyUnread && notifyDone.Get() && Notifications && typeof Notifications.Notify === "function") {
          try {
            Notifications.Notify({
              id: "workbench-done:" + key,
              title: T("notify.title"),
              body: T("notify.body", { title: completed.title }),
              sessionId: id,
              server: ev.serverId,
              variant: "default",
              sound: true,
            })
          } catch {
            // Notifications are best-effort; a host without them must not break the event handler.
          }
        }
      }
    }
    if (type === "session.deleted" && id) {
      overview.noteDeleted(ev.serverId, id)
      if (overview.unreadCompletions.delete(activityKey({ id, serverId: ev.serverId }))) {
        overview.syncUnreadBadge()
        changed.Fire()
      }
    }
    if (ev.serverId === Servers.Current()) {
      const change = type === "session.deleted" ? "deleted" : type === "session.created" && id ? "created" : "changed"
      overview.onActivity(id ?? "", change)
    }
  })
  for (const type of ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]) {
    Server.OnEvent(type, { allServers: true }).Connect((ev: any) => {
      const id = ev && ev.data && ev.data.sessionID
      if (id && id === speed.routedSessionId() && ev.serverId === wb.sessionServer(id)) speed.syncSpeed(true)
    })
  }
  Server.OnEvent<{ sessionID: string; error?: { message?: string } }>("session.execution.failed", { allServers: true }).Connect((ev) => {
    if (!ev.data?.sessionID) return
    const session = Sessions.Get(ev.data.sessionID, ev.serverId)
    const failure = {
      sessionId: ev.data.sessionID,
      serverId: ev.serverId,
      time: wb.System.Now(),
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
    if (wb.activeTab === "activity") changed.Fire()
  })
  Sessions.Changed.Connect((session) => {
    if (session?.busy && overview.unreadCompletions.delete(activityKey(session))) {
      overview.syncUnreadBadge()
      changed.Fire()
    }
    if (session?.serverId === Servers.Current()) overview.onActivity(session.id)
  })
  Servers.Changed.Connect(overview.syncOverviewServer)
  Sessions.RoutedChanged.Connect(() => {
    const routed = Sessions.Routed()
    if (routed && overview.unreadCompletions.delete(activityKey(routed))) overview.syncUnreadBadge()
    overview.syncOverviewServer()
    wb.syncBeam()
    changed.Fire()
    speed.syncSpeed(true)
  })
  Sessions.Changed.Connect(() => {
    wb.syncBeam()
    if (wb.activeTab === "activity") changed.Fire()
  })
  beamOn.Changed.Connect(() => {
    if (!beamOn.Get() && wb.beam.preview) {
      wb.setBeamPreview(false)
      return
    }
    wb.syncBeam()
    changed.Fire()
  })
  for (const store of [beamPalette, beamSpeed, beamThickness, beamTarget, beamStyle]) {
    store.Changed.Connect(() => {
      wb.syncBeam()
      changed.Fire()
    })
  }
  lightMode.Changed.Connect(() => {
    if (lightMode.Get() && wb.beam.preview) wb.setBeamPreview(false)
    wb.syncBeam()
    wb.invalidateBgImage()
    changed.Fire()
  })
  for (const store of [notifyDone, budgetDaily, budgetMonthly]) store.Changed.Connect(() => changed.Fire())
  bgImage.Changed.Connect(() => changed.Fire())
  bgOpacity.Changed.Connect(() => changed.Fire())
  if (App && App.ReducedMotionChanged) {
    App.ReducedMotionChanged.Connect(() => {
      wb.syncBeam()
      wb.settingsChanged.Fire()
      changed.Fire()
    })
  }
  wb.syncBeam()
  pillOn.Changed.Connect(() => changed.Fire())
  footerOn.Changed.Connect(() => changed.Fire())
  speedOn.Changed.Connect(() => {
    changed.Fire()
    if (speedOn.Get()) speed.syncSpeed(true)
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
        render: (view, props) => panel.renderPanel(view, props),
      }),
      ctx.AddMenuItem({
        id: "fork-before",
        title: T("fork.before"),
        menu: "session.message",
        when: (_id, context) => !!context?.sessionId,
        run: (id, context) => { if (context?.sessionId) void panel.forkBefore(id, context.sessionId) },
      }),
      ctx.AddSettingsPage({
        id: "workbench",
        title: T("settings.title"),
        description: T("settings.description"),
        icon: "sliders",
        entries: settings.entries(),
        render: (view) => settings.render(view),
        renderActions: (view) => settings.renderActions(view),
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
        render: (view, props) => slots.contextPopover(view, props),
      }),
      ctx.AddPopover<{ sessionId?: string }>({
        id: "speed",
        title: T("speed.title"),
        width: 300,
        render: (view, props) => speed.speedPopover(view, props),
      }),
      ctx.AddPopover({ id: "quick-overview", title: T("quick.title"), width: 300, render: slots.quickOverview }),
    )
  }
  registerStatic()
  I18n.Changed.Connect(() => {
    changed.Fire()
    registerStatic()
  })
  Models.Changed.Connect(() => changed.Fire())
  Server.Connected.Connect(() => {
    if (Server.IsLive()) {
      overview.loadOverview()
      speed.syncSpeed(true)
    }
  })
  overview.loadOverview()
  speed.syncSpeed(true)
  registerThemes(ctx)
})
