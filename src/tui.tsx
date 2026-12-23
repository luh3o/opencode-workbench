/** @jsxImportSource @opentui/solid */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { For, Show, createMemo, createSignal, onCleanup } from "solid-js"
import {
  cacheHitRate,
  contextUsed,
  dailyCost,
  fmtCost,
  fmtPct,
  fmtSpeed,
  fmtTokens,
  summarize,
  summarizeSpeed,
  toUsage,
  totalTokens,
} from "../gui/stats.ts"
import type { Range, RawSession } from "../gui/stats.ts"

type Ctx = ReturnType<typeof usePlugin>

const RANGES: Range[] = ["today", "7d", "30d", "all"]
const SPARK = "▁▂▃▄▅▆▇█"

function rangeLabel(range: Range): string {
  return range === "today" ? "hôm nay" : range === "7d" ? "7 ngày" : range === "30d" ? "30 ngày" : "tất cả"
}

function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + "…" : text
}

type SessionMessage = ReturnType<Ctx["data"]["session"]["message"]["list"]>[number]

function modelLimit(context: Ctx, ref: Extract<SessionMessage, { type: "assistant" }>["model"] | undefined): number {
  if (!ref) return 0
  const models = context.data.location.model.list() || []
  const found = models.find((m) => m.providerID === ref.providerID && (m.modelID === ref.id || m.id === ref.id))
  return found && found.limit && found.limit.context ? found.limit.context : 0
}

function lastStepWithTokens(messages: SessionMessage[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.type === "assistant" && message.tokens) return message
  }
  return null
}

function onSessionEvents(context: Ctx, bump: () => void): void {
  const offs = [
    context.data.on("session.created", bump),
    context.data.on("session.deleted", bump),
    context.data.on("session.renamed", bump),
    context.data.on("session.usage.updated", bump),
    context.data.on("session.execution.succeeded", bump),
    context.data.on("session.execution.failed", bump),
    context.data.on("session.execution.interrupted", bump),
  ]
  onCleanup(() => {
    for (const off of offs) off()
  })
}

function toneColor(theme: Ctx["theme"], ratio: number) {
  if (ratio >= 0.9) return theme.text.feedback.error.base
  if (ratio >= 0.75) return theme.text.feedback.warning.base
  return theme.text.feedback.success.base
}

function Pill(props: { sessionID: string }) {
  const context = usePlugin()
  const theme = context.theme
  const [rev, setRev] = createSignal(0)
  onSessionEvents(context, () => setRev((value) => value + 1))
  const state = createMemo(() => {
    rev()
    const session = context.data.session.get(props.sessionID)
    if (!session) return null
    const messages = context.data.session.message.list(props.sessionID) || []
    const step = lastStepWithTokens(messages)
    const usage = step ? toUsage(step.tokens) : null
    const speed = summarizeSpeed(messages)
    const limit = modelLimit(context, step?.model)
    const used = usage ? contextUsed(usage) : 0
    const ratio = limit > 0 ? used / limit : 0
    const cost = session.cost || 0
    if (!usage && cost <= 0) return null
    const parts: string[] = []
    if (limit > 0) parts.push(`ctx ${fmtPct(ratio)}`)
    else if (usage) parts.push(`ctx ${fmtTokens(used)}`)
    if (usage) parts.push(`cache ${fmtPct(cacheHitRate(usage))}`)
    if (speed.latestTps != null) parts.push(fmtSpeed(speed.latestTps))
    parts.push(fmtCost(cost))
    return { ratio, text: parts.join(" · ") }
  })
  return (
    <Show when={state()}>
      {(view: () => { ratio: number; text: string }) => (
        <box flexDirection="row" gap={1}>
          <text fg={view().ratio >= 0.75 ? toneColor(theme, view().ratio) : theme.text.muted}>{view().text}</text>
          <Show when={view().ratio >= 0.75}>
            <text fg={theme.text.faint}>· sắp đầy ngữ cảnh</text>
          </Show>
        </box>
      )}
    </Show>
  )
}

function utcOffset(at: number): number {
  return -new Date(at).getTimezoneOffset() * 60
}

