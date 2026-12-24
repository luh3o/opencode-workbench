import ui from "@opencode/ui"
import type { Workbench } from "./workbench.ts"
import { activityKey } from "./workbench.ts"
import { conversationMarkdown, visibleMessageText } from "./stats.ts"
import type { SpeedMessage, RawSession } from "./stats.ts"

export function createSearch(wb: Workbench) {
  const { Server, Servers, Sessions, Tabs, Toast, System, Timeline, I18n } = wb.ctx.services
  const { changed, T, card } = wb
  let outlineOpen = false
  const outlineSearch = wb.ctx.CreateEditor()
  let outlineSearchRoute = Sessions.Routed()
  type SearchHit = { messageId: string; role: "user" | "assistant"; title: string; terminalLabel?: "history.command" | "history.output" }
  let fullSearch: { sessionKey: string; status: "loading" | "ready" | "error"; hits: Map<string, SearchHit> } | null = null
  let exportingConversation = false
  const historyEditor = wb.ctx.CreateEditor()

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
    if (wb.activeTab === "session") changed.Fire()
  })
  Timeline?.ActiveMessageChanged?.Connect(() => {
    if (wb.activeTab === "session" && outlineOpen) changed.Fire()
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

  type HistoryGroup = { session: RawSession; hits: SearchHit[]; matches: AsyncGenerator<SearchHit>; done: boolean; loading: boolean }
  let historySearch: { server: string; sessions: RawSession[]; offset: number; scanned: number; loading: boolean; cancelled: boolean; failures: number; groups: HistoryGroup[] } | null = null
  function cancelHistorySearch(): void {
    if (!historySearch || !historySearch.loading) return
    historySearch.cancelled = true
    historySearch.loading = false
    changed.Fire()
  }
  let pendingHistoryJump: { id: string; serverId: string; messageId: string } | null = null
  historyEditor.Changed.Connect(() => { historySearch = null; changed.Fire() })
  Servers.Changed.Connect(() => { historySearch = null; pendingHistoryJump = null; changed.Fire() })
  Sessions.RoutedChanged.Connect(() => {
    const target = pendingHistoryJump
    pendingHistoryJump = null
    const routed = Sessions.Routed()
    if (target && routed?.id === target.id && routed.serverId === target.serverId) jumpToMessage(routed, target.messageId)
  })

  function historySearchCard(view: View, sessionCount: number, searchSessions: () => RawSession[]): UiNode {
    const server = Servers.Current()
    const query = historyEditor.Text().replace(/\s+/g, " ").trim().toLowerCase()
    const state = historySearch?.server === server ? historySearch : null
    async function loadMatches(search: NonNullable<typeof historySearch>, group: HistoryGroup): Promise<void> {
      if (historySearch !== search || search.cancelled || group.loading || group.done) return
      group.loading = true
      changed.Fire()
      try {
        for (let count = 0; count < 5 && historySearch === search && !search.cancelled; count++) {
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
      if (!server || !query || !sessionCount || historySearch?.loading) return
      if (more && (!state || historySearch !== state)) return
      const search = more && state ? state : { server, sessions: searchSessions(), offset: 0, scanned: 0, loading: false, cancelled: false, failures: 0, groups: [] as HistoryGroup[] }
      historySearch = search
      search.cancelled = false
      search.loading = true
      changed.Fire()
      const current = () => historySearch === search && !search.cancelled && Servers.Current() === server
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
        search.scanned++
      }
      if (search.cancelled) return
      search.offset += batch.length
      search.loading = false
      if (current()) changed.Fire()
    }
    return card(T("history.title"), [
      ui.field({ key: "history-search", editor: historyEditor, w: "full", size: "small", clearable: true,
        label: T("history.title"), placeholder: T("history.title"), onSubmit: view.Handler(() => { void run() }) }),
      ui.text(T("history.scope"), { size: 11, color: "text-weak", wrap: true }),
      state?.loading
        ? ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
            ui.button({ text: T("history.stop"), size: "small", variant: "ghost",
              onPress: view.Handler(() => cancelHistorySearch()) }),
            ui.text(T("history.progress", { done: state.scanned, total: state.sessions.length }), { size: 11, color: "text-weak", tabular: true }),
          ])
        : ui.button({ text: T("history.run"), size: "small", variant: "outline",
           disabled: !query || !server || !sessionCount, onPress: view.Handler(() => { void run() }) }),
      state && !state.loading && !state.cancelled && state.offset < state.sessions.length ? ui.button({
        text: T("history.more"), size: "small", variant: "outline", onPress: view.Handler(() => { void run(true) }),
      }) : null,
      state && !state.loading && state.failures ? ui.text(T("history.partial"), { size: 12, color: "status-warning", wrap: true }) : null,
      state && !state.loading && !state.groups.some((group) => group.hits.length) && !state.failures ? ui.text(T("history.empty"), { size: 12, color: "text-weak" }) : null,
      ...(state ? state.groups.filter((group) => group.hits.length).map((group) => ui.col({ key: group.session.id, w: "full", gap: 4 }, [
        ui.row({ w: "full", gap: 6, align: "center" }, [
          ui.text(group.session.title || group.session.id, { size: 12, weight: "semibold", color: "text-base", grow: 1, shrink: true, truncate: true }),
          ui.text(T("history.hits", { count: group.hits.length }), { size: 11, color: "text-weaker", tabular: true }),
        ]),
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
  return { sessionOutline, historySearchCard, copyConversation, jumpToMessage, cancelHistorySearch, isExporting: () => exportingConversation, clearHistorySearch: () => { historySearch = null } }
}

export type Search = ReturnType<typeof createSearch>
