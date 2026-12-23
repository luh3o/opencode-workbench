import ui from "@opencode/ui"
import type { Workbench } from "./workbench.ts"
import {
  addUsage,
  cacheHitRate,
  fmtCost,
  fmtLatency,
  fmtPct,
  fmtTokens,
  toUsage,
  totalTokens,
} from "./stats.ts"
import type { SpeedMessage, Usage } from "./stats.ts"

export function createTurns(wb: Workbench, deps: { jumpToMessage: (session: Session, messageId: string) => void }) {
  const { Server, System, I18n } = wb.ctx.services
  const { changed, T, modelName, statRow, card } = wb
  const { jumpToMessage } = deps
  let openTurn: string | null = null
  let turnFilter: "recent" | "cost" | "errors" = "recent"
  let turnModel = "all"
  let turnPeriod: "all" | "7d" | "30d" = "all"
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
    const modelOf = (reply: SpeedMessage) => reply.model?.id ? (reply.model.providerID || "") + "/" + reply.model.id : ""
    const modelKeys = new Map<string, string>()
    for (const { replies } of complete) {
      for (const reply of replies) {
        const key = modelOf(reply)
        if (key && !modelKeys.has(key)) modelKeys.set(key, modelName(reply.model!.providerID, reply.model!.id))
      }
    }
    const models = [...modelKeys].sort((a, b) => a[1].localeCompare(b[1]))
    const selectedModel = models.some(([key]) => key === turnModel) ? turnModel : "all"
    const span = turnPeriod === "7d" ? 7 : turnPeriod === "30d" ? 30 : 0
    const from = span > 0 ? System.Now() - span * 86400000 : 0
    const scoped = complete.filter(({ prompt, replies }) => {
      if (selectedModel !== "all" && !replies.some((reply) => modelOf(reply) === selectedModel)) return false
      if (from > 0) {
        const created = prompt.time?.created ?? replies.find((reply) => typeof reply.time?.created === "number")?.time?.created ?? 0
        if (created < from) return false
      }
      return true
    })
    const filtered = selectedModel !== "all" || turnPeriod !== "all"
    const visible = turnFilter === "errors" ? scoped.filter((turn) => turn.failed)
      : turnFilter === "cost" ? scoped.slice().sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1)) : scoped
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
      models.length > 0 || turnPeriod !== "all" ? ui.row({ w: "full", gap: 8, align: "center", wrap: true }, [
        models.length > 0 ? ui.select({
          key: "turn-model",
          w: 180,
          value: selectedModel,
          options: [{ value: "all", label: T("turn.allModels") }, ...models.map(([value, label]) => ({ value, label }))],
          onChange: view.Handler((event) => {
            if (!event.value) return
            turnModel = event.value
            openTurn = null
            changed.Fire()
          }),
        }) : null,
        ui.segmented({
          items: (["all", "7d", "30d"] as const).map((id) => ({ id, label: T("turn.period." + id) })),
          value: turnPeriod,
          onChange: view.Handler((event) => {
            const value = event.value
            if (value !== "all" && value !== "7d" && value !== "30d") return
            turnPeriod = value
            openTurn = null
            changed.Fire()
          }),
        }),
      ]) : null,
      visible.length ? null : ui.text(T(turnFilter === "errors" && !filtered ? "turn.noErrors" : "turn.noMatches"), { size: 12, color: "text-weak" }),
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
  return { recentTurns, turnDetails }
}

export type Turns = ReturnType<typeof createTurns>