function TodayCost() {
  const context = usePlugin()
  const theme = context.theme
  const [rev, setRev] = createSignal(0)
  onSessionEvents(context, () => setRev((value) => value + 1))
  const total = createMemo(() => {
    rev()
    const now = Date.now()
    const sessions = context.data.session.list() as unknown as RawSession[]
    return dailyCost(sessions, 1, now, utcOffset).values[0] || 0
  })
  return (
    <Show when={total() > 0}>
      <text fg={theme.text.muted}>Chi phí phiên hoạt động hôm nay {fmtCost(total())}</text>
    </Show>
  )
}

function Metric(props: { label: string; value: string; strong?: boolean }) {
  const context = usePlugin()
  const theme = context.theme
  return (
    <box flexDirection="row" gap={1}>
      <text fg={theme.text.muted}>{props.label}</text>
      <text fg={props.strong ? theme.text.base : theme.text.muted}>{props.value}</text>
    </box>
  )
}

function UsagePage(props: { range: Range; onCycle: () => void }) {
  const context = usePlugin()
  const theme = context.theme
  const [rev, setRev] = createSignal(0)
  const bump = () => setRev((value) => value + 1)
  onSessionEvents(context, bump)
  context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        bind: "r",
        title: "Workbench: Đổi khoảng thống kê",
        group: "Workbench",
        run: () => props.onCycle(),
      },
    ],
  }))

  const summary = createMemo(() => {
    rev()
    const now = Date.now()
    const sessions = context.data.session.list() as unknown as RawSession[]
    const models = context.data.location.model.list() || []
    return summarize(sessions, {
      range: props.range,
      now,
      utcOffset,
      recentLimit: 6,
      resolveModel: (providerId: string, modelId: string) => {
        const found = models.find((m) => m.providerID === providerId && (m.modelID === modelId || m.id === modelId))
        return found ? found.name : undefined
      },
    })
  })

  const spark = createMemo(() => {
    const values = summary().daily.values
    const max = Math.max(1e-9, ...values)
    return values
      .map((value) => (value > 0 ? SPARK[Math.min(SPARK.length - 1, Math.floor((value / max) * (SPARK.length - 1)))] : " "))
      .join("")
  })

  const chartMax = createMemo(() => Math.max(0, ...summary().daily.values))

  const todayCost = createMemo(() => {
    rev()
    const sessions = context.data.session.list() as unknown as RawSession[]
    return dailyCost(sessions, 1, Date.now(), utcOffset).values[0] || 0
  })

  const activeSessions = createMemo(() => {
    rev()
    const sessions = context.data.session.list() as any[]
    return sessions.filter((session) =>
      session.status === "waiting-permission" || session.status === "waiting-question"
      || session.status === "busy" || session.busy === true)
  })

  return (
    <box flexDirection="column" padding={1} gap={1}>
      <box flexDirection="row" gap={2}>
        <text fg={theme.text.base}>Workbench · Thống kê</text>
        <box flexDirection="row" gap={1}>
          <For each={RANGES}>
            {(range) => (
              <text fg={range === props.range ? theme.text.base : theme.text.faint}>
                {range === props.range ? `[${rangeLabel(range)}]` : rangeLabel(range)}
              </text>
            )}
          </For>
        </box>
      </box>

      <box flexDirection="row" gap={3} flexWrap="wrap">
        <Metric label="Chi phí" value={fmtCost(summary().cost)} strong />
        <Metric label="Hôm nay" value={fmtCost(todayCost())} />
        <Metric label="Token" value={fmtTokens(totalTokens(summary().usage))} />
        <Metric label="Cache" value={fmtPct(summary().cacheHit)} />
        <Metric label="Phiên" value={String(summary().count)} />
      </box>

      <box flexDirection="row" gap={3} flexWrap="wrap">
        <Metric label="Đầu vào" value={fmtTokens(summary().usage.input)} />
        <Metric label="Đầu ra" value={fmtTokens(summary().usage.output)} />
        <Metric label="Suy luận" value={fmtTokens(summary().usage.reasoning)} />
        <Metric label="Cache đọc" value={fmtTokens(summary().usage.cacheRead)} />
        <Metric label="Cache ghi" value={fmtTokens(summary().usage.cacheWrite)} />
      </box>

      <text fg={theme.text.muted}>Phiên đang xử lý hoặc chờ bạn</text>
      <Show when={activeSessions().length > 0} fallback={<text fg={theme.text.faint}>Không có phiên nào đang chạy hoặc chờ phản hồi.</text>}>
        <For each={activeSessions()}>
          {(session) => (
            <box flexDirection="row" gap={2}>
              <text fg={theme.text.base}>{cut(session.title || session.id, 44)}</text>
              <text fg={theme.text.muted}>
                {session.status === "waiting-permission" ? "Chờ cấp quyền"
                  : session.status === "waiting-question" ? "Chờ trả lời" : "Đang xử lý"}
              </text>
            </box>
          )}
        </For>
      </Show>

      <box flexDirection="column">
        <text fg={theme.text.muted}>Chi phí 14 ngày gần nhất (theo ngày hoạt động cuối, ngoài bộ lọc)</text>
        <box flexDirection="row" gap={1}>
          <text fg={theme.text.feedback.info.base}>{spark()}</text>
          <text fg={theme.text.faint}>(cao nhất {fmtCost(chartMax())}/ngày)</text>
        </box>
      </box>

      <text fg={theme.text.faint}>Tổng và bộ lọc tính theo phiên có hoạt động trong khoảng; biểu đồ xếp phiên vào ngày hoạt động cuối.</text>

      <text fg={theme.text.muted}>Phiên theo mô hình đang chọn</text>
      <Show when={summary().models.length > 0} fallback={<text fg={theme.text.faint}>Chưa có dữ liệu.</text>}>
        <For each={summary().models.slice(0, 5)}>
          {(model) => (
            <box flexDirection="row" gap={2}>
              <text fg={theme.text.base}>{cut(model.name, 28)}</text>
              <text fg={theme.text.muted}>{model.sessions} phiên</text>
              <text fg={theme.text.muted}>{fmtTokens(totalTokens(model.usage))} tok</text>
              <text fg={theme.text.muted}>cache {fmtPct(model.cacheHit)}</text>
              <text fg={theme.text.base}>{fmtCost(model.cost)}</text>
            </box>
          )}
        </For>
      </Show>

      <text fg={theme.text.muted}>Phiên gần đây</text>
      <Show when={summary().recent.length > 0} fallback={<text fg={theme.text.faint}>Chưa có phiên nào.</text>}>
        <For each={summary().recent}>
          {(session) => (
            <box flexDirection="row" gap={2}>
              <text fg={theme.text.base}>{cut(session.title || session.id, 44)}</text>
              <text fg={theme.text.muted}>{fmtTokens(totalTokens(toUsage(session.tokens)))} tok</text>
              <text fg={theme.text.muted}>{fmtCost(session.cost || 0)}</text>
            </box>
          )}
        </For>
      </Show>

      <text fg={theme.text.faint}>r: đổi khoảng · /workbench: mở bảng này · Esc: quay lại</text>
    </box>
  )
}

export default Plugin.define({
  id: "workbench.cli",
  setup(context) {
    const [range, setRange] = createSignal<Range>("all")
    const cycleRange = () => {
      const index = RANGES.indexOf(range())
      setRange(RANGES[(index + 1) % RANGES.length])
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "workbench.usage",
          title: "Workbench: Mở bảng thống kê",
          description: "Token, chi phí, cache và ngữ cảnh",
          group: "Workbench",
          palette: true,
          suggested: true,
          slash: { name: "workbench", aliases: ["usage"] },
          run: () => context.ui.router.navigate({ type: "plugin", name: "usage" }),
        },
      ],
    }))

    const offRoute = context.ui.router.register({
      name: "usage",
      render: () => <UsagePage range={range()} onCycle={cycleRange} />,
    })
    const offPill = context.ui.slot({
      append: "session.composer.top",
      render: (props) => <Pill sessionID={props.sessionID} />,
    })
    const offToday = context.ui.slot({
      append: "home.footer.status",
      render: () => <TodayCost />,
    })
    return () => {
      offRoute()
      offPill()
      offToday()
    }
  },
})
