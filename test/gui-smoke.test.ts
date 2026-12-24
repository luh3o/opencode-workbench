import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { registerHooks } from "node:module"

const PLUGIN_STUB = "export default { defineWindow(fn) { return fn } }"
const UI_STUB = `
const make = (kind) => (a, b) => {
  if (typeof a === "string") return { kind, text: a, props: b || {} }
  const children = Array.isArray(b) ? b : b === undefined || b === null ? [] : [b]
  return { kind, props: a || {}, children }
}
export default new Proxy({}, { get: (_, key) => make(String(key)) })
`

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@opencode/plugin") return { url: "data:text/javascript," + encodeURIComponent(PLUGIN_STUB), shortCircuit: true }
    if (specifier === "@opencode/ui") return { url: "data:text/javascript," + encodeURIComponent(UI_STUB), shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

const delayed: Array<() => void> = []
;(globalThis as any).task = {
  delay(_seconds: number, cb: () => void) {
    delayed.push(cb)
    return { cancel() {} }
  },
}

const vi = JSON.parse(readFileSync(new URL("../gui/locales/vi.json", import.meta.url), "utf8"))
const en = JSON.parse(readFileSync(new URL("../gui/locales/en.json", import.meta.url), "utf8"))
const setup = (await import("../gui/init.ts")).default as (ctx: any) => void

const flush = () => new Promise((resolve) => setImmediate(resolve))
const DAY = 86400000
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0)
const OFFSET = 7 * 3600

function makeSignal() {
  let version = 0
  const listeners = new Set<(...args: any[]) => void>()
  return {
    Connect(cb: (...args: any[]) => void) {
      listeners.add(cb)
      return { Connected: true, Disconnect: () => listeners.delete(cb) }
    },
    Once: () => ({ Connected: true, Disconnect() {} }),
    Wait: () => Promise.resolve(),
    Fire(...args: any[]) {
      version++
      for (const cb of [...listeners]) cb(...args)
    },
    Version: () => version,
  }
}

function makeStore(initial: any) {
  let value = initial
  const changed = makeSignal()
  return {
    Get: () => value,
    Set(next: any) {
      if (next === value) return
      value = next
      changed.Fire(next)
    },
    Version: () => changed.Version(),
    Changed: changed,
  }
}

function makeI18n(state: any, changed: any) {
  const T = (key: string, args?: Record<string, any>) => {
    const catalog = state.locale === "en" ? en : vi
    let template = catalog[key]
    if (args && typeof args.count === "number") {
      const plural = key + "." + (state.locale === "en" && args.count === 1 ? "one" : "other")
      if (catalog[plural] !== undefined) template = catalog[plural]
    }
    if (template === undefined) return key
    return template.replace(/\{\{(\w+)\}\}/g, (_: string, name: string) => (args && name in args ? String(args[name]) : ""))
  }
  return {
    T,
    Has: (key: string) => key in vi || key in en,
    Locale: () => ({ id: state.locale }),
    Direction: () => "ltr",
    Plural: (count: number) => (count === 1 ? "one" : "other"),
    Number: (value: number) => String(value),
    Date: (value: number) => String(value),
    Changed: changed,
  }
}

function makeSession(overrides: any) {
  return {
    id: "s1",
    title: "Session one",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    model: { providerID: "magpie", id: "m1" },
    parentID: undefined,
    time: { created: NOW - DAY, updated: NOW - DAY },
    ...overrides,
  }
}

function harness(overview: any[]) {
  delayed.length = 0
  const state: any = {
    now: NOW,
    offset: OFFSET,
    live: true,
    server: "local",
    serversChanged: makeSignal(),
    locale: "vi",
    overview,
    sessions: new Map<string, any>(),
    models: new Map<string, any>(),
    requests: [] as string[],
    layout: [] as any[],
    tabs: [] as any[],
    respond: null as null | ((path: string) => any),
    routed: null as any,
    reducedMotion: false,
    badges: [] as number[],
    shaderLoads: [] as string[],
    shaderResult: undefined as string | null | undefined,
    shaderThrows: false,
    bgImageFailed: false,
    sessionStats: null as null | ((path: string) => any),
    pickedFiles: null as string[] | null,
    readBytes: {} as Record<string, Uint8Array>,
    dataFiles: {} as Record<string, Uint8Array>,
    sessionsChanged: makeSignal(),
    routedChanged: makeSignal(),
    reducedMotionChanged: makeSignal(),
    visibility: makeSignal(),
    notifications: [] as any[],
    downloads: [] as any[],
    imageSizes: [] as number[],
    toasts: [] as string[],
    popovers: [] as any[],
    messages: [] as any[],
    turns: [] as any[],
  }
  const eventSignals = new Map<string, any>()
  const i18nChanged = makeSignal()
  const stores: Record<string, any> = { pill: makeStore(true), footer: makeStore(true), speed: makeStore(true) }
  const log = { contributions: [] as any[], all: [] as any[], own: {} as any }
  const Services: any = {}

  const ctx: any = {
    services: Services,
    stores,
    state,
    log,
    eventSignals,
    i18nChanged,
    CreateSignal: makeSignal,
    CreateEditor: (initial = "") => {
      let text = initial
      const Changed = makeSignal()
      return { Text: () => text, SetText: (value: string) => { text = value; Changed.Fire(text) }, Changed }
    },
    AddPopover: (spec: any) => add("popover", spec),
    AddSlot: (spec: any) => add("slot", spec),
    AddPanel: (spec: any) => add("panel", spec),
    AddSettingsPage: (spec: any) => add("settingsPage", spec),
    AddCommand: (spec: any) => add("command", spec),
    AddMenuItem: (spec: any) => add("menuItem", spec),
    AddTheme: (spec: any) => add("theme", spec),
  }

  function add(kind: string, spec: any) {
    const record: any = {
      kind,
      spec,
      withdrawn: false,
      refreshed: 0,
      Withdraw() {
        record.withdrawn = true
        log.contributions = log.contributions.filter((item: any) => item !== record)
      },
      Refresh() {
        record.refreshed++
      },
    }
    log.contributions.push(record)
    log.all.push(record)
    return record
  }

  Services.Server = {
    IsLive: () => state.live,
    Resource: () => state.quota ?? { status: "ready", generation: 1, json: { data: null } },
    RequestAsync: async (method: string, path: string, body: any, options: any) => {
      if (path.startsWith("/api/experimental/session/stats")) {
        return state.sessionStats ? state.sessionStats(path) : { ok: false, status: 404, json: null, error: "not found" }
      }
      state.requests.push(path)
      if (state.respond) return state.respond(path, method, body, options)
      if (path.includes("/message")) return { ok: true, status: 200, json: { data: state.messages, cursor: {} }, error: "" }
      const url = new URL("http://x" + path)
      const start = Number(url.searchParams.get("cursor") || 0)
      const limit = Number(url.searchParams.get("limit") || 100)
      const data = state.overview.slice(start, start + limit)
      const next = start + limit < state.overview.length ? String(start + limit) : undefined
      return { ok: true, status: 200, json: { data, cursor: next ? { next } : {} }, error: "" }
    },
    OnEvent: (type: string) => {
      if (!eventSignals.has(type)) eventSignals.set(type, makeSignal())
      return eventSignals.get(type)
    },
    Connected: makeSignal(),
  }
  Services.Servers = { Current: () => state.server, Changed: state.serversChanged }
  Services.Sessions = {
    Get: (id: string) => state.sessions.get(id) || null,
    List: () => [...state.sessions.values()],
    Routed: () => state.routed || null,
    Changed: state.sessionsChanged,
    RoutedChanged: state.routedChanged,
  }
  Services.Models = { Get: (providerId: string, modelId: string) => state.models.get(providerId + "/" + modelId), Changed: makeSignal() }
  Services.Layout = {
    OpenPanel: (...args: any[]) => state.layout.push(["panel", ...args]),
    OpenSettings: (id: string) => state.layout.push(["settings", id]),
  }
  Services.Tabs = { Open: (spec: any) => state.tabs.push(spec) }
  Services.System = {
    Now: () => state.now,
    UtcOffset: () => state.offset,
    CopyText: (text: string) => { state.clipboard = text },
  }
  Services.Dialog = { PromptAsync: async () => state.prompt, ConfirmAsync: async () => state.confirm === true }
  Services.Toast = { Success: (title: string) => { state.toasts.push(title) }, Error: (title: string) => { state.toastError = title } }
  Services.Notifications = { Notify: (spec: any) => state.notifications.push(spec) }
  Services.I18n = makeI18n(state, i18nChanged)
  Services.Store = { Value: (name: string, fallback: any) => stores[name] || (stores[name] = makeStore(fallback)) }
  Services.Shaders = {
    Load: (path: string) => {
      state.shaderLoads.push(path)
      if (state.shaderThrows) throw new Error("shader capability denied")
      return state.shaderResult === undefined ? "shader-1" : state.shaderResult
    },
    SetWindowShader: (target: string, spec: any) => add("windowShader", { target, ...spec }),
  }
  Services.Images = {
    Load: (src: string, options?: any) => { state.imageSizes.push(options?.maxSize ?? 0); return { image: "load:" + src } },
    LoadWorkspace: (path: string, options?: any) => {
      state.imageSizes.push(options?.maxSize ?? 0)
      return /^[a-z]:[\\/]/i.test(path) && !path.startsWith("D:/proj") ? null : { image: "ws:" + path }
    },
    State: () => ({ status: state.bgImageFailed ? "failed" : "loaded" }),
  }
  Services.Workspace = {
    PickFileAsync: async () => state.pickedFiles,
    ReadBytesAsync: async (path: string) => state.readBytes[path] ?? null,
    Relative: (path: string, dir: string) => path.startsWith(dir + "/") ? path.slice(dir.length + 1) : null,
    SaveDownloadAsync: async (name: string, content: string) => {
      state.downloads.push({ name, content })
      return { path: "D:/Downloads/" + name }
    },
  }
  Services.App = {
    VisibilityChanged: state.visibility,
    ReducedMotion: () => state.reducedMotion,
    ReducedMotionChanged: state.reducedMotionChanged,
    SetBadge: (count?: number) => { state.badges.push(count ?? 0) },
    ReadDataBytesAsync: async (relPath: string) => state.dataFiles[relPath] ?? null,
    WriteDataFileAsync: async (relPath: string, content: Uint8Array | string) => {
      state.dataFiles[relPath] = content
      return { ok: true }
    },
  }
  Services.Timeline = { Turns: (_id?: string) => state.turns }
  Services.Popover = {
    Open: (spec: any) => state.popovers.push(spec),
    Toggle: (spec: any) => state.popovers.push(spec),
    Close: () => { state.popoverClosed = (state.popoverClosed ?? 0) + 1 },
    IsOpen: () => false,
  }

  const view = {
    Memo: (key: string, _version: any, build: () => any) => {
      const node = build()
      if (!node || typeof node !== "object" || Array.isArray(node)) return node
      // The real view.Memo rewrites the root element's key, which breaks anchorKey lookups if used on a slot root.
      return { ...node, props: { ...node.props, key: "memo:" + key } }
    },
    Handler: (cb: any) => cb,
  }
  return { ctx, state, log, view, stores, eventSignals, i18nChanged }
}

function walk(node: any, out: any[] = []): any[] {
  if (!node) return out
  if (Array.isArray(node)) {
    for (const item of node) walk(item, out)
    return out
  }
  if (typeof node === "object") {
    out.push(node)
    if (node.children) walk(node.children, out)
  }
  return out
}
const find = (tree: any, pred: (node: any) => boolean) => walk(tree).find(pred)
const texts = (tree: any) => walk(tree).filter((node) => node.kind === "text").map((node) => node.text)
const contribution = (h: any, kind: string, match?: (spec: any) => boolean) =>
  h.log.contributions.find((item: any) => item.kind === kind && (!match || match(item.spec)))
// Host slot surfaces are wrapped in memo_with_hash, which re-keys the rendered root element.
const renderSlot = (h: any, item: any, props: any) => {
  const node = item.spec.render(h.view, props)
  if (!node || typeof node !== "object" || Array.isArray(node)) return node
  return { ...node, props: { ...node.props, key: "slot:" + item.spec.at + ":" + item.spec.id } }
}

test("setup registers every contribution and loads paginated overview", async () => {
  const overview: any[] = []
  for (let i = 0; i < 1001; i++) overview.push(makeSession({ id: "r" + i, cost: 1, time: { created: NOW - DAY, updated: NOW - DAY } }))
  const h = harness(overview)
  setup(h.ctx)
  await flush()

  assert.equal(h.state.requests.length, 11)
  assert.match(h.state.requests[0], /^\/api\/session\?limit=100&order=desc$/)
  assert.match(h.state.requests[1], /cursor=100/)
  assert.match(h.state.requests[10], /cursor=1000/)

  const ring = contribution(h, "slot", (spec: any) => spec.at === "composer.toolbar")
  const slot = contribution(h, "slot", (spec: any) => spec.at === "session.message.footer")
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const renderPanel = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(renderPanel(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  find(renderPanel(), (node) => node.kind === "segmented").props.onChange({ value: "all" })
  assert.ok(texts(renderPanel()).includes("$1001"))
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const commands = h.log.contributions.filter((item: any) => item.kind === "command")
  const themes = h.log.contributions.filter((item: any) => item.kind === "theme")
  assert.ok(ring && slot && panel && page)
  assert.equal(contribution(h, "popover", (spec: any) => spec.id === "context").spec.title, vi["pill.title"])
  assert.deepEqual(commands.map((item: any) => item.spec.id), ["usage", "settings"])
  const usageCommand = contribution(h, "command", (spec: any) => spec.id === "usage")
  assert.equal(usageCommand.spec.slash.name, "workbench")
  usageCommand.spec.run()
  assert.deepEqual(h.state.layout.at(-1), ["panel", "usage"])
  assert.deepEqual(themes.map((item: any) => item.spec.id), ["ocean", "sunset", "midnight", "matcha", "rose", "lavender"])
  assert.equal(panel.spec.title, "Thống kê")
  assert.equal(page.spec.id, "workbench")

  const shortcut = contribution(h, "slot", (spec: any) => spec.id === "workbench-settings-shortcut")
  assert.equal(shortcut.spec.at, "titlebar.end")
  const shortcutButton = renderSlot(h, shortcut, {})
  assert.equal(shortcutButton.props.help, vi["command.settings"])
  shortcutButton.props.onPress({})
  assert.deepEqual(h.state.layout.at(-1), ["settings", "workbench"])

  h.state.sessions.set("s1", {
    id: "s1",
    version: 1,
    title: "Session one",
    cost: 1.5,
    usage: { input: 100, output: 50, reasoning: 0, cacheRead: 50, cacheWrite: 0 },
    usageProviderId: "p",
    usageModelId: "m",
    providerId: "p",
    modelId: "m",
  })
  h.state.models.set("p/m", { modelName: "Model X", providerName: "Prov", contextLimit: 1000, outputLimit: 500 })
  const ringProps = { sessionId: "s1", directory: "D:/", compact: false }
  const shown = renderSlot(h, ring, ringProps)
  assert.ok(shown, "context ring shows for a session with usage")
  assert.notEqual(shown.props.key, "workbench-context-s1", "host memo re-keys the slot root")
  const button = find(shown, (node) => node.kind === "box")
  assert.equal(button.props.key, "workbench-context-s1", "button child keeps the popover anchor key")
  const circle = find(shown, (node) => node.kind === "progressCircle")
  assert.ok(circle, "context usage is drawn as a progress circle")
  assert.equal(circle.props.percentage, 20)
  assert.equal(button.props.role, "button")
  assert.equal(button.props.label, vi["pill.title"])
  assert.match(button.props.help, /20%/)
  assert.match(button.props.help, /\$1\.50/)
  button.props.onPress({})
  assert.equal(h.state.popovers.length, 1)
  assert.equal(h.state.popovers[0].id, "context")
  assert.equal(h.state.popovers[0].anchorKey, button.props.key)
  assert.equal(h.state.popovers[0].side, "top")
  assert.equal(h.state.popovers[0].data.sessionId, "s1")
  assert.equal(ring.spec.render(h.view, { sessionId: "missing", directory: "D:/", compact: false }), null)

  h.state.sessions.set("empty", { id: "empty", version: 1, cost: 0 })
  assert.equal(ring.spec.render(h.view, { sessionId: "empty", directory: "D:/", compact: false }), null)
  assert.equal(ring.spec.render(h.view, { directory: "D:/", compact: false }), null, "draft route has no session")

  // Sessions with cost only fall back to the icon instead of an empty ring.
  h.state.sessions.set("costonly", { id: "costonly", version: 1, cost: 0.5 })
  const costOnly = ring.spec.render(h.view, { sessionId: "costonly", directory: "D:/", compact: false })
  assert.ok(find(costOnly, (node) => node.kind === "icon"))
  assert.equal(find(costOnly, (node) => node.kind === "progressCircle"), undefined)
  assert.match(find(costOnly, (node) => node.kind === "box").props.help, /\$0\.50/)

  // High usage recolors the ring for warning and danger.
  h.state.sessions.set("high", { id: "high", version: 1, cost: 0, usage: { input: 800, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, usageProviderId: "p", usageModelId: "m" })
  assert.equal(find(ring.spec.render(h.view, { sessionId: "high", directory: "D:/", compact: false }), (node) => node.kind === "progressCircle").props.progress, "status-warning")
  h.state.sessions.set("full", { id: "full", version: 1, cost: 0, usage: { input: 950, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, usageProviderId: "p", usageModelId: "m" })
  assert.equal(find(ring.spec.render(h.view, { sessionId: "full", directory: "D:/", compact: false }), (node) => node.kind === "progressCircle").props.progress, "status-danger")

  // The session card bar uses the same 50%/90% thresholds as the ring.
  h.state.sessions.set("mid", { id: "mid", version: 1, cost: 0, usage: { input: 550, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, usageProviderId: "p", usageModelId: "m" })
  find(panel.spec.render(h.view, { sessionId: "mid", directory: "D:/" }), (node) => node.kind === "tabs").props.onChange({ value: "session" })
  const midPanel = panel.spec.render(h.view, { sessionId: "mid", directory: "D:/" })
  assert.equal(find(midPanel, (node) => node.kind === "progressBar").props.tone, "warning")
})

test("pill and footer toggles take effect, including changes from another window", async () => {
  const h = harness([makeSession({ id: "s1", cost: 2, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 20, write: 5 } } })])
  h.state.sessions.set("s1", {
    id: "s1",
    version: 1,
    cost: 2,
    usage: { input: 10, output: 5, reasoning: 0, cacheRead: 20, cacheWrite: 5 },
    usageProviderId: "magpie",
    usageModelId: "m1",
  })
  h.state.models.set("magpie/m1", { modelName: "M1", providerName: "P", contextLimit: 1000 })
  setup(h.ctx)
  await flush()

  const ring = contribution(h, "slot", (spec: any) => spec.at === "composer.toolbar")
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const slot = contribution(h, "slot", (spec: any) => spec.at === "session.message.footer")
  const ringProps = { sessionId: "s1", directory: "D:/", compact: false }
  assert.ok(ring.spec.render(h.view, ringProps))

  const settingsTree = page.spec.render(h.view, {})
  const switches = walk(settingsTree).filter((node) => node.kind === "switch")
  assert.equal(switches.length, 8)
  const control = (id: string) => {
    const row = find(page.spec.render(h.view, {}), (node: any) => node.kind === "settingsRow" && node.props.id === id)
    assert.ok(row, "row exists: " + id)
    return row.children[0]
  }
  assert.equal(control("pill").props.checked, true)

  control("pill").props.onChange({ checked: false })
  assert.equal(ring.spec.render(h.view, ringProps), null)
  assert.equal(h.stores.pill.Get(), false)
  assert.equal(page.spec.render(h.view, {}).children.length > 0, true)
  assert.equal(control("pill").props.checked, false)

  const footerProps = {
    messageId: "m1",
    inputTokens: 100,
    outputTokens: 50,
    reasoningTokens: 0,
    cacheReadTokens: 20,
    cacheWriteTokens: 5,
    cost: 0.5,
    steps: 2,
    completed: true,
  }
  const footer = slot.spec.render(h.view, footerProps)
  assert.ok(footer, "footer renders by default")
  assert.match(texts(footer).join(" "), /2 bước/)
  control("footer").props.onChange({ checked: false })
  assert.equal(slot.spec.render(h.view, footerProps), null)

  // Another window flips the saved value: the local ring must hide too.
  h.stores.pill.Set(true)
  assert.ok(ring.spec.render(h.view, ringProps), "ring comes back when re-enabled")
  h.stores.pill.Set(false)
  assert.equal(ring.spec.render(h.view, ringProps), null)
  h.stores.pill.Set(true)

  // Reset asks first, and only restores defaults after confirmation.
  const reset = find(page.spec.render(h.view, {}), (node) => node.kind === "button" && node.props.text === vi["settings.reset"])
  await reset.props.onPress({})
  await flush()
  assert.equal(h.stores.footer.Get(), false, "cancelling reset keeps options")
  h.state.confirm = true
  await reset.props.onPress({})
  await flush()
  const afterReset = walk(page.spec.render(h.view, {})).filter((node) => node.kind === "switch")
  assert.deepEqual(afterReset.map((node) => node.props.checked), [true, true, true, true, false, true, true, false])
  assert.ok(slot.spec.render(h.view, footerProps))
})

test("activity tab prioritizes waiting sessions and opens the selected session", async () => {
  const h = harness([])
  for (const [id, status] of [
    ["running", "busy"],
    ["idle", "idle"],
    ["approval", "waiting-permission"],
    ["question", "waiting-question"],
  ]) {
    h.state.sessions.set(id, { id, title: id, status, serverId: "local" })
  }
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "running", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "activity" })
  const tree = render()
  assert.deepEqual(texts(tree), [
    vi["tab.activity"],
    "approval", vi["activity.permission"],
    "question", vi["activity.question"],
    "running", vi["activity.running"],
    vi["activity.failures"], vi["activity.failuresScope"], vi["activity.failuresEmpty"],
  ])
  find(tree, (node) => node.props?.label === "approval").props.onPress({})
  assert.deepEqual(h.state.tabs, [{ sessionId: "approval", server: "local", focus: true }])

  for (const session of h.state.sessions.values()) {
    session.status = "idle"
    h.state.sessionsChanged.Fire(session)
  }
  assert.ok(texts(render()).includes(vi["activity.empty"]))
  delayed.shift()!()
})

test("Desktop groups waiting child sessions and renders turn, Git, and task details", async () => {
  const h = harness([])
  const parent = { id: "parent", title: "Parent", status: "idle", serverId: "remote", projectId: "project+one", directory: "D:/Work tree", version: 1, messagesVersion: 4 }
  h.state.sessions.set(parent.id, parent)
  h.state.sessions.set("child", { id: "child", title: "Child", parentId: parent.id, serverId: "remote", status: "waiting-question" })
  const messages = [
    { id: "a3", type: "assistant", finish: "error", cost: 0.001 },
    { id: "u2", type: "user", time: { created: 5 } },
    { id: "a2", type: "assistant", cost: 0.02, tokens: { output: 12 }, content: [{ type: "tool", name: "todowrite",
      state: { status: "completed", input: { todos: [{ status: "in_progress", content: "Check Windows" }] } } }] },
    { id: "a1", type: "assistant", cost: 0.01, time: { created: 2, firstToken: 3 }, tokens: { output: 8 } },
    { id: "u1", type: "user", time: { created: 1 } },
  ]
  const resources: string[] = []
  h.ctx.services.Server.Resource = (path: string, _version: number, options: { server: string }) => {
    assert.equal(options.server, "remote")
    resources.push(path)
    if (path.startsWith("/api/worktree?")) return { status: "ready", generation: 1,
      json: [{ directory: "d:\\WORK TREE\\" }, { directory: "D:/Other checkout" }],
    }
    if (path.startsWith("/api/vcs/status?")) return { status: "ready", generation: 1, json: { data: [
      { file: "src/example.ts", status: "modified", additions: 7, deletions: 2 },
    ] } }
    const data = path.startsWith("/api/vcs/branch?") ? ["topic", "origin/main"]
      : path.startsWith("/api/vcs") ? { branch: { current: "topic" } }
      : path.startsWith("/api/experimental/usage/limits") ? { go: {
        rolling: { percent: 92, resetsAt: 5000, limited: false },
        weekly: { percent: 100, resetsAt: 6000, limited: true },
      } } : messages
    return { status: "ready", generation: 1, json: { data } }
  }
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: parent.id, directory: parent.directory })
  const turnSelector = () => find(render(), (node) => node.kind === "segmented" && node.props?.items?.some((item: any) => item.id === "errors"))
  turnSelector().props.onChange({ value: "errors" })
  assert.deepEqual(walk(render()).filter((node) => node.kind === "collapsible" && node.props.key !== "git-branches").map((node) => node.props.key), ["u2"])
  turnSelector().props.onChange({ value: "cost" })
  const turn = find(render(), (node) => node.kind === "collapsible")
  assert.ok(turn)
  assert.ok(texts(turn).includes("$0.0300"))
  assert.ok(texts(turn).includes("1ms"))
  turn.props.onToggle({ open: true })
  assert.equal(find(render(), (node) => node.kind === "collapsible").props.open, true)
  const branches = () => find(render(), (node) => node.props?.key === "git-branches")
  assert.ok(!resources.some((path) => path.startsWith("/api/vcs/branch?")))
  assert.ok(!resources.some((path) => path.startsWith("/api/worktree?")))
  assert.ok(!resources.some((path) => path.startsWith("/api/vcs/status?")))
  branches().props.onToggle({ open: true })
  assert.ok(texts(branches()).includes(vi["git.current"]))
  assert.ok(resources.includes("/api/vcs/branch?location%5Bdirectory%5D=D%3A%2FWork%20tree"))
  assert.ok(resources.includes("/api/worktree?projectID=project%2Bone"))
  assert.ok(texts(branches()).includes("D:/Other checkout"))
  const currentWorktree = find(branches(), (node) => node.props?.key === "d:/work tree")
  assert.ok(texts(currentWorktree).includes("D:/Work tree"))
  assert.equal(find(currentWorktree, (node) => node.kind === "badge").props.text, vi["git.currentWorktree"])
  assert.ok(!texts(branches()).includes("d:\\WORK TREE\\"))
  assert.ok(resources.includes("/api/vcs/status?location%5Bdirectory%5D=D%3A%2FWork%20tree"))
  assert.ok(texts(branches()).includes("src/example.ts"))
  assert.ok(texts(branches()).includes("+7 -2"))
  const changedFile = find(branches(), (node) => node.kind === "row" && node.children?.some((child: any) => child?.text === "src/example.ts"))
  assert.equal(find(changedFile, (node) => node.kind === "badge").props.text, vi["git.state.modified"])
  find(branches(), (node) => node.props?.key === "git-branch-search").props.editor.SetText(" ORIGIN ")
  assert.ok(texts(branches()).includes("origin/main"))
  assert.ok(!texts(branches()).includes("topic"))

  // Worktree rows copy the folder path and can open a fresh draft session there.
  const otherWorktree = find(branches(), (node) => node.props?.key === "d:/other checkout")
  const worktreeButtons = walk(otherWorktree).filter((node) => node.kind === "button")
  worktreeButtons.find((node) => node.props.text === vi["git.copy"]).props.onPress({})
  assert.equal(h.state.clipboard, "D:/Other checkout")
  h.state.tabs.length = 0
  worktreeButtons.find((node) => node.props.text === vi["git.openSession"]).props.onPress({})
  assert.deepEqual(h.state.tabs.at(-1), { directory: "D:/Other checkout", server: "remote", focus: true })

  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "activity" })
  const activity = render()
  const parentRow = find(activity, (node) => node.props?.label === "Parent")
  const childRow = find(activity, (node) => node.props?.label === "Child")
  assert.ok(childRow.props.pl > parentRow.props.pl)
  childRow.props.onPress({})
  assert.deepEqual(h.state.tabs.at(-1), { sessionId: "child", server: "remote", focus: true })

  const slot = contribution(h, "slot", (spec: any) => spec.id === "composer-workspace-progress")
  const composer = renderSlot(h, slot, { sessionId: parent.id })
  assert.ok(texts(composer).includes("D:/Work tree"))
  assert.ok(texts(composer).includes("topic"))
  assert.ok(texts(composer).some((value: string) => value.includes("0/1") && value.includes("Check Windows")))
  assert.ok(texts(composer).some((value: string) => value.includes(vi["quota.weekly"]) && value.includes("100%")))
  assert.ok(resources.includes("/api/vcs?location%5Bdirectory%5D=D%3A%2FWork%20tree"))

  // Completed checklists no longer show a progress pill; the workspace pill stays.
  messages[2].content[0].state.input.todos = [{ status: "completed", content: "Check Windows" }]
  const finished = renderSlot(h, slot, { sessionId: parent.id })
  assert.ok(texts(finished).includes("D:/Work tree"))
  assert.ok(!texts(finished).some((value: string) => value.includes("1/1")))
})

test("project usage combines worktrees and opens a recent session on the selected server", async () => {
  const date = { created: NOW, updated: NOW }
  const h = harness([
    makeSession({ id: "main", title: "Main", projectID: "p1", location: { directory: "D:/Main" }, time: date, cost: 2 }),
    makeSession({ id: "worktree", title: "Worktree", projectID: "p1", location: { directory: "D:/Checkout" }, time: date, cost: 3 }),
    makeSession({ id: "child", parentID: "main", projectID: "p1", time: date, cost: 30 }),
  ])
  h.ctx.services.Server.Resource = (path: string) => ({ status: "ready", generation: 1,
    json: path === "/api/project" ? [{ id: "p1", name: "My project" }] : null,
  })
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "main", directory: "D:/Main" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const project = () => find(render(), (node) => node.kind === "collapsible" && node.props.title === "My project")
  assert.equal(project().props.badge, "$5.00")
  project().props.onToggle({ open: true })
  assert.ok(texts(project()).includes("Main"))
  find(project(), (node) => node.props.key === "worktree").props.onPress({})
  assert.deepEqual(h.state.tabs.at(-1), { sessionId: "worktree", server: h.state.server, focus: true })
})

test("copying a conversation follows cursors and leaves the clipboard intact on failure", async () => {
  const h = harness([])
  h.state.sessions.set("remote-session", { id: "remote-session", title: "Example", serverId: "remote", version: 1 })
  setup(h.ctx)
  await flush()
  let fail = false
  h.state.respond = (path: string, _method: string, _body: unknown, options: { server: string }) => {
    assert.equal(options.server, "remote")
    if (path.endsWith("order=asc")) return { ok: true, json: { data: [{ type: "user", text: "Show code" }], cursor: { next: "x+y" } } }
    assert.ok(path.endsWith("cursor=x%2By"))
    return fail ? { ok: false } : { ok: true, json: { data: [{ type: "assistant", content: [
      { type: "reasoning", text: "private reasoning" }, { type: "text", text: "```js\n42\n```" },
    ] }] } }
  }
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const button = () => find(panel.spec.render(h.view, { sessionId: "remote-session" }),
    (node) => node.kind === "button" && node.props.text === vi["export.copy"])
  button().props.onPress({})
  await flush()
  assert.equal(h.state.clipboard, "# Example\n\n## Người dùng\n\nShow code\n\n## Trợ lý\n\n```js\n42\n```\n")
  fail = true
  h.state.clipboard = "unchanged"
  button().props.onPress({})
  await flush()
  assert.equal(h.state.clipboard, "unchanged")
  assert.equal(h.state.toastError, vi["export.failed"])
})

test("completed background sessions are counted once and cleared when opened", async () => {
  const h = harness([makeSession({ cost: 7, tokens: { output: 42 }, time: { created: NOW, updated: NOW } })])
  const current = { id: "front", title: "Front", serverId: "local", version: 1 }
  const background = { id: "back", title: "Back", serverId: "local", version: 1 }
  h.state.routed = current
  h.state.sessions.set(current.id, current)
  h.state.sessions.set(background.id, background)
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "front", directory: "D:/" })
  const success = (id: string) => h.eventSignals.get("session.execution.succeeded").Fire({ serverId: "local", data: { sessionID: id } })
  const tabs = () => find(render(), (node) => node.kind === "tabs")
  const shortcut = contribution(h, "slot", (spec: any) => spec.id === "workbench-usage-shortcut")
  assert.equal(shortcut.spec.at, "titlebar.end")
  const quick = contribution(h, "popover", (spec: any) => spec.id === "quick-overview")
  const quickView = () => quick.spec.render(h.view, {})
  const trigger = () => find(renderSlot(h, shortcut, {}), (node) => node.props?.key === "workbench-quick-overview-anchor")
  const openTab = (label: string) => find(quickView(), (node) => node.kind === "button" && node.props.text === label).props.onPress({})
  trigger().props.onPress({})
  assert.deepEqual(h.state.popovers.at(-1), {
    id: "quick-overview", anchorKey: "workbench-quick-overview-anchor", triggerKey: "workbench-quick-overview-anchor",
    side: "bottom", align: "end", gap: 6,
  })
  assert.ok(texts(quickView()).includes(vi["quick.title"]))
  assert.ok(texts(quickView()).includes("$7.00"))
  assert.ok(texts(quickView()).includes("42"))
  openTab(vi["tab.overview"])
  assert.equal(h.state.popoverClosed, 1)
  assert.equal(tabs().props.value, "overview")
  assert.equal(h.state.badges.at(-1), 0)
  success(current.id)
  assert.equal(h.state.notifications.length, 0, "the open session does not notify")
  success(background.id)
  success(background.id)
  assert.equal(h.state.notifications.length, 1, "background completion notifies once")
  assert.equal(h.state.notifications[0].sessionId, "back")
  assert.equal(h.state.notifications[0].server, "local")
  assert.equal(h.state.notifications[0].sound, true)
  assert.match(h.state.notifications[0].body, /Back/)
  assert.equal(h.state.badges.at(-1), 1)
  assert.ok(JSON.stringify(tabs().props).includes(vi["tab.activityShort"] + " (1)"))
  const badge = trigger()
  assert.equal(badge.props.text, "1")
  badge.props.onPress({})
  assert.ok(texts(quickView()).includes(vi["activity.completed"]))
  openTab(vi["tab.activityShort"])
  assert.equal(h.state.popoverClosed, 2)
  assert.deepEqual(h.state.layout.at(-1), ["panel", "usage"])
  assert.ok(texts(render()).includes(vi["activity.completed"]))
  find(render(), (node) => node.props?.label === "Back").props.onPress({})
  assert.equal(h.state.tabs.at(-1).sessionId, "back")
  h.state.routed = background
  h.state.routedChanged.Fire(background)
  assert.equal(h.state.badges.at(-1), 0)
  assert.ok(!texts(render()).includes(vi["activity.completed"]))
  assert.equal(trigger().kind, "iconButton")
  h.stores.notifyDone.Set(false)
  h.eventSignals.get("session.execution.succeeded").Fire({ serverId: "local", data: { sessionID: "quiet" } })
  assert.equal(h.state.notifications.length, 1, "turning the store off silences notifications")
  h.stores.notifyDone.Set(true)
})

test("session outline follows the timeline and jumps to the prompt on the right server", async () => {
  const h = harness([])
  const session = { id: "shared", title: "Remote session", serverId: "remote", version: 1 }
  h.state.sessions.set(session.id, session)
  h.state.routed = session
  h.state.turns = [
    { id: "t1", role: "user", messageId: "p1", text: "First\nquestion" },
    { id: "t2", role: "assistant", messageId: "a1", text: "First answer" },
    { id: "t3", role: "user", messageId: "p2", text: "Second question" },
  ]
  const jumps: unknown[] = []
  let anchor = "a1"
  let canJump = true
  Object.assign(h.ctx.services.Timeline, {
    ActiveMessage: () => anchor,
    ActiveMessageChanged: makeSignal(),
    Changed: makeSignal(),
    ScrollToMessage: (...args: unknown[]) => { jumps.push(args); return canJump },
  })
  h.ctx.services.Server.Resource = () => ({ status: "ready", generation: 1, json: { data: [
    { id: "a1", type: "assistant" }, { id: "p1", type: "user" },
  ] } })
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: session.id })
  const outline = () => find(render(), (node) => node.props?.key === "session-outline")
  assert.equal(outline().props.badge, "2")
  outline().props.onToggle({ open: true })
  const first = find(outline(), (node) => node.props?.key === "p1")
  assert.equal(first.props.label, "Lời nhắn đang xem · First question")
  const search = () => find(outline(), (node) => node.kind === "field")
  search().props.editor.SetText("  FIRST    ANSWER  ")
  assert.equal(outline().props.badge, "1")
  assert.equal(search().props.focusDown, "a1")
  assert.ok(!find(outline(), (node) => node.props?.key === "p1"))
  search().props.onSubmit({})
  assert.deepEqual(jumps.pop(), ["shared", "a1", { highlight: true }])
  find(outline(), (node) => node.props?.key === "a1").props.onPress({})
  assert.deepEqual(jumps.pop(), ["shared", "a1", { highlight: true }])
  search().props.editor.SetText("no such message")
  assert.ok(texts(outline()).includes(vi["outline.noResults"]))
  search().props.onSubmit({})
  assert.equal(jumps.length, 0)
  search().props.editor.SetText("")
  assert.equal(outline().props.badge, "2")
  const second = find(outline(), (node) => node.props?.key === "p2")
  second.props.onPress({})
  assert.deepEqual(jumps, [["shared", "p2", { highlight: true }]])
  anchor = "p2"
  h.ctx.services.Timeline.ActiveMessageChanged.Fire(anchor)
  assert.match(find(outline(), (node) => node.props?.key === "p2").props.label, /đang xem/)
  canJump = false
  find(render(), (node) => node.props?.text === vi["outline.jump"]).props.onPress({})
  assert.deepEqual(jumps.at(-1), ["shared", "p1", { highlight: true }])
  assert.equal(h.state.toastError, vi["outline.jumpFailed"])
  search().props.editor.SetText("First")
  const editor = search().props.editor
  h.state.routed = { ...session, serverId: "other" }
  h.state.routedChanged.Fire(h.state.routed)
  assert.equal(editor.Text(), "")
  second.props.onPress({})
  assert.equal(jumps.length, 2)
})

test("history search loads older sessions on demand and opens the matching message", async () => {
  const first = Array.from({ length: 10 }, (_, index) => makeSession({ id: `s${index}`, title: `Session ${index}`, time: { created: NOW, updated: NOW } }))
  const h = harness([...first, makeSession({ id: "match", title: "Other session", time: { created: NOW - 1, updated: NOW - 1 } })])
  const server = h.state.server
  h.state.routed = { id: "current", serverId: server }
  setup(h.ctx)
  await flush()
  const searched: string[] = []
  h.state.respond = (path: string, _method: string, _body: unknown, options: { server: string }) => {
    assert.equal(options.server, server)
    const id = path.split("/")[3]
    searched.push(id)
    if (id === "match" && path.endsWith("order=asc")) return { ok: true, json: {
      data: Array.from({ length: 5 }, (_, index) => ({ id: `match-${index}`, type: "user", text: `Needle ${index}` })),
      cursor: { next: "more-matches" },
    } }
    const data = id === "match" ? [{ id: "message-42", type: "assistant", content: [{ type: "tool", name: "shell",
      state: { status: "completed", input: { command: "rg needle" } } }] }]
      : id === "s0" ? [{ id: "first-hit", type: "user", text: "First needle" }] : []
    return { ok: true, json: { data } }
  }
  const jumps: unknown[] = []
  h.ctx.services.Tabs.Open = (spec: unknown) => { h.state.tabs.push(spec); return "tab-id" }
  h.ctx.services.Timeline.ScrollToMessage = (...args: unknown[]) => { jumps.push(args); return true }
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "current" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  find(render(), (node) => node.props?.key === "history-search").props.editor.SetText("needle")
  find(render(), (node) => node.props?.text === vi["history.run"]).props.onPress({})
  for (let i = 0; i < 10; i++) await flush()
  assert.deepEqual(searched, first.map((session) => session.id))
  const commandResult = (root: unknown) => find(root, (node) => node.props?.label === "Other session · rg needle")
  assert.ok(!commandResult(render()))
  find(render(), (node) => node.props?.text === vi["history.more"]).props.onPress({})
  await flush()
  assert.equal(searched.at(-1), "match")
  const firstHit = find(render(), (node) => node.props?.label === "Session 0 · First needle")
  assert.ok(firstHit)
  assert.equal(firstHit.props.role, "button")
  assert.equal(firstHit.props.focusable, true)
  assert.ok(texts(firstHit).includes("Session 0") && texts(firstHit).includes("First needle"))
  assert.ok(!find(render(), (node) => node.props?.text === vi["history.more"]))
  assert.ok(!commandResult(render()))
  assert.equal(searched.filter((id) => id === "match").length, 1)
  const matches = () => find(render(), (node) => node.props?.key === "match")
  find(matches(), (node) => node.props?.text === vi["history.moreMatches"]).props.onPress({})
  await flush()
  assert.equal(searched.filter((id) => id === "match").length, 2)
  const needleHit = find(matches(), (node) => node.props?.label === "Other session · Needle 0")
  assert.ok(needleHit)
  assert.ok(texts(needleHit).includes("Other session") && texts(needleHit).includes("Needle 0"))
  assert.ok(!find(matches(), (node) => node.props?.text === vi["history.moreMatches"]))
  const commandHit = commandResult(render())
  assert.ok(commandHit)
  assert.ok(texts(commandHit).some((text: string) => text.includes(vi["history.command"]) && text.includes("rg needle")))
  commandHit.props.onPress({})
  assert.deepEqual(h.state.tabs.at(-1), { sessionId: "match", server, focus: true })
  assert.deepEqual(jumps, [])
  h.state.routed = { id: "match", serverId: server }
  h.state.routedChanged.Fire(h.state.routed)
  assert.deepEqual(jumps, [["match", "message-42", { highlight: true }]])
})

test("full conversation search finds text beyond the timeline summary and jumps to the matching message", async () => {
  const h = harness([])
  const session = { id: "search-session", title: "Search", serverId: "remote", version: 1 }
  h.state.sessions.set(session.id, session)
  h.state.routed = session
  h.state.turns = [{ id: "t1", role: "user", messageId: "p1", text: "Short summary" }]
  const jumps: unknown[] = []
  h.ctx.services.Timeline.ActiveMessage = () => null
  h.ctx.services.Timeline.ScrollToMessage = (...args: unknown[]) => { jumps.push(args); return true }
  setup(h.ctx)
  await flush()
  const pages: string[] = []
  let finishPage: ((value: any) => void) | undefined
  let pause = false
  h.state.respond = (path: string, _method: string, _body: unknown, options: { server: string }) => {
    assert.equal(options.server, "remote")
    pages.push(path)
    if (pause) return new Promise((resolve) => { finishPage = resolve })
    if (path.endsWith("order=asc")) return { ok: true, json: { data: [{ id: "p1", type: "user", text: "Short summary" }], cursor: { next: "p+2" } } }
    assert.ok(path.endsWith("cursor=p%2B2"))
    return { ok: true, json: { data: [{ id: "old-answer", type: "assistant", content: [
      { type: "text", text: "```js\nconst result = 'deep match'\n```" },
      { type: "reasoning", text: "unexposed reasoning" },
      { type: "tool", name: "shell", state: { status: "completed", input: { command: "node check.js" },
        content: [{ type: "text", text: "Report: orange zebra" }] } },
    ] }] } }
  }
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const outline = () => find(panel.spec.render(h.view, { sessionId: session.id }), (node) => node.props?.key === "session-outline")
  outline().props.onToggle({ open: true })
  const search = () => find(outline(), (node) => node.kind === "field")
  const run = () => find(outline(), (node) => node.props?.text === vi["outline.fullSearch"]).props.onPress({})
  search().props.editor.SetText("DEEP MATCH")
  assert.ok(texts(outline()).includes(vi["outline.noResults"]))
  run()
  await flush()
  assert.equal(pages.length, 2)
  const hit = find(outline(), (node) => node.props?.key === "old-answer")
  assert.ok(texts(hit).some((text: string) => text.includes("deep match")))
  hit.props.onPress({})
  assert.deepEqual(jumps, [[session.id, "old-answer", { highlight: true }]])
  search().props.editor.SetText("orange zebra")
  run()
  await flush()
  const output = find(outline(), (node) => node.props?.key === "old-answer")
  assert.ok(texts(output).includes(vi["history.output"]))
  output.props.onPress({})
  assert.deepEqual(jumps.at(-1), [session.id, "old-answer", { highlight: true }])
  search().props.editor.SetText("unexposed reasoning")
  run()
  await flush()
  assert.ok(texts(outline()).includes(vi["outline.noFullResults"]))

  pause = true
  search().props.editor.SetText("deep match")
  run()
  await flush()
  search().props.editor.SetText("Short summary")
  finishPage?.({ ok: true, json: { data: [], cursor: { next: "late-page" } } })
  await flush()
  assert.equal(pages.length, 7)
  assert.ok(find(outline(), (node) => node.props?.key === "p1"))
  assert.ok(!find(outline(), (node) => node.props?.key === "old-answer"))
})

test("activity shows the latest 20 execution failures and opens the affected session on its server", async () => {
  const h = harness([])
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "current", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "activity" })
  const failed = h.eventSignals.get("session.execution.failed")
  for (let i = 0; i <= 20; i++) {
    failed.Fire({ serverId: "remote", data: { sessionID: "failed-" + i, error: { message: "Failure " + i } } })
  }

  const tree = render()
  const messages = texts(tree).filter((text) => text.startsWith("Failure "))
  assert.equal(messages.length, 20)
  assert.equal(messages[0], "Failure 20")
  assert.equal(messages.at(-1), "Failure 1")
  find(tree, (node) => node.kind === "button" && node.props.text === "failed-20").props.onPress({})
  assert.deepEqual(h.state.tabs, [{ sessionId: "failed-20", server: "remote", focus: true }])
  const saved = h.stores.failures.Get()
  assert.equal(saved.length, 20)
  assert.equal(saved[0].sessionId, "failed-20")
  assert.ok(!JSON.stringify(saved).includes("Failure 20"))
  h.state.confirm = true
  await find(tree, (node) => node.kind === "button" && node.props.text === vi["activity.clearFailures"]).props.onPress({})
  assert.deepEqual(h.stores.failures.Get(), [])
  assert.equal(delayed.length, 0, "failures on another server do not schedule overview refreshes")
})

test("message menu forks before the selected message and opens the child", async () => {
  const h = harness([])
  h.state.sessions.set("source", { serverId: "remote" })
  setup(h.ctx)
  await flush()
  h.state.respond = (path: string, method: string, body: unknown, options: unknown) => {
    assert.equal(method, "POST")
    assert.equal(path, "/api/session/source/fork")
    assert.deepEqual(body, { before: "message-1" })
    assert.deepEqual(options, { server: "remote" })
    return { ok: true, json: { data: { id: "child" } } }
  }
  const menu = contribution(h, "menuItem", (spec: any) => spec.id === "fork-before")
  menu.spec.run("message-1", { sessionId: "source" })
  await flush()
  assert.deepEqual(h.state.tabs, [{ sessionId: "child", server: "remote", focus: true }])
})

test("settings JSON round-trips and invalid input does not overwrite settings", async () => {
  const h = harness([])
  setup(h.ctx)
  await flush()
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const press = (key: string) => find(page.spec.render(h.view, {}), (node) => node.kind === "button" && node.props.text === vi[key]).props.onPress({})
  const densityControl = () => find(page.spec.render(h.view, {}), (node) => node.kind === "segmented")
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  assert.equal(panel.spec.render(h.view, { sessionId: "none" }).props.pad, 14)
  densityControl().props.onChange({ value: "compact" })
  assert.equal(h.stores.density.Get(), "compact")
  assert.equal(panel.spec.render(h.view, { sessionId: "none" }).props.pad, 10)
  h.stores.beamSpeed.Set(135)
  await press("settings.export")
  const exported = JSON.parse(h.state.clipboard)
  assert.equal(exported.beamSpeed, 135)
  assert.equal(exported.density, "compact")
  assert.ok(!("failures" in exported))
  h.stores.beamSpeed.Set(100)
  densityControl().props.onChange({ value: "comfortable" })
  assert.equal(panel.spec.render(h.view, { sessionId: "none" }).props.pad, 14)
  h.state.confirm = true
  h.state.prompt = JSON.stringify({ ...exported, beamSpeed: 999 })
  await press("settings.import")
  assert.equal(h.stores.beamSpeed.Get(), 100)
  assert.equal(h.state.toastError, vi["settings.importError"])
  h.state.prompt = JSON.stringify({ ...exported, density: "tiny" })
  await press("settings.import")
  assert.equal(h.state.toastError, vi["settings.importError"])
  assert.equal(h.stores.density.Get(), "comfortable")
  h.state.prompt = JSON.stringify(exported)
  await press("settings.import")
  assert.equal(h.stores.beamSpeed.Get(), 135)
  assert.equal(h.stores.density.Get(), "compact")
  assert.equal(panel.spec.render(h.view, { sessionId: "none" }).props.pad, 10)
})

test("overview displays real Go allowance windows when returned by the server", async () => {
  const h = harness([])
  const window = { percent: 37, limited: false, resetsAt: NOW }
  h.state.quota = { status: "ready", generation: 1, json: { data: { go: { rolling: window, weekly: window, monthly: window } } } }
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "current", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const labels = texts(render())
  assert.ok(labels.includes(vi["quota.title"]))
  assert.ok(labels.includes(vi["quota.weekly"]))
  assert.equal(labels.filter((text) => text.includes("37%")).length, 3)
})

test("panel renders session details, overview, range filter, stale error and empty chart states", async () => {
  const roots = [
    makeSession({
      id: "s1",
      title: "Session one",
      cost: 2,
      tokens: { input: 100, output: 50, reasoning: 10, cache: { read: 800, write: 50 } },
      model: { providerID: "magpie", id: "m1" },
      time: { created: NOW - DAY, updated: NOW - DAY },
    }),
    makeSession({
      id: "s2",
      title: "Old session",
      cost: 10,
      tokens: { input: 10, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      model: { providerID: "magpie", id: "m2" },
      time: { created: NOW - 20 * DAY, updated: NOW - 20 * DAY },
    }),
    makeSession({ id: "kid", parentID: "s1", cost: 0.5, time: { created: NOW, updated: NOW } }),
  ]
  const h = harness(roots)
  h.state.sessions.set("s1", {
    id: "s1",
    version: 3,
    title: "Session one",
    cost: 2,
    usage: { input: 10, output: 50, reasoning: 10, cacheRead: 900, cacheWrite: 0 },
    usageProviderId: "magpie",
    usageModelId: "m1",
    providerId: "magpie",
    modelId: "m1",
  })
  h.state.models.set("magpie/m1", { modelName: "Model One", providerName: "Provider One", contextLimit: 2000, outputLimit: 500 })
  h.state.models.set("magpie/m2", { modelName: "Model Two", providerName: "Provider Two", contextLimit: 1000 })
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const props = { sessionId: "s1", directory: "D:/" }
  const sessionTree = panel.spec.render(h.view, props)
  const sessionTexts = texts(sessionTree)
  assert.ok(sessionTexts.includes(vi["session.tokensTitle"]))
  assert.ok(sessionTexts.includes("Model One"))
  assert.ok(sessionTexts.includes("Provider One"))

  // Session missing from the overview shows dashes instead of last-step tokens.
  h.state.sessions.set("fresh", {
    id: "fresh",
    version: 1,
    cost: 0.25,
    usage: { input: 5000, output: 50, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    usageProviderId: "magpie",
    usageModelId: "m1",
  })
  const freshTexts = texts(panel.spec.render(h.view, { sessionId: "fresh", directory: "D:/" }))
  assert.ok(!freshTexts.includes(vi["session.tokensTitle"]), "no cumulative card before overview has the session")
  assert.ok(freshTexts.includes("—"))
  assert.ok(freshTexts.includes(vi["session.lastTurn"]))

  // Overview tab
  const tabNode = find(sessionTree, (node) => node.kind === "tabs")
  tabNode.props.onChange({ value: "overview" })
  let tree = panel.spec.render(h.view, props)
  let treeTexts = texts(tree)
  assert.ok(treeTexts.includes(vi["overview.note"]))
  assert.ok(treeTexts.includes(vi["overview.chartTitle"]))
  // Reports save through Workspace.SaveDownloadAsync as CSV and Markdown.
  find(tree, (node) => node.kind === "button" && node.props.text === vi["report.exportCsv"]).props.onPress({})
  await flush()
  assert.equal(h.state.downloads[0].name.endsWith(".csv"), true)
  assert.match(h.state.downloads[0].content, /^section,key,sessions,cost_usd/)
  find(tree, (node) => node.kind === "button" && node.props.text === vi["report.exportMarkdown"]).props.onPress({})
  await flush()
  assert.match(h.state.downloads[1].content, /^# Báo cáo Workbench/)
  assert.match(h.state.toasts.at(-1), /workbench-30d-/)
  // Switching the chart metric to tokens before history loads shows the empty token state.
  const metric = find(tree, (node) => node.kind === "segmented" && node.props?.items?.some((item: any) => item.id === "tokens"))
  metric.props.onChange({ value: "tokens" })
  assert.ok(texts(panel.spec.render(h.view, props)).includes(vi["overview.noTokens"]))
  metric.props.onChange({ value: "cost" })
  tree = panel.spec.render(h.view, props)
  treeTexts = texts(tree)
  const modelTable = find(tree, (node) => node.kind === "table" && node.props.columns.some((column: any) => column.key === "cache"))
  assert.ok(modelTable.props.rows.some((row: any) => row.name === "Model One" && row.cache === "84%"))
  const chart = find(tree, (node) => node.kind === "chart")
  assert.equal(chart.props.labels.length, 14)
  assert.equal(chart.props.series[0].values.reduce((a: number, b: number) => a + b, 0), 2)
  const table = find(tree, (node) => node.kind === "table")
  assert.deepEqual(table.props.rows.map((row: any) => row.name), ["Model Two", "Model One"])

  // 7-day filter counts only roots updated in the window.
  const segmented = find(tree, (node) => node.kind === "segmented")
  assert.equal(segmented.props.value, "30d")
  segmented.props.onChange({ value: "7d" })
  tree = panel.spec.render(h.view, props)
  treeTexts = texts(tree)
  assert.ok(treeTexts.includes("$2.00"))
  assert.ok(!treeTexts.includes("$12.00"))

  // Failed refresh keeps old data visible and explains it is stale.
  h.state.respond = () => ({ ok: false, status: 500, json: null, error: "boom" })
  const refresh = find(tree, (node) => node.kind === "iconButton" && node.props.icon === "refresh")
  await refresh.props.onPress({})
  await flush()
  tree = panel.spec.render(h.view, props)
  treeTexts = texts(tree)
  assert.ok(treeTexts.includes(vi["overview.error"].replace("{{message}}", "boom") + " " + vi["overview.stale"]))
  assert.ok(treeTexts.includes("$2.00"), "previous numbers stay on screen")

  // Offline server shows the localized offline message.
  h.state.live = false
  await find(tree, (node) => node.kind === "iconButton" && node.props.icon === "refresh").props.onPress({})
  await flush()
  treeTexts = texts(panel.spec.render(h.view, props))
  assert.ok(treeTexts.includes(vi["overview.error"].replace("{{message}}", vi["overview.offline"]) + " " + vi["overview.stale"]))

  // Free sessions: chart says no cost rather than no sessions.
  const free = harness([makeSession({ id: "f1", cost: 0, time: { created: NOW - DAY, updated: NOW - DAY } })])
  setup(free.ctx)
  await flush()
  const freePanel = contribution(free, "panel", (spec: any) => spec.id === "usage")
  const freeSession = freePanel.spec.render(free.view, props)
  find(freeSession, (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const freeTexts = texts(freePanel.spec.render(free.view, props))
  assert.ok(freeTexts.includes(vi["overview.noCost"]))
  assert.ok(!freeTexts.includes(vi["overview.empty"]))

  // Context popover renders for the session it was opened from.
  const pop = contribution(h, "popover", (spec: any) => spec.id === "context")
  const menu = pop.spec.render(h.view, { data: { sessionId: props.sessionId } })
  assert.ok(menu)
  assert.equal(menu.props.w, 300)
  assert.equal(menu.props.fill, "bg-base")
  assert.equal(menu.props.shadow, "floating")
  assert.equal(menu.props.maxH, 520)
  assert.ok(texts(menu).includes(vi["pill.title"]))
  assert.ok(texts(menu).includes("Model One"))
  assert.ok(texts(menu).includes("84%"), "cache hit uses the cumulative overview tokens")
  assert.ok(!texts(menu).includes("99%"), "not the last-step usage rate")
  assert.ok(texts(pop.spec.render(h.view, { data: { sessionId: "missing" } })).includes(vi["session.noSession"]))
  assert.equal(pop.spec.width, 300)
})

test("overview loads nothing when the server is offline and reports the error", async () => {
  const h = harness([makeSession({ id: "s1", cost: 1 })])
  h.state.live = false
  setup(h.ctx)
  await flush()
  assert.equal(h.state.requests.length, 0)
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const tree = panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(tree, (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const errorTexts = texts(panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" }))
  assert.ok(errorTexts.includes(vi["overview.error"].replace("{{message}}", vi["overview.offline"])))
  assert.ok(!errorTexts.join(" ").includes(vi["overview.stale"]))
})

test("language change re-registers translated titles and keeps locale catalogs in sync", async () => {
  const h = harness([makeSession({ id: "s1", cost: 1, time: { created: NOW - DAY, updated: NOW - DAY } })])
  setup(h.ctx)
  await flush()
  const oldPanel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const oldCommand = contribution(h, "command", (spec: any) => spec.id === "usage")
  const oldPopover = contribution(h, "popover", (spec: any) => spec.id === "context")
  assert.equal(oldPanel.spec.title, vi["panel.title"])

  h.state.locale = "en"
  h.i18nChanged.Fire({ id: "en" })
  const newPanel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const newCommand = contribution(h, "command", (spec: any) => spec.id === "usage")
  const newPage = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const newPopover = contribution(h, "popover", (spec: any) => spec.id === "context")
  assert.notEqual(newPanel, oldPanel)
  assert.equal(oldPanel.withdrawn, true)
  assert.equal(oldCommand.withdrawn, true)
  assert.equal(oldPopover.withdrawn, true)
  assert.equal(newPopover.spec.title, en["pill.title"])
  assert.equal(h.log.all.filter((item: any) => item.kind === "panel").length, 2)
  assert.equal(newPanel.spec.title, en["panel.title"])
  assert.equal(newCommand.spec.title, en["command.usage"])
  assert.equal(newPage.spec.entries[0].title, en["settings.density"])
  const tree = newPanel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(tree, (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  assert.ok(texts(newPanel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })).includes(en["overview.note"]))

  // Both catalogs carry the same keys and placeholders.
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort())
  const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort().join(",")
  for (const key of Object.keys(vi)) assert.equal(placeholders(vi[key]), placeholders(en[key]), key)
})

test("live events refresh the panel and trigger a throttled reload", async () => {
  const h = harness([makeSession({ id: "s1", cost: 1 })])
  setup(h.ctx)
  await flush()
  assert.equal(h.state.requests.length, 1)
  assert.equal(delayed.length, 0)

  h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s1" } })
  assert.equal(delayed.length, 1)
  h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s1" } })
  assert.equal(delayed.length, 1, "bursts are coalesced")

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  find(panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" }), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const before = panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  assert.ok(texts(before).includes("$1.00"))

  h.state.now = NOW + 15000
  h.state.overview = [makeSession({ id: "s1", cost: 4 })]
  delayed.shift()!()
  await flush()
  assert.equal(h.state.requests.length, 2, "auto reloads after more than 10s")
  const textsAfter = texts(panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" }))
  assert.ok(textsAfter.includes("$4.00"))

  // Activity within 10 seconds defers the reload until the throttle expires.
  h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s1" } })
  delayed.shift()!()
  await flush()
  assert.equal(h.state.requests.length, 2)
  assert.equal(delayed.length, 1)
})

test("overview isolates paginated requests and stale totals when switching servers", async () => {
  const h = harness([])
  const requests: { path: string; server: string }[] = []
  let finishPage!: (value: unknown) => void
  h.state.respond = (path: string, _method: string, _body: unknown, options: { server: string }) => {
    requests.push({ path, server: options.server })
    if (options.server === "remote") return { ok: false, status: 503 }
    return new Promise((resolve) => { finishPage = resolve })
  }
  setup(h.ctx)
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  finishPage({ ok: true, json: { data: [makeSession({ id: "s1", cost: 12 })] } })
  await flush()
  assert.ok(texts(render()).includes("$12.00"))

  h.ctx.services.Server.Connected.Fire(true)
  h.state.server = "remote"
  h.state.serversChanged.Fire()
  assert.ok(!texts(render()).includes("$12.00"))
  h.state.server = "local"
  h.state.serversChanged.Fire()
  h.state.server = "remote"
  h.state.serversChanged.Fire()
  finishPage({ ok: true, json: { data: [], cursor: { next: "local-only" } } })
  await flush()
  assert.deepEqual(requests, ["local", "local", "remote", "remote"].map((server) => ({
    path: "/api/session?limit=100&order=desc", server,
  })))
  assert.ok(!texts(render()).includes("$12.00"))
  h.state.server = "local"
  h.state.serversChanged.Fire()
  finishPage({ ok: true, json: { data: [makeSession({ id: "s1", cost: 24 })] } })
  await flush()
  assert.ok(texts(render()).includes("$24.00"))
  assert.equal(requests.at(-1)?.server, "local")
})

test("overview stops when the server repeats a pagination cursor", async () => {
  const h = harness([])
  h.state.respond = () => ({ ok: true, json: { data: [], cursor: { next: "repeat" } } })
  setup(h.ctx)
  await flush()
  assert.equal(h.state.requests.length, 2)
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  assert.ok(texts(render()).some((text) => text.includes("Repeated session cursor")))
})

test("overview lets a slow automatic refresh finish during continued activity", async () => {
  const h = harness([])
  setup(h.ctx)
  await flush()
  let finishPage!: (value: unknown) => void
  h.state.respond = () => new Promise((resolve) => { finishPage = resolve })
  for (const elapsed of [15000, 30000, 45000]) {
    h.state.now = NOW + elapsed
    h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s1" } })
    delayed.shift()!()
  }
  assert.equal(h.state.requests.length, 2)
  h.state.overview = [makeSession({ id: "s1", cost: 7 })]
  h.state.respond = null
  finishPage({ ok: true, json: { data: [makeSession({ id: "s1", cost: 1 })] } })
  await flush()
  assert.equal(h.state.requests.length, 3, "queued activity triggers one follow-up after the slow response")
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const output = texts(render())
  assert.ok(output.includes("$7.00"))
  assert.ok(output.includes(vi["overview.byModel"]))
})

test("queued activity waits for the overview throttle after a fast response", async () => {
  const h = harness([])
  let finishPage!: (value: unknown) => void
  h.state.respond = () => new Promise((resolve) => { finishPage = resolve })
  setup(h.ctx)
  const usage = h.eventSignals.get("session.usage.updated")
  usage.Fire({ serverId: "remote", data: { sessionID: "s1" } })
  assert.equal(delayed.length, 0)
  usage.Fire({ serverId: "local", data: { sessionID: "s1" } })
  h.state.now = NOW + 1000
  delayed.shift()!()
  h.state.respond = null
  finishPage({ ok: true, json: { data: [] } })
  await flush()
  assert.equal(h.state.requests.length, 1)
  assert.equal(delayed.length, 1)
  h.state.now = NOW + 10000
  delayed.shift()!()
  await flush()
  assert.equal(h.state.requests.length, 2)
})

test("large overview refreshes only changed sessions and keeps server totals separate", async (t) => {
  const h = harness([])
  const remote = Array.from({ length: 10000 }, (_, i) => makeSession({ id: "r" + i, cost: 1 }))
  const local = [makeSession({ id: "r0", cost: 200 })]
  const requests: { server: string; cursor: number }[] = []
  let resumeLocal!: () => void
  h.state.respond = async (path, _method, _body, options) => {
    const server = options.server
    const cursor = Number(new URL(path, "http://test.invalid").searchParams.get("cursor") ?? 0)
    requests.push({ server, cursor })
    if (requests.length === 1) await new Promise<void>((resolve) => { resumeLocal = resolve })
    const sessions = server === "remote" ? remote : local
    return { ok: true, json: {
      data: sessions.slice(cursor, cursor + 100),
      cursor: { next: cursor + 100 < sessions.length ? String(cursor + 100) : undefined },
    } }
  }
  setup(h.ctx)
  h.state.server = "remote"
  h.state.serversChanged.Fire()
  await flush()
  resumeLocal()
  await flush()
  assert.equal(requests.filter((request) => request.server === "remote").length, 100)
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "r0", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  find(render(), (node) => node.kind === "segmented").props.onChange({ value: "all" })
  assert.ok(texts(render()).includes("$10000"))

  const usage = h.eventSignals.get("session.usage.updated")
  for (let second = 1; second <= 30; second++) {
    h.state.now = NOW + second * 1000
    remote[0] = makeSession({ id: "r0", cost: 1 + second })
    usage.Fire({ serverId: "remote", data: { sessionID: "r0" } })
    usage.Fire({ serverId: "local", data: { sessionID: "r0" } })
    for (const run of delayed.splice(0)) run()
    await flush()
  }
  const background = requests.slice(101)
  assert.deepEqual(background, Array.from({ length: 3 }, () => ({ server: "remote", cursor: 0 })))
  assert.ok(texts(render()).includes("$10030"))
  t.diagnostic("10000 remote sessions: 100 initial pages, 3 background pages in 30s, remote total $10030")

  h.state.now = NOW + 40000
  remote.pop()
  h.eventSignals.get("session.deleted").Fire({ serverId: "remote", data: { sessionID: "r9999" } })
  delayed.shift()!()
  await flush()
  assert.equal(requests.length, 204, "a missing session reconciles against the complete history")
  assert.ok(texts(render()).includes("$10029"))
  t.diagnostic("Deleted session: full reconciliation removes $1 from the remote total")

  h.state.server = "local"
  h.state.serversChanged.Fire()
  await flush()
  assert.ok(texts(render()).includes("$200.00"))
  t.diagnostic("Switch back to local server: total $200 despite the same session id")
})

test("deletion during pagination wins over a stale page and matches a full reload", async (t) => {
  const overview = Array.from({ length: 101 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
  const h = harness(overview)
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  assert.ok(texts(render()).includes("$101.00"))

  let finishPage!: () => void
  h.state.respond = (path) => path.includes("cursor=")
    ? new Promise((resolve) => { finishPage = () => resolve({ ok: true, json: { data: [overview[100]] } }) })
    : { ok: true, json: { data: overview.slice(0, 100), cursor: { next: "100" } } }
  h.state.now = NOW + 10000
  h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s100" } })
  delayed.shift()!()
  await flush()
  h.state.overview = overview.slice(0, 100)
  h.eventSignals.get("session.deleted").Fire({ serverId: "local", data: { sessionID: "s100" } })
  finishPage()
  await flush()
  assert.ok(texts(render()).includes("$100.00"))
  assert.ok(!texts(render()).includes("$101.00"))

  h.state.respond = null
  h.ctx.services.Server.Connected.Fire(true)
  await flush()
  assert.ok(texts(render()).includes("$100.00"))
  t.diagnostic("Deleted session: stale page and full reload both yield $100 after removal")
})

test("HTTP error between background pages keeps totals intact until a full reload", async (t) => {
  const overview = Array.from({ length: 101 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
  const h = harness(overview)
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })

  const updated = overview.slice()
  updated[0] = makeSession({ id: "s0", cost: 11 })
  updated[100] = makeSession({ id: "s100", cost: 21 })
  h.state.respond = (path) => path.includes("cursor=")
    ? { ok: false, status: 503 }
    : { ok: true, json: { data: updated.slice(0, 100), cursor: { next: "100" } } }
  h.state.now = NOW + 10000
  const usage = h.eventSignals.get("session.usage.updated")
  for (const sessionID of ["s0", "s100"]) usage.Fire({ serverId: "local", data: { sessionID } })
  delayed.shift()!()
  await flush()
  assert.ok(texts(render()).some((text) => text.includes("HTTP 503")))
  assert.ok(texts(render()).includes("$101.00"))
  assert.ok(!texts(render()).includes("$111.00"))

  h.state.overview = updated
  h.state.respond = null
  h.state.now = NOW + 20000
  usage.Fire({ serverId: "local", data: { sessionID: "s0" } })
  delayed.shift()!()
  await flush()
  assert.ok(texts(render()).includes("$131.00"))
  assert.ok(!texts(render()).some((text) => text.includes("HTTP 503")))
  h.ctx.services.Server.Connected.Fire(true)
  await flush()
  assert.ok(texts(render()).includes("$131.00"))
  t.diagnostic("HTTP 503: previous $101 retained; recovery and full reload both yield $131")
})

test("overview reconciles when a changed session moves across pages", async (t) => {
  for (const overlap of [true, false]) {
    const overview = Array.from({ length: 101 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
    const h = harness(overview)
    setup(h.ctx)
    await flush()
    const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
    const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
    find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
    find(render(), (node) => node.kind === "segmented").props.onChange({ value: "all" })
    const assertTotals = () => {
      const output = texts(render())
      assert.ok(output.includes("101"), "session count")
      assert.ok(output.includes("$110.00"), "total after the moved session changes cost")
    }

    let pages = 0
    const reordered = [makeSession({ id: "s100", cost: 10 }), ...overview.slice(0, 100)]
    h.state.respond = (path) => {
      const offset = path.includes("cursor=") ? 100 : 0
      const data = pages === 0 ? overview.slice(0, 100)
        : pages === 1 ? (overlap ? [overview[99]] : [])
        : reordered.slice(offset, offset + 100)
      pages++
      return { ok: true, json: { data, cursor: { next: offset === 0 ? "100" : undefined } } }
    }
    h.state.now = NOW + 10000
    h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s100" } })
    delayed.shift()!()
    await flush()
    assertTotals()
    assert.equal(pages, 4, "one reconciliation from the first page")

    h.state.respond = null
    h.state.overview = reordered
    h.ctx.services.Server.Connected.Fire(true)
    await flush()
    assertTotals()
    if (overlap) {
      pages = 0
      h.state.respond = (path) => {
        pages++
        return path.includes("cursor=")
          ? { ok: true, json: { data: [reordered[99]] } }
          : { ok: true, json: { data: reordered.slice(0, 100), cursor: { next: "100" } } }
      }
      h.ctx.services.Server.Connected.Fire(true)
      await flush()
      assert.equal(pages, 4, "persistent overlaps stop after one retry")
      assert.ok(texts(render()).some((text) => text.includes("Session pagination changed during refresh")))
      assertTotals()
      t.diagnostic("Persistent overlap: retained 101 sessions and $110 after one retry")
    }
    t.diagnostic(`Pagination with ${overlap ? "an overlapping row" : "an omitted changed row"}: 101 sessions and $110, matching a stable full reload`)
  }
})

test("a new session omitted by pagination is included before totals are published", async (t) => {
  for (const createdDuringLoad of [false, true]) {
    const overview = Array.from({ length: 101 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
    const h = harness(overview)
    setup(h.ctx)
    await flush()
    const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
    const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
    find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
    find(render(), (node) => node.kind === "segmented").props.onChange({ value: "all" })
    assert.ok(texts(render()).includes("101"))

    const current = [makeSession({ id: "new", cost: 10 }), ...overview]
    let pages = 0
    let finishPage!: () => void
    h.state.respond = (path) => {
      const offset = path.includes("cursor=") ? 100 : 0
      const snapshot = pages++ < 2 ? overview : current
      const response = { ok: true, json: {
        data: snapshot.slice(offset, offset + 100),
        cursor: { next: offset === 0 ? "100" : undefined },
      } }
      if (pages === 2 && createdDuringLoad) {
        return new Promise((resolve) => { finishPage = () => resolve(response) })
      }
      return response
    }
    const create = () => h.eventSignals.get("session.created").Fire({ serverId: "local", data: { sessionID: "new" } })
    h.state.now = NOW + 10000
    if (createdDuringLoad) {
      h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s100" } })
      delayed.shift()!()
      await flush()
      create()
      finishPage()
    } else {
      create()
      delayed.shift()!()
    }
    await flush()
    assert.equal(pages, 4, "retry from page one even without an overlapping row")
    const assertTotals = () => {
      assert.ok(texts(render()).includes("102"))
      assert.ok(texts(render()).includes("$111.00"))
    }
    assertTotals()
    h.state.respond = null
    h.state.overview = current
    h.ctx.services.Server.Connected.Fire(true)
    await flush()
    assertTotals()
  }
  t.diagnostic("Creation before and between pages: 102 sessions and $111, matching a stable full reload")
})

test("overview includes an existing session updated between pages without an overlap", async (t) => {
  const overview = Array.from({ length: 102 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
  const h = harness(overview)
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  find(render(), (node) => node.kind === "segmented").props.onChange({ value: "all" })
  assert.ok(texts(render()).includes("$102.00"))

  const reordered = [makeSession({ id: "s101", cost: 10 }), ...overview.slice(0, 101)]
  let pages = 0
  let finishPage!: () => void
  h.state.respond = (path) => {
    const offset = path.includes("cursor=") ? 100 : 0
    const snapshot = pages++ < 2 ? overview.slice(0, 101) : reordered
    const response = { ok: true, json: {
      data: snapshot.slice(offset, offset + 100),
      cursor: { next: offset === 0 ? "100" : undefined },
    } }
    if (pages === 2) return new Promise((resolve) => { finishPage = () => resolve(response) })
    return response
  }
  h.state.now = NOW + 10000
  const usage = h.eventSignals.get("session.usage.updated")
  usage.Fire({ serverId: "local", data: { sessionID: "s100" } })
  delayed.shift()!()
  await flush()
  usage.Fire({ serverId: "local", data: { sessionID: "s101" } })
  finishPage()
  await flush()
  assert.equal(pages, 4, "the late update requires a retry from the first page")
  const assertTotals = () => {
    assert.ok(texts(render()).includes("102"))
    assert.ok(texts(render()).includes("$111.00"))
  }
  assertTotals()

  h.state.respond = null
  h.state.overview = reordered
  h.ctx.services.Server.Connected.Fire(true)
  await flush()
  assertTotals()
  t.diagnostic("Existing session updated between pages without overlap: 102 sessions and $111, matching a full reload")
})

for (const heldPage of [1, 2]) {
  test("overview retries a stale cost when page " + heldPage + " is in flight", async (t) => {
    const overview = Array.from({ length: 101 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
    const h = harness(overview)
    setup(h.ctx)
    await flush()
    const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
    const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
    find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
    find(render(), (node) => node.kind === "segmented").props.onChange({ value: "all" })
    assert.ok(texts(render()).includes("$101.00"))

    const updated = [makeSession({ id: "s0", cost: 10 }), ...overview.slice(1)]
    let pages = 0
    let finishPage!: () => void
    h.state.respond = (path) => {
      const offset = path.includes("cursor=") ? 100 : 0
      const snapshot = pages++ < heldPage ? overview : updated
      const response = { ok: true, json: {
        data: snapshot.slice(offset, offset + 100),
        cursor: { next: offset === 0 ? "100" : undefined },
      } }
      if (pages === heldPage) return new Promise((resolve) => { finishPage = () => resolve(response) })
      return response
    }
    h.state.now = NOW + 10000
    const usage = h.eventSignals.get("session.usage.updated")
    usage.Fire({ serverId: "local", data: { sessionID: "s100" } })
    delayed.shift()!()
    await flush()
    usage.Fire({ serverId: "local", data: { sessionID: "s0" } })
    finishPage()
    await flush()
    assert.equal(pages, heldPage + 2, "retry when an updated session has a stale row")
    const assertTotals = () => {
      assert.ok(texts(render()).includes("101"))
      assert.ok(texts(render()).includes("$110.00"))
    }
    assertTotals()

    h.state.respond = null
    h.state.overview = updated
    h.ctx.services.Server.Connected.Fire(true)
    await flush()
    assertTotals()
    t.diagnostic("Cost update while page " + heldPage + " is in flight: 101 sessions and $110, matching a full reload")
  })
}

for (const failure of ["HTTP 503", "Connection lost"]) {
  test("overview recovers from " + failure + " during a retry without another event", async (t) => {
    const overview = Array.from({ length: 101 }, (_, i) => makeSession({ id: "s" + i, cost: 1 }))
    const h = harness(overview)
    setup(h.ctx)
    await flush()
    const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
    const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
    find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
    find(render(), (node) => node.kind === "segmented").props.onChange({ value: "all" })

    let finishPage!: () => void
    let requests = 0
    h.state.respond = () => {
      if (++requests > 1) {
        if (failure === "HTTP 503") return { ok: false, status: 503 }
        throw new Error(failure)
      }
      return new Promise((resolve) => {
        finishPage = () => resolve({ ok: true, json: { data: overview.slice(0, 100), cursor: { next: "100" } } })
      })
    }
    h.state.now = NOW + 10000
    const usage = h.eventSignals.get("session.usage.updated")
    usage.Fire({ serverId: "local", data: { sessionID: "s0" } })
    delayed.shift()!()
    await flush()
    usage.Fire({ serverId: "local", data: { sessionID: "s0" } })
    delayed.shift()!()
    finishPage()
    await flush()
    assert.equal(requests, 2, "the stale response triggered a failed retry")
    assert.ok(texts(render()).some((text) => text.includes(failure)))
    assert.ok(texts(render()).includes("$101.00"))

    h.state.overview = [makeSession({ id: "s0", cost: 10 }), ...overview.slice(1)]
    h.state.respond = null
    h.state.now = NOW + 20000
    assert.equal(delayed.length, 1, "keep one refresh scheduled without a new activity event")
    delayed.shift()!()
    await flush()
    const assertTotals = () => {
      assert.ok(texts(render()).includes("101"))
      assert.ok(texts(render()).includes("$110.00"))
      assert.ok(!texts(render()).some((text) => text.includes(failure)))
    }
    assertTotals()
    assert.equal(delayed.length, 0, "a successful refresh clears the retry")
    h.ctx.services.Server.Connected.Fire(true)
    await flush()
    assertTotals()
    t.diagnostic(failure + " during retry: retained $101; recovered without an event to 101 sessions and $110, matching a full reload")
  })
}

test("an overview retry that fails after switching servers keeps its own queued work", async (t) => {
  const h = harness([makeSession({ id: "s0", cost: 1 })])
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s0", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const show = (server: string) => {
    h.state.server = server
    h.state.serversChanged.Fire()
  }
  let finishPage!: () => void
  let failRetry!: () => void
  let requestsOnA = 0
  let recovered = false
  const success = (cost: number) => ({ ok: true, json: { data: [makeSession({ id: "s0", cost })] } })
  const unavailable = { ok: false, status: 503 }
  h.state.respond = (_path, _method, _body, options) => {
    if (options.server === "remote") return success(200)
    if (++requestsOnA === 1) return new Promise((resolve) => { finishPage = () => resolve(success(1)) })
    if (requestsOnA === 2) return new Promise((resolve) => { failRetry = () => resolve(unavailable) })
    return recovered ? success(10) : unavailable
  }
  h.state.now = NOW + 10000
  const updateA = () => h.eventSignals.get("session.usage.updated").Fire({ serverId: "local", data: { sessionID: "s0" } })
  updateA()
  delayed.shift()!()
  updateA()
  delayed.shift()!()
  finishPage()
  await flush()
  assert.equal(requestsOnA, 2)

  show("remote")
  await flush()
  failRetry()
  await flush()
  assert.ok(texts(render()).includes("$200.00"))
  assert.ok(!texts(render()).some((text) => text.includes("HTTP 503")))

  // A can still be unavailable on the first request when switching back.
  show("local")
  await flush()
  assert.ok(texts(render()).includes("$1.00"))
  assert.equal(delayed.length, 1, "A retains a retry without another activity event")
  recovered = true
  h.state.now += 10000
  delayed.shift()!()
  await flush()
  assert.ok(texts(render()).includes("$10.00"))
  assert.ok(!texts(render()).some((text) => text.includes("HTTP 503")))
  h.ctx.services.Server.Connected.Fire(true)
  await flush()
  assert.ok(texts(render()).includes("$10.00"))
  t.diagnostic("A returned HTTP 503 while B was selected: B stayed at $200; A recovered to $10 without an activity event, matching a full reload")
})

test("working frame beam follows the routed session and its settings", async () => {
  const h = harness([])
  h.state.routed = { id: "s1", busy: false, status: "idle", version: 1 }
  setup(h.ctx)
  await flush()
  const activeShader = () => h.log.contributions.find((item: any) => item.kind === "windowShader")
  assert.deepEqual(h.state.shaderLoads, [], "shader loads lazily when first needed")
  assert.equal(activeShader(), undefined)

  h.state.routed.busy = true
  h.state.routed.status = "busy"
  h.state.sessionsChanged.Fire(h.state.routed)
  const first = activeShader()
  assert.ok(first)
  assert.equal(first.spec.target, "timeline")
  assert.equal(first.spec.shader, "shader-1")
  assert.equal(first.spec.clock, true)
  assert.equal(first.spec.pending, "unshaded")
  assert.equal(first.spec.uniforms.length, 37)
  assert.equal(first.spec.uniforms[32], 6)
  assert.deepEqual(first.spec.uniforms.slice(0, 4), [0.26, 0.52, 0.96, 1])
  assert.deepEqual(h.state.shaderLoads, ["beam.wgsl"])

  // Unrelated session updates keep the same contribution.
  h.state.sessionsChanged.Fire({ id: "other", busy: false })
  assert.equal(activeShader(), first)

  // Palette, speed and thickness update through stores from any window.
  h.stores.beamPalette.Set("neon")
  assert.equal(first.withdrawn, true)
  const neon = activeShader()
  assert.notEqual(neon, first)
  assert.equal(neon.spec.uniforms[32], 4)
  assert.deepEqual(neon.spec.uniforms.slice(0, 4), [0, 0.84, 0.98, 1])
  h.stores.beamSpeed.Set(50)
  const slow = activeShader()
  assert.equal(slow.spec.uniforms[33], 0.5)
  h.stores.beamThickness.Set(150)
  const thick = activeShader()
  assert.equal(thick.spec.uniforms[34], 1.5)
  assert.equal(thick.spec.uniforms[36], 0)
  h.stores.beamStyle.Set("breathe")
  assert.equal(activeShader().spec.uniforms[36], 1, "breathe style reaches the shader")
  h.stores.beamStyle.Set("flow")
  assert.deepEqual(h.state.shaderLoads, ["beam.wgsl"], "shader loads only once")

  // Waiting for the user switches to the slow amber cue; routing to an idle session stops it.
  const working = activeShader()
  h.state.routed.status = "waiting-permission"
  h.state.sessionsChanged.Fire(h.state.routed)
  const waiting = activeShader()
  assert.ok(waiting && waiting !== working)
  assert.equal(waiting.spec.uniforms[32], 5, "amber waiting palette")
  assert.deepEqual(waiting.spec.uniforms.slice(0, 4), [0.86, 0.35, 0.02, 0.35])
  assert.equal(waiting.spec.uniforms[33], 0.25, "waiting speed is slower and clamped")
  h.state.routed.status = "waiting-question"
  h.state.sessionsChanged.Fire(h.state.routed)
  assert.equal(activeShader(), waiting, "same amber cue for waiting-question")
  h.state.routed = { id: "s2", busy: false, status: "idle" }
  h.state.routedChanged.Fire(h.state.routed)
  assert.equal(activeShader(), undefined)
  h.state.routed = { id: "s2", busy: true, status: "busy" }
  h.state.routedChanged.Fire(h.state.routed)
  const resumed = activeShader()
  assert.ok(resumed && resumed !== waiting)
  assert.equal(resumed.spec.uniforms[32], 4, "back to the chosen palette")
  assert.equal(resumed.spec.uniforms[33], 0.5)

  // The master switch withdraws and restores it.
  h.stores.beam.Set(false)
  assert.equal(activeShader(), undefined)
  h.stores.beam.Set(true)
  assert.ok(activeShader())

  // Settings page exposes every effect control.
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  assert.deepEqual(
    page.spec.entries.map((entry: any) => entry.id),
    ["density", "summaryCards", "bgImage", "bgOpacity", "pill", "footer", "speed", "lightMode", "notifyDone", "budgetDaily", "budgetMonthly", "beam", "beamTarget", "beamPalette", "beamStyle", "beamSpeed", "beamThickness", "beamPreview"],
  )
  assert.deepEqual(
    walk(page.spec.render(h.view, {})).filter((node: any) => node.kind === "settingsList").map((node: any) => node.props.title),
    [vi["settings.appearanceGroup"], vi["settings.group"], vi["settings.budgetGroup"], vi["settings.beamGroup"]],
    "settings are grouped by purpose",
  )
  page.spec.renderActions(h.view).props.onPress({})
  assert.deepEqual(h.state.layout.at(-1), ["panel", "usage"], "header action opens the usage panel")
  const control = (id: string) => {
    const found = walk(page.spec.render(h.view, {})).find((node) => node.kind === "settingsRow" && node.props.id === id)
    assert.ok(found, "row exists: " + id)
    return found.children[0]
  }
  assert.equal(control("beam").props.checked, true)
  const target = control("beamTarget")
  assert.equal(target.kind, "select")
  assert.deepEqual(target.props.options.map((option: any) => option.value), ["content", "timeline", "sidebar"])
  assert.equal(target.props.value, "timeline")
  target.props.onChange({ value: "timeline" })
  assert.equal(h.stores.beamTarget.Get(), "timeline")
  assert.equal(activeShader().spec.target, "timeline")
  target.props.onChange({ value: "window" })
  assert.equal(h.stores.beamTarget.Get(), "timeline", "unknown areas are ignored")
  const palette = control("beamPalette")
  assert.equal(palette.kind, "select")
  assert.deepEqual(palette.props.options.map((option: any) => option.value), ["gemini", "aurora", "colorful", "neon", "pastel", "ember", "ice"])
  assert.equal(palette.props.value, "neon")
  assert.equal(palette.props.disabled, false)
  palette.props.onChange({ value: "aurora" })
  assert.equal(h.stores.beamPalette.Get(), "aurora")
  assert.equal(activeShader().spec.uniforms[32], 4)
  const speed = control("beamSpeed")
  assert.equal(speed.kind, "slider")
  assert.equal(speed.props.min, 25)
  assert.equal(speed.props.max, 200)
  assert.equal(speed.props.value, 50)
  speed.props.onChange({ numberValue: 75 })
  assert.equal(h.stores.beamSpeed.Get(), 75)
  assert.equal(activeShader().spec.uniforms[33], 0.75)
  const thickness = control("beamThickness")
  thickness.props.onChange({ numberValue: 125 })
  assert.equal(h.stores.beamThickness.Get(), 125)
  assert.equal(activeShader().spec.uniforms[34], 1.25)

  // Preview keeps the beam on while idle; reset turns preview off and restores defaults.
  h.state.routed.busy = false
  h.state.routed.status = "idle"
  h.state.sessionsChanged.Fire(h.state.routed)
  assert.equal(activeShader(), undefined)
  const beforePreview = delayed.length
  control("beamPreview").props.onChange({ checked: true })
  assert.ok(activeShader(), "preview attaches while idle")
  assert.equal(delayed.length, beforePreview + 1, "preview schedules its auto-off timer")
  const firstPreviewTimer = delayed[delayed.length - 1]
  control("beam").props.onChange({ checked: false })
  assert.equal(activeShader(), undefined, "master switch wins over preview")
  assert.equal(control("beamPreview").props.checked, false, "turning the beam off also ends preview")
  assert.equal(control("beamPalette").props.disabled, true)
  control("beam").props.onChange({ checked: true })
  assert.equal(activeShader(), undefined, "re-enabling the beam does not resurrect a cancelled preview")
  control("beamPreview").props.onChange({ checked: true })
  assert.ok(activeShader())
  const reset = find(page.spec.render(h.view, {}), (node) => node.kind === "button" && node.props.text === vi["settings.reset"])
  h.state.confirm = true
  await reset.props.onPress({})
  await flush()
  assert.equal(activeShader(), undefined, "reset ends preview")
  assert.equal(h.stores.beamPalette.Get(), "gemini")
  assert.equal(h.stores.beamSpeed.Get(), 100)
  assert.equal(h.stores.beamThickness.Get(), 100)
  assert.equal(h.stores.beamTarget.Get(), "timeline")
  assert.equal(control("beamPreview").props.checked, false)
  assert.equal(control("beamPalette").props.disabled, false)

  // A forgotten preview switches itself off when its timer fires; stale timers are ignored.
  control("beamPreview").props.onChange({ checked: true })
  assert.ok(activeShader())
  const previewTimer = delayed[delayed.length - 1]
  previewTimer()
  assert.equal(activeShader(), undefined, "preview auto-off")
  assert.equal(control("beamPreview").props.checked, false)
  control("beamPreview").props.onChange({ checked: true })
  const secondTimer = delayed[delayed.length - 1]
  firstPreviewTimer()
  assert.ok(activeShader(), "a cancelled timer from an earlier preview does nothing")
  secondTimer()
  assert.equal(activeShader(), undefined)
})

test("beam degrades quietly when shaders are unavailable", async () => {
  for (const mode of ["null", "throw"]) {
    const h = harness([])
    h.state.shaderResult = mode === "null" ? null : undefined
    h.state.shaderThrows = mode === "throw"
    h.state.routed = { id: "s1", busy: true, status: "busy", version: 1 }
    setup(h.ctx)
    await flush()
    assert.deepEqual(h.state.shaderLoads, ["beam.wgsl"])
    assert.equal(h.log.contributions.filter((item: any) => item.kind === "windowShader").length, 0)
    h.state.sessionsChanged.Fire(h.state.routed)
    assert.deepEqual(h.state.shaderLoads, ["beam.wgsl"], "a failed load is not retried on every event")
    const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
    assert.ok(page.spec.render(h.view, {}))
  }
})

test("reduced motion pauses the beam and disables preview", async () => {
  const h = harness([])
  h.state.reducedMotion = true
  h.state.routed = { id: "s1", busy: true, status: "busy", version: 1 }
  setup(h.ctx)
  await flush()
  const activeShader = () => h.log.contributions.find((item: any) => item.kind === "windowShader")
  assert.deepEqual(h.state.shaderLoads, [], "no shader work while reduced motion is on")
  assert.equal(activeShader(), undefined)
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const preview = () => {
    const row = walk(page.spec.render(h.view, {})).find((node) => node.kind === "settingsRow" && node.props.id === "beamPreview")
    return row.children[0]
  }
  assert.ok(texts(page.spec.render(h.view, {})).includes(vi["settings.beamReducedMotion"]))
  assert.equal(preview().props.disabled, true)

  // Turning reduced motion off brings the beam back; turning it on withdraws it again.
  h.state.reducedMotion = false
  h.state.reducedMotionChanged.Fire(false)
  assert.ok(activeShader())
  assert.equal(preview().props.disabled, false)
  assert.ok(!texts(page.spec.render(h.view, {})).includes(vi["settings.beamReducedMotion"]))
  h.state.reducedMotion = true
  h.state.reducedMotionChanged.Fire(true)
  assert.equal(activeShader(), undefined)
  assert.equal(preview().props.disabled, true)
})

const speedMessages: any[] = [
  {
    id: "u1",
    type: "user",
    time: { created: 500 },
  },
  {
    id: "a3",
    type: "assistant",
    time: { created: 20000, firstToken: 20500, streamed: 22500, completed: 22600 },
    tokens: { input: 250, output: 250, reasoning: 0, cache: { read: 0, write: 0 } },
    content: [],
    model: { providerID: "magpie", id: "m2" },
    cost: 0.02,
    error: "boom",
    retry: true,
  },
  {
    id: "a1",
    type: "assistant",
    time: { created: 1000, firstToken: 1300, streamed: 5300, completed: 5350 },
    tokens: { input: 100, output: 300, reasoning: 100, cache: { read: 900, write: 0 } },
    content: [
      { type: "reasoning", text: "r".repeat(200) },
      { type: "tool", time: { created: 6000, ran: 6100, completed: 9000 } },
    ],
    model: { providerID: "magpie", id: "m1" },
    cost: 0.01,
  },
  {
    id: "a2",
    type: "assistant",
    time: { created: 10000, firstToken: 10200, streamed: 13000, completed: 13050 },
    tokens: { input: 100, output: 200, reasoning: 0, cache: { read: 0, write: 100 } },
    content: [],
    model: { providerID: "magpie", id: "m1" },
  },
]

test("speed views distinguish failed loads and mark cached samples as stale", async () => {
  const h = harness([])
  h.state.routed = { id: "s1" }
  h.state.sessions.set("s1", { id: "s1", version: 1, cost: 0 })
  const failure = (path: string) => path.includes("/message")
    ? { ok: false, status: 503 }
    : { ok: true, json: { data: [] } }
  h.state.respond = failure
  setup(h.ctx)
  await flush()
  const pop = contribution(h, "popover", (spec: any) => spec.id === "speed")
  const render = () => texts(pop.spec.render(h.view, { data: { sessionId: "s1" } }))
  assert.ok(render().includes(vi["speed.loadError"]))
  assert.ok(!render().includes(vi["speed.empty"]))

  h.state.respond = null
  h.state.messages = speedMessages
  h.state.routedChanged.Fire()
  await flush()
  h.state.respond = failure
  h.state.now += 60000
  h.state.routedChanged.Fire()
  await flush()
  const stale = vi["speed.stale"].replace("{{time}}", new Date(NOW).toLocaleString("vi"))
  assert.ok(render().includes(stale))
  const gauge = contribution(h, "slot", (spec: any) => spec.id === "speed-gauge")
  const node = gauge.spec.render(h.view, { sessionId: "s1" })
  assert.ok(texts(node).includes("125.0 tok/s"))
  assert.ok(find(node, (child: any) => child.kind === "box").props.help.includes(stale))
})

test("speed pins each request to the routed server even for identical session ids", async () => {
  const h = harness([])
  const requests = new Map<string, (value: unknown) => void>()
  h.state.respond = (path, _method, _body, options) => path.includes("/message")
    ? new Promise((resolve) => requests.set(options.server, resolve))
    : { ok: true, json: { data: [] } }
  h.state.routed = { id: "s1", serverId: "local" }
  setup(h.ctx)
  h.state.routed = { id: "s1", serverId: "remote" }
  h.state.routedChanged.Fire()
  assert.deepEqual([...requests.keys()], ["local", "remote"])
  const gauge = contribution(h, "slot", (spec: any) => spec.id === "speed-gauge")
  const render = () => gauge.spec.render(h.view, { sessionId: "s1" })
  requests.get("remote")!({ ok: true, json: { data: speedMessages } })
  await flush()
  assert.ok(texts(render()).includes("125.0 tok/s"))
  requests.get("local")!({ ok: true, json: { data: [] } })
  await flush()
  assert.ok(texts(render()).includes("125.0 tok/s"))
})

test("speed gauge follows routed session speed and opens the session popover", async () => {
  const overview = [
    makeSession({
      id: "s1",
      cost: 1.25,
      tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 350, write: 0 } },
      model: { providerID: "magpie", id: "m2" },
    }),
  ]
  const h = harness(overview)
  h.state.routed = { id: "s1", busy: false, status: "idle", version: 1 }
  h.state.sessions.set("s1", {
    id: "s1",
    version: 1,
    cost: 1.25,
    usage: { input: 100, output: 50, reasoning: 0, cacheRead: 350, cacheWrite: 0 },
    usageProviderId: "magpie",
    usageModelId: "m2",
  })
  h.state.models.set("magpie/m1", { modelName: "Model One", providerName: "P", contextLimit: 1000 })
  h.state.models.set("magpie/m2", { modelName: "Model Two", providerName: "P", contextLimit: 1000 })
  h.state.messages = speedMessages
  h.state.turns = [
    { id: "t1", role: "user", steps: 0 },
    { id: "t2", role: "assistant", steps: 3 },
    { id: "t3", role: "user", steps: 0 },
  ]
  setup(h.ctx)

  const ring = contribution(h, "slot", (spec: any) => spec.id === "context-ring")
  const gauge = contribution(h, "slot", (spec: any) => spec.id === "speed-gauge")
  assert.ok(ring && gauge, "both composer slots are registered")
  assert.equal(gauge.spec.at, "composer.toolbar")
  assert.equal(h.state.requests[1], "/api/session/s1/message?type=assistant&limit=20&order=desc")

  const props = { sessionId: "s1", directory: "D:/", compact: false }
  const pop = contribution(h, "popover", (spec: any) => spec.id === "speed")
  assert.ok(pop)
  assert.equal(pop.spec.width, 300)
  assert.equal(pop.spec.title, vi["speed.title"])

  // While the first load is in flight the gauge stays hidden and the popover shows a loader.
  assert.equal(gauge.spec.render(h.view, props), null)
  assert.ok(texts(pop.spec.render(h.view, { data: { sessionId: "s1" } })).includes(vi["speed.loading"]))

  await flush()

  // Gauge: icon + latest speed, colored green above the fast threshold.
  const shown = renderSlot(h, gauge, props)
  assert.ok(shown)
  const button = find(shown, (node: any) => node.kind === "box")
  assert.equal(button.props.key, "workbench-speed-s1", "gauge button keeps the popover anchor key")
  assert.equal(button.props.role, "button")
  assert.equal(button.props.label, vi["speed.title"])
  assert.match(button.props.help, /125\.0 tok\/s/)
  const label = texts(shown).find((text: string) => /tok\/s/.test(text))
  assert.equal(label, "125.0 tok/s")
  const icon = find(shown, (node: any) => node.kind === "icon")
  assert.equal(icon.text, "clock")
  assert.equal(icon.props.color, "status-success")
  button.props.onPress({})
  const last = h.state.popovers[h.state.popovers.length - 1]
  assert.equal(last.id, "speed")
  assert.equal(last.anchorKey, button.props.key)
  assert.equal(last.side, "top")
  assert.equal(last.data.sessionId, "s1")

  // Narrow toolbars still show the latest speed.
  const compact = gauge.spec.render(h.view, { ...props, compact: true })
  assert.ok(compact)
  assert.ok(texts(compact).includes("125.0 tok/s"))

  // Context ring now shows its percentage inline when there is room, and stays compact otherwise.
  const ringTree = ring.spec.render(h.view, props)
  assert.ok(texts(ringTree).includes("50%"))
  assert.equal(texts(ring.spec.render(h.view, { ...props, compact: true })).length, 0)

  // Store toggle hides the gauge from any window; reset restores it.
  h.stores.speed.Set(false)
  assert.equal(gauge.spec.render(h.view, props), null)
  h.stores.speed.Set(true)
  assert.ok(gauge.spec.render(h.view, props))

  // Session statistics popover.
  const menu = pop.spec.render(h.view, { data: { sessionId: "s1" } })
  assert.equal(menu.props.w, 300)
  assert.equal(menu.props.fill, "bg-base")
  assert.equal(menu.props.shadow, "floating")
  const menuTexts = texts(menu)
  assert.ok(menuTexts.includes(vi["speed.title"]))
  assert.ok(menuTexts.includes(vi["speed.sampleScope"]))
  assert.ok(menuTexts.includes("2 / 3"), "user turns / assistant steps come from the timeline")
  assert.ok(menuTexts.includes("Model Two"))
  assert.ok(menuTexts.includes("500"), "total tokens use the session overview when available")
  assert.ok(menuTexts.includes("$1.25"))
  assert.ok(menuTexts.includes("100.0 tok/s"), "average speed")
  assert.ok(menuTexts.includes("125.0 tok/s"), "latest speed")
  assert.ok(menuTexts.includes("77.8%"), "cumulative cache hit rate")
  const charts = walk(menu).filter((node: any) => node.kind === "chart")
  assert.equal(charts.length, 2, "speed line and cache line")
  assert.deepEqual(charts[0].props.series[0].values, [100, 71.4, 125])
  assert.deepEqual(charts[0].props.labels, ["#1", "#2", "#3"])
  assert.equal(charts[1].props.series[0].values.length, 3)
  assert.deepEqual(charts[1].props.range, [0, 100])
  assert.ok(menuTexts.includes(vi["speed.chartBoth"]))
  assert.ok(menuTexts.some((text: string) => text.includes(vi["speed.seriesSpeed"])))
  assert.ok(menuTexts.some((text: string) => text.includes(vi["speed.seriesCache"])))
  const more = find(menu, (node: any) => node.kind === "collapsible")
  assert.ok(more)
  assert.equal(more.props.title, vi["speed.more"])
  assert.equal(more.props.open, false)
  assert.ok(menuTexts.includes(vi["speed.toolCalls"]))
  assert.ok(menuTexts.includes(vi["speed.byModel"]))
  assert.ok(menuTexts.includes("Model One · 2"))
  assert.ok(menuTexts.includes("Model Two · 1"))
  assert.ok(menuTexts.includes("3.0s"), "tool time")
  more.props.onToggle({ open: true })
  assert.equal(find(pop.spec.render(h.view, { data: { sessionId: "s1" } }), (node: any) => node.kind === "collapsible").props.open, true)

  // Unknown sessions still get a friendly message.
  assert.ok(texts(pop.spec.render(h.view, { data: { sessionId: "missing" } })).includes(vi["session.noSession"]))

  // Switching to a session without assistant replies hides the gauge and explains the popover.
  h.state.routed = { id: "s2", busy: false, status: "idle", version: 1 }
  h.state.sessions.set("s2", { id: "s2", version: 1, cost: 0 })
  h.state.messages = []
  const beforeSwitch = h.state.requests.length
  h.state.routedChanged.Fire(h.state.routed)
  await flush()
  assert.equal(h.state.requests.length, beforeSwitch + 1)
  assert.equal(h.state.requests[h.state.requests.length - 1], "/api/session/s2/message?type=assistant&limit=20&order=desc")
  assert.equal(gauge.spec.render(h.view, { sessionId: "s2", directory: "D:/", compact: false }), null)
  assert.ok(texts(pop.spec.render(h.view, { data: { sessionId: "s2" } })).includes(vi["speed.empty"]))

  // Finishing a step refreshes the routed session speed, ignoring events for other sessions.
  h.state.now = NOW + 6000
  const beforeEnd = h.state.requests.length
  const timersBeforeEnd = delayed.length
  h.eventSignals.get("session.execution.succeeded").Fire({ serverId: "local", data: { sessionID: "other" } })
  await flush()
  assert.equal(h.state.requests.length, beforeEnd)
  assert.equal(delayed.length, timersBeforeEnd + 1, "activity schedules one debounce timer")
  const pendingActivity = delayed[delayed.length - 1]
  h.eventSignals.get("session.execution.succeeded").Fire({ serverId: "local", data: { sessionID: "s2" } })
  await flush()
  assert.equal(h.state.requests.length, beforeEnd + 1)
  assert.equal(delayed.length, timersBeforeEnd + 1, "pending activity is coalesced")

  // Activity within the throttle window does not hammer the API; after 4s it refreshes.
  h.state.messages = speedMessages
  const speedRequests = () => h.state.requests.filter((path: string) => path.includes("/message")).length
  pendingActivity()
  await flush()
  const beforeActivity = speedRequests()
  const timersBeforeStep = delayed.length
  h.eventSignals.get("session.step.ended").Fire({ serverId: "local", data: { sessionID: "s2" } })
  assert.equal(delayed.length, timersBeforeStep + 1, "activity is debounced")
  delayed[delayed.length - 1]()
  await flush()
  assert.equal(speedRequests(), beforeActivity, "throttled within 4 seconds")
  h.state.now = NOW + 20000
  h.eventSignals.get("session.step.ended").Fire({ serverId: "local", data: { sessionID: "s2" } })
  delayed[delayed.length - 1]()
  await flush()
  assert.equal(speedRequests(), beforeActivity + 1, "refresh after the throttle window")
  const s2Gauge = gauge.spec.render(h.view, { sessionId: "s2", directory: "D:/", compact: false })
  assert.ok(s2Gauge)
  assert.ok(texts(s2Gauge).some((text: string) => /tok\/s/.test(text)))

  // With the speed feature off, switching sessions fetches nothing; turning it back on loads right away.
  h.stores.speed.Set(false)
  h.state.requests.length = 0
  h.state.now = NOW + 30000
  h.state.routed = { id: "s3", busy: false, status: "idle", version: 1 }
  h.state.sessions.set("s3", { id: "s3", version: 1, cost: 0 })
  h.state.routedChanged.Fire(h.state.routed)
  await flush()
  assert.equal(h.state.requests.length, 0)
  h.stores.speed.Set(true)
  await flush()
  assert.equal(h.state.requests.length, 1)
  assert.match(h.state.requests[0], /\/api\/session\/s3\/message/)
  assert.ok(gauge.spec.render(h.view, { sessionId: "s3", directory: "D:/", compact: false }))

  // Reset restores the speed switch.
  h.stores.speed.Set(false)
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const reset = find(page.spec.render(h.view, {}), (node: any) => node.kind === "button" && node.props.text === vi["settings.reset"])
  h.state.confirm = true
  await reset.props.onPress({})
  await flush()
  assert.equal(h.stores.speed.Get(), true)
})

test("speed fetch is skipped when offline and never fires for unrouted sessions", async () => {
  const offline = harness([])
  offline.state.live = false
  offline.state.routed = { id: "s1", busy: false, status: "idle", version: 1 }
  setup(offline.ctx)
  await flush()
  assert.equal(offline.state.requests.length, 0)

  const idle = harness([makeSession({ id: "s1", cost: 1 })])
  setup(idle.ctx)
  await flush()
  assert.equal(idle.state.requests.length, 1, "overview only while no session is routed")
  idle.state.routed = { id: "s1", busy: false, status: "idle", version: 1 }
  idle.state.sessions.set("s1", { id: "s1", version: 1, cost: 1 })
  idle.state.messages = []
  const before = idle.state.requests.length
  idle.state.routedChanged.Fire(idle.state.routed)
  await flush()
  assert.equal(idle.state.requests.length, before + 1)
  assert.match(idle.state.requests[before], /\/api\/session\/s1\/message\?type=assistant&limit=20&order=desc$/)
})

test("overview groups usage by provider and agent", async () => {
  const date = { created: NOW, updated: NOW }
  const h = harness([
    makeSession({ id: "a", cost: 2, agent: "build", tokens: { input: 10, cache: { read: 90 } }, model: { providerID: "magpie", id: "m1" }, time: date }),
    makeSession({ id: "b", cost: 1, agent: "plan", tokens: { input: 5 }, model: { providerID: "other", id: "m2" }, time: date }),
  ])
  h.state.models.set("magpie/m1", { modelName: "Model One", providerName: "Provider One" })
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const tree = render()
  const cardByTitle = (title: string) => walk(tree).find((node) => node.kind === "col" &&
    node.children?.some((child: any) => child?.kind === "text" && child.text === title))
  const tableRows = (title: string) => {
    const card = cardByTitle(title)
    assert.ok(card, title)
    return find(card, (node) => node.kind === "table").props.rows
  }
  assert.deepEqual(tableRows(vi["overview.byProvider"]).map((row: any) => [row.name, row.sessions, row.cost, row.cache]), [
    ["Provider One", "1", "$2.00", "90%"],
    ["other", "1", "$1.00", "0%"],
  ])
  assert.deepEqual(tableRows(vi["overview.byAgent"]).map((row: any) => [row.name, row.sessions, row.cost]), [
    ["build", "1", "$2.00"],
    ["plan", "1", "$1.00"],
  ])
})

test("turn log filters by model and time range", async () => {
  const h = harness([])
  h.state.sessions.set("s1", { id: "s1", title: "S", status: "idle", serverId: "local", directory: "D:/", version: 1, messagesVersion: 1 })
  h.state.models.set("p/m1", { modelName: "Model One" })
  h.state.models.set("p/m2", { modelName: "Model Two" })
  const messages = [
    { id: "a3", type: "assistant", model: { providerID: "p", id: "m2" }, cost: 0.03 },
    { id: "u3", type: "user", time: { created: NOW - DAY } },
    { id: "a2", type: "assistant", model: { providerID: "p", id: "m1" }, cost: 0.02 },
    { id: "u2", type: "user", time: { created: NOW - 2 * DAY } },
    { id: "a1", type: "assistant", model: { providerID: "p", id: "m1" }, cost: 0.01 },
    { id: "u1", type: "user", time: { created: NOW - 20 * DAY } },
  ]
  h.ctx.services.Server.Resource = (path: string) => path.startsWith("/api/session/") && path.includes("/message")
    ? { status: "ready", generation: 1, json: { data: messages } }
    : { status: "ready", generation: 1, json: { data: null } }
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  const keys = () => walk(render()).filter((node) => node.kind === "collapsible" && /^u\d+$/.test(node.props.key)).map((node) => node.props.key)
  const modelSelect = () => find(render(), (node) => node.kind === "select" && node.props.key === "turn-model")
  const period = () => find(render(), (node) => node.kind === "segmented" && node.props.items.some((item: any) => item.id === "30d"))
  const turnFilter = () => find(render(), (node) => node.kind === "segmented" && node.props.items.some((item: any) => item.id === "errors"))

  assert.deepEqual(keys(), ["u3", "u2", "u1"])
  assert.deepEqual(modelSelect().props.options.map((option: any) => option.label), [vi["turn.allModels"], "Model One", "Model Two"])
  modelSelect().props.onChange({ value: "p/m1" })
  assert.deepEqual(keys(), ["u2", "u1"])
  period().props.onChange({ value: "7d" })
  assert.deepEqual(keys(), ["u2"])
  turnFilter().props.onChange({ value: "errors" })
  assert.deepEqual(keys(), [])
  assert.ok(texts(render()).includes(vi["turn.noMatches"]))
  period().props.onChange({ value: "all" })
  modelSelect().props.onChange({ value: "all" })
  assert.deepEqual(keys(), [])
  assert.ok(texts(render()).includes(vi["turn.noErrors"]))
})

test("Git status loads a file diff only after expanding that file", async () => {
  const h = harness([])
  h.state.sessions.set("s1", { id: "s1", title: "S", status: "idle", serverId: "local", directory: "D:/Work", version: 1, messagesVersion: 1 })
  h.state.diffStatus = "ready"
  const resources: string[] = []
  const statusVersions: any[] = []
  const diffVersions: any[] = []
  h.ctx.services.Server.Resource = (path: string, version: any) => {
    resources.push(path)
    if (path.startsWith("/api/vcs/status?")) {
      statusVersions.push(version)
      return { status: "ready", generation: 1, json: { data: [
        { file: "src/example.ts", status: "modified", additions: 7, deletions: 2 },
      ] } }
    }
    if (path.startsWith("/api/vcs/diff")) {
      diffVersions.push(version)
      if (h.state.diffStatus === "error") return { status: "error", generation: 1, json: null }
      return { status: "ready", generation: 1, json: { data: [
        { file: "src/example.ts", patch: "@@ -1 +1 @@\n-old\n+new", additions: 1, deletions: 1, status: "modified" },
      ] } }
    }
    if (path.startsWith("/api/vcs/branch?")) return { status: "ready", generation: 1, json: { data: ["main"] } }
    if (path.startsWith("/api/worktree?")) return { status: "ready", generation: 1, json: [] }
    if (path.startsWith("/api/vcs?")) return { status: "ready", generation: 1, json: { branch: { current: "main" } } }
    return { status: "ready", generation: 1, json: { data: [] } }
  }
  setup(h.ctx)
  await flush()

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/Work" })
  find(render(), (node) => node.props?.key === "git-branches").props.onToggle({ open: true })
  assert.ok(!resources.some((path) => path.startsWith("/api/vcs/diff")))
  const fileRow = () => find(render(), (node) => node.kind === "row" && node.props?.label === "src/example.ts")
  fileRow().props.onPress({})
  const opened = render()
  assert.ok(resources.includes("/api/vcs/diff?location%5Bdirectory%5D=D%3A%2FWork"))
  const code = find(opened, (node) => node.kind === "code")
  assert.ok(code)
  assert.equal(code.props.content, "@@ -1 +1 @@\n-old\n+new")
  assert.equal(code.props.language, "diff")

  fileRow().props.onPress({})
  assert.equal(find(render(), (node) => node.kind === "code"), undefined)
  const diffCountAfterClose = diffVersions.length
  render()
  assert.equal(diffVersions.length, diffCountAfterClose, "collapsing stops requesting the diff")

  // Cache keys follow session activity, not only branch events.
  assert.ok(String(statusVersions.at(-1)).endsWith(":1"))
  h.state.sessions.set("s1", { id: "s1", title: "S", status: "idle", serverId: "local", directory: "D:/Work", version: 2, messagesVersion: 1 })
  render()
  assert.ok(String(statusVersions.at(-1)).endsWith(":2"))

  h.state.diffStatus = "error"
  fileRow().props.onPress({})
  assert.ok(texts(render()).includes(vi["git.diffUnavailable"]))
})

test("14-day daily stats keep local midnights across a clock change", async () => {
  const now = Date.UTC(2026, 3, 5, 12, 0, 0)
  const changeAt = now - 5 * DAY
  const offset = (at: number) => (at < changeAt ? 3600 : 7200)
  const h = harness([])
  h.state.now = now
  h.ctx.services.System.UtcOffset = offset
  const paths: string[] = []
  h.state.sessionStats = (path: string) => {
    paths.push(path)
    return { ok: true, status: 200, json: { data: { cost: 1, tokens: { input: 1 } } }, error: "" }
  }
  setup(h.ctx)
  await flush()
  await flush()
  assert.equal(paths.length, 1, "startup only loads today until the overview chart is opened")
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const props = { sessionId: "s1", directory: "D:/" }
  find(panel.spec.render(h.view, props), (node: any) => node.kind === "tabs").props.onChange({ value: "overview" })
  panel.spec.render(h.view, props)
  await flush()

  const urls = paths.filter((p) => p.startsWith("/api/experimental/session/stats")).map((p) => new URL("http://x" + p))
  assert.equal(urls.length, 15, "the overview chart loads the remaining 14 days on demand")
  const localDay = (ms: number) => Math.floor((ms + offset(ms) * 1000) / DAY)
  const days = new Set<number>()
  for (const url of urls) {
    const from = Number(url.searchParams.get("from"))
    const to = Number(url.searchParams.get("to"))
    assert.equal((from + offset(from) * 1000) % DAY, 0, "from is local midnight of that day")
    assert.equal(localDay(to - 1), localDay(from), "to is the next local midnight")
    days.add(localDay(from))
  }
  assert.equal(days.size, 14)
  assert.ok(urls.some((url) => offset(Number(url.searchParams.get("from"))) === 3600), "earlier days keep the old offset")
})

test("sidebar today follows its toggle and the home screen stays native", async () => {
  const recent = makeSession({
    id: "s1",
    cost: 3,
    tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 800, write: 50 } },
    time: { created: NOW - 1000, updated: NOW - 1000 },
  })
  const h = harness([recent])
  h.state.sessions.set("s1", {
    id: "s1",
    version: 1,
    cost: 3,
    usage: { input: 100, output: 50, reasoning: 0, cacheRead: 800, cacheWrite: 50 },
    usageProviderId: "magpie",
    usageModelId: "m1",
  })
  h.state.models.set("magpie/m1", { modelName: "M1", providerName: "P", contextLimit: 2000 })
  setup(h.ctx)
  await flush()

  const sidebar = contribution(h, "slot", (spec: any) => spec.at === "sidebar.footer")
  assert.equal(h.log.contributions.some((item: any) => item.kind === "slot" && item.spec.at === "session.header"), false, "the native session header stays untouched")
  assert.equal(h.log.contributions.some((item: any) => item.kind === "slot" && item.spec.at === "home.main"), false, "the native home screen stays untouched")

  const sidebarText = texts(sidebar.spec.render(h.view, {})).join(" ")
  assert.ok(sidebarText.includes(vi["today.title"]))
  assert.ok(sidebarText.includes("$3.00"))
  h.stores.summaryCards.Set(false)
  assert.equal(sidebar.spec.render(h.view, {}), null)
})

test("new settings export, import and reset including beam style and toggles", async () => {
  const h = harness([])
  setup(h.ctx)
  await flush()
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const press = (key: string) => find(page.spec.render(h.view, {}), (node) => node.kind === "button" && node.props.text === vi[key]).props.onPress({})
  h.stores.beamStyle.Set("breathe")
  await press("settings.export")
  const exported = JSON.parse(h.state.clipboard)
  assert.equal(exported.beamStyle, "breathe")
  assert.equal(exported.summaryCards, true)

  // Legacy exports without the new fields still import.
  const legacy = { ...exported }
  delete legacy.beamStyle
  delete legacy.summaryCards
  h.state.confirm = true
  h.state.prompt = JSON.stringify(legacy)
  await press("settings.import")
  assert.equal(h.stores.beamStyle.Get(), "breathe")
  h.state.prompt = JSON.stringify({ ...exported, beamStyle: "spin" })
  await press("settings.import")
  assert.equal(h.state.toastError, vi["settings.importError"])
  h.state.prompt = JSON.stringify(exported)
  await press("settings.import")
  assert.equal(h.stores.beamStyle.Get(), "breathe")
  await press("settings.reset")
  assert.equal(h.stores.beamStyle.Get(), "flow")
})

test("overview shows the cache ring and colored cache tile", async () => {
  const h = harness([
    makeSession({
      id: "s1",
      cost: 2,
      tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 800, write: 50 } },
    }),
  ])
  setup(h.ctx)
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "none", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  const tree = render()
  const ring = find(tree, (node) => node.kind === "progressCircle" && node.props.appearance === "indicator")
  assert.ok(ring)
  assert.equal(ring.props.percentage, 84)
  assert.ok(texts(tree).includes(vi["overview.cacheRing"]))
  assert.equal(walk(tree).filter((node) => node.kind === "settingsList").length, 0)
})

test("background image layer resolves workspace paths, URLs and respects opacity and clearing", async () => {
  const h = harness([])
  setup(h.ctx)
  await flush()
  const bg = contribution(h, "slot", (spec: any) => spec.id === "window-bg-image")
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  assert.equal(bg.spec.render(h.view, { directory: "D:/proj" }), null, "no image by default")

  const pickButton = () => find(
    page.spec.render(h.view, {}),
    (node) => node.kind === "button" && (node.props.text === vi["settings.bgImagePick"] || node.props.text === vi["settings.bgImageChange"]),
  )
  const button = (key: string) => () => find(
    page.spec.render(h.view, {}),
    (node) => node.kind === "button" && node.props.text === vi[key],
  )

  // Picked files are stored in the plugin data folder; the store keeps a short reference.
  h.state.pickedFiles = ["D:/proj/assets/pick.png"]
  h.state.readBytes["D:/proj/assets/pick.png"] = Uint8Array.from([137, 80, 78, 71])
  await pickButton().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "@plugin/bg-image.png")
  assert.deepEqual(Array.from(h.state.dataFiles["bg-image.png"]), [137, 80, 78, 71])
  h.state.pickedFiles = null
  await pickButton().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "@plugin/bg-image.png", "cancelling the picker keeps the current image")

  // A workspace image too large to inline is stored by its workspace-relative path.
  h.state.sessions.set("s1", { id: "s1", serverId: "local", directory: "D:/proj" })
  h.state.routed = { id: "s1", serverId: "local", busy: false, status: "idle" }
  h.state.pickedFiles = ["D:/proj/assets/big.jpg"]
  h.state.readBytes["D:/proj/assets/big.jpg"] = new Uint8Array(3000001)
  h.state.toastError = undefined
  await pickButton().props.onPress({})
  assert.equal(h.state.toastError, vi["settings.bgImageTooLarge"])
  h.state.pickedFiles = ["D:/proj/assets/small.png"]
  h.state.readBytes = { "assets/small.png": Uint8Array.from([137, 80, 78, 71]) }
  await pickButton().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "@plugin/bg-image.png", "workspace-relative bytes are read when the absolute path is refused")
  h.state.readBytes = {}
  h.state.pickedFiles = ["D:/proj/assets/big.jpg"]
  await pickButton().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "assets/big.jpg")
  // Files outside the workspace cannot be read by the sandbox: explain instead of storing a dead path.
  h.state.pickedFiles = ["C:/outside/secret.png"]
  h.state.toastError = undefined
  await pickButton().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "assets/big.jpg")
  assert.equal(h.state.toastError, vi["settings.bgImageOutside"])

  h.stores.bgImage.Set("assets/bg.jpg")
  const render = () => bg.spec.render(h.view, { directory: "D:/proj" })
  const tree = render()
  assert.equal(tree.props.opacity, 0.15)
  const image = find(tree, (node) => node.kind === "image")
  assert.deepEqual(image.props.image, { image: "ws:assets/bg.jpg" })
  assert.equal(image.props.fit, "cover")
  const withoutDirectory = find(bg.spec.render(h.view, {}), (node) => node.kind === "image")
  assert.deepEqual(withoutDirectory.props.image, { image: "ws:assets/bg.jpg" }, "workspace paths resolve without session props")

  // URLs and data URLs always go through Images.Load; failed images render nothing.
  h.stores.bgImage.Set("https://example.com/bg.png")
  assert.deepEqual(find(render(), (node) => node.kind === "image").props.image, { image: "load:https://example.com/bg.png" })
  assert.equal(h.state.imageSizes.at(-1), 2560)
  h.stores.lightMode.Set(true)
  render()
  assert.equal(h.state.imageSizes.at(-1), 1280, "light mode decodes background images at half size")
  h.stores.lightMode.Set(false)
  h.stores.bgImage.Set("data:image/png;base64,AAAA")
  assert.deepEqual(find(render(), (node) => node.kind === "image").props.image, { image: "load:data:image/png;base64,AAAA" })
  h.state.bgImageFailed = true
  assert.equal(render(), null)
  h.state.bgImageFailed = false

  // Opacity slider updates the store and clamps to 5..80.
  h.stores.bgImage.Set("assets/bg.jpg")
  const slider = () => find(page.spec.render(h.view, {}), (node) => node.kind === "slider" && node.props.value === h.stores.bgOpacity.Get() && node.props.max === 80)
  slider().props.onChange({ numberValue: 97 })
  assert.equal(h.stores.bgOpacity.Get(), 80)
  assert.equal(render().props.opacity, 0.8)
  slider().props.onChange({ numberValue: 40 })
  assert.equal(render().props.opacity, 0.4)

  // The URL button accepts URLs, rejects other schemes, and clears on blank input.
  h.state.toastError = undefined
  h.state.prompt = "https://example.com/a.jpg"
  await button("settings.bgImageUrl")().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "https://example.com/a.jpg")
  h.state.prompt = "file:///C:/secret.png"
  await button("settings.bgImageUrl")().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "https://example.com/a.jpg")
  assert.equal(h.state.toastError, vi["settings.bgImageError"])
  h.state.prompt = null
  await button("settings.bgImageUrl")().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "https://example.com/a.jpg", "cancelling keeps the current image")
  h.state.prompt = "   "
  await button("settings.bgImageUrl")().props.onPress({})
  assert.equal(h.stores.bgImage.Get(), "")
  assert.equal(render(), null)

  // Picked files load asynchronously from the plugin data folder into the image layer.
  h.stores.bgImage.Set("@plugin/bg-image.png")
  assert.equal(render(), null, "picked image appears once its bytes load")
  await flush()
  assert.deepEqual(find(render(), (node) => node.kind === "image").props.image, { image: "load:data:image/png;base64,iVBORw==" })
  // Picking another image with the same extension replaces the bytes behind the same reference.
  h.state.pickedFiles = ["D:/proj/assets/pick.png"]
  h.state.readBytes["D:/proj/assets/pick.png"] = Uint8Array.from([1, 2, 3])
  await pickButton().props.onPress({})
  assert.equal(render(), null)
  await flush()
  assert.deepEqual(find(render(), (node) => node.kind === "image").props.image, { image: "load:data:image/png;base64,AQID" })

  // Export/import round-trips the background; reset clears it.
  h.stores.bgImage.Set("assets/bg.jpg")
  h.stores.bgOpacity.Set(35)
  const press = (key: string) => find(page.spec.render(h.view, {}), (node) => node.kind === "button" && node.props.text === vi[key]).props.onPress({})
  await press("settings.export")
  const exported = JSON.parse(h.state.clipboard)
  assert.equal(exported.bgImage, "assets/bg.jpg")
  assert.equal(exported.bgOpacity, 35)
  h.stores.bgImage.Set("")
  h.state.confirm = true
  h.state.prompt = JSON.stringify(exported)
  await press("settings.import")
  assert.equal(h.stores.bgImage.Get(), "assets/bg.jpg")
  assert.equal(h.stores.bgOpacity.Get(), 35)
  h.stores.bgImage.Set("@plugin/bg-image.png")
  await press("settings.export")
  const exportedPicked = JSON.parse(h.state.clipboard)
  assert.equal(exportedPicked.bgImage, "data:image/png;base64,AQID", "picked images export as portable data URLs")
  h.state.confirm = true
  h.state.prompt = JSON.stringify(exportedPicked)
  await press("settings.import")
  assert.equal(h.stores.bgImage.Get(), "@plugin/bg-image.png", "imported data URLs are stored as files")
  h.state.prompt = JSON.stringify({ ...exported, bgOpacity: 200 })
  await press("settings.import")
  assert.equal(h.state.toastError, vi["settings.importError"])
  h.state.prompt = JSON.stringify({ ...exported, bgImage: 5 })
  await press("settings.import")
  assert.equal(h.state.toastError, vi["settings.importError"])
  h.state.toastError = undefined
  h.state.prompt = JSON.stringify({ ...exported, bgImage: "//evil.example/a.png" })
  await press("settings.import")
  assert.equal(h.state.toastError, vi["settings.importError"])
  await press("settings.reset")
  assert.equal(h.stores.bgImage.Get(), "")
  assert.equal(h.stores.bgOpacity.Get(), 15)

  // An older stored data URL is moved into the plugin data folder on startup.
  const h2 = harness([])
  h2.stores.bgImage = makeStore("data:image/png;base64,iVBORw==")
  setup(h2.ctx)
  await flush()
  assert.equal(h2.stores.bgImage.Get(), "@plugin/bg-image.png")
})

test("today cost and the 14-day chart follow message-level daily stats", async () => {
  const recent = makeSession({ id: "s1", cost: 13.57, time: { created: NOW - 1000, updated: NOW - 1000 } })
  const h = harness([recent])
  const today = Math.floor((NOW + OFFSET * 1000) / DAY)
  let failHistory = true
  h.state.sessionStats = (path: string) => {
    const url = new URL("http://x" + path)
    const day = Math.round((Number(url.searchParams.get("from")) + OFFSET * 1000) / DAY)
    if (failHistory && day === today - 1) return { ok: false, status: 503, json: null, error: "temporarily unavailable" }
    const cost = day === today ? 3.22 : day === today - 1 ? 10.35 : 0
    return {
      ok: true, status: 200,
      json: { data: { cost, tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 800, write: 0 } }, sessions: day === today ? 2 : 1 } },
      error: "",
    }
  }
  setup(h.ctx)
  await flush()
  await flush()

  const sidebar = contribution(h, "slot", (spec: any) => spec.at === "sidebar.footer")
  const sidebarText = texts(sidebar.spec.render(h.view, {})).join(" ")
  assert.ok(sidebarText.includes("$3.22"))
  assert.ok(!sidebarText.includes("$13.57"), "sessions spanning days are not charged wholly to today")
  assert.ok(sidebarText.includes("950"), "today tokens come from message-level stats")

  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  let tree = panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(tree, (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  tree = panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  await flush()
  failHistory = false
  h.state.now = NOW + 10000
  panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  await flush()
  tree = panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  const chart = find(tree, (node) => node.kind === "chart")
  assert.equal(chart.props.labels.length, 14)
  assert.deepEqual(chart.props.series[0].values.slice(-2), [10.35, 3.22])
  assert.ok(texts(tree).includes(vi["overview.todayCost"]))
  assert.ok(texts(tree).includes("$3.22"))

  // The Today filter shows the same message-level totals instead of whole-session costs.
  find(tree, (node) => node.kind === "segmented").props.onChange({ value: "today" })
  tree = panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  const todayTexts = texts(tree)
  assert.ok(todayTexts.filter((text) => text === "$3.22").length >= 2, "Today tile and total cost agree")
  assert.equal(todayTexts.filter((text) => text === "950").length >= 1, true, "Today filter uses message-level tokens")
  assert.equal(todayTexts.includes(vi["overview.byProvider"]), false)
  find(tree, (node) => node.kind === "button" && node.props.text === vi["report.exportCsv"]).props.onPress({})
  await flush()
  assert.match(h.state.downloads[0].content, /^total,,2,3\.22,950,/m)
  assert.match(h.state.downloads[0].content, /^day,[^,]+,,10\.35,,/m)

  // The quick overview popover shows the same message-level Today totals as the panel.
  const quick = contribution(h, "popover", (spec: any) => spec.id === "quick-overview")
  const quickTexts = texts(quick.spec.render(h.view, {}))
  assert.ok(quickTexts.includes("$3.22"), "quick overview uses today's message-level cost")
  assert.ok(!quickTexts.includes("$13.57"), "quick overview does not charge the whole session to today")
})

test("daily history retries after a transient network failure without another event", async () => {
  const h = harness([makeSession({ id: "s1", cost: 13.57, time: { created: NOW - 1000, updated: NOW - 1000 } })])
  const today = Math.floor((NOW + OFFSET * 1000) / DAY)
  let fail = true
  h.state.sessionStats = (path: string) => {
    const url = new URL("http://x" + path)
    const day = Math.round((Number(url.searchParams.get("from")) + OFFSET * 1000) / DAY)
    if (fail && day === today - 1) return { ok: false, status: 0, json: null, error: "network down" }
    return { ok: true, status: 200, json: { data: { cost: day === today ? 3.22 : day === today - 1 ? 10.35 : 0, tokens: {}, sessions: 1 } }, error: "" }
  }
  setup(h.ctx)
  await flush()
  await flush()
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "s1", directory: "D:/" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  render()
  await flush()
  assert.ok(delayed.length >= 1, "a failed history load schedules a retry")
  fail = false
  h.state.now = NOW + 10000
  for (const run of delayed.splice(0)) run()
  render()
  await flush()
  const chart = find(render(), (node) => node.kind === "chart")
  assert.equal(chart.props.labels.length, 14)
  assert.deepEqual(chart.props.series[0].values.slice(-2), [10.35, 3.22])
})

test("budget chips, light mode and a hidden window pause expensive effects", async () => {
  const h = harness([makeSession({ id: "s1", cost: 48, time: { created: Date.UTC(2026, 10, 30), updated: NOW } })])
  const monthStart = Date.UTC(2026, 11, 1) - OFFSET * 1000
  h.state.sessionStats = (path: string) => {
    const params = new URL("http://x" + path).searchParams
    const monthly = Number(params.get("from")) === monthStart && Number(params.get("to")) === NOW
    return { ok: true, status: 200, json: { data: { cost: monthly ? 9 : 8 } }, error: "" }
  }
  h.state.sessions.set("s1", { id: "s1", title: "Work", serverId: "local", directory: "D:/proj", version: 1 })
  h.state.routed = { id: "s1", busy: true, status: "busy", version: 1 }
  setup(h.ctx)
  await flush()

  const workspace = contribution(h, "slot", (spec: any) => spec.id === "composer-workspace-progress")
  const render = () => workspace.spec.render(h.view, { sessionId: "s1" })
  assert.ok(!texts(render()).some((text: string) => text.includes(vi["budget.day"])), "budget is off by default")

  h.stores.budgetDaily.Set(10)
  assert.ok(texts(render()).some((text: string) => text.includes(vi["budget.day"]) && text.includes("80%")), "80% warns near the composer")
  h.stores.budgetDaily.Set(8)
  const over = find(render(), (node) => node.kind === "row" && node.props?.key === "budget-day")
  assert.ok(over, "100% shows the over-budget chip")
  assert.equal(find(over, (node) => node.kind === "text").props.color, "status-danger")
  h.stores.budgetDaily.Set(0)
  h.stores.budgetMonthly.Set(10)
  assert.ok(texts(render()).some((text: string) => text.includes(vi["budget.month"]) && !text.includes("%")))
  await flush()
  assert.ok(texts(render()).some((text: string) => text.includes(vi["budget.month"]) && text.includes("90%")), "monthly budget uses only charges since local month start")
  h.stores.budgetMonthly.Set(0)
  assert.ok(!texts(render()).some((text: string) => text.includes(vi["budget.day"]) || text.includes(vi["budget.month"])))

  const activeShader = () => h.log.contributions.find((item: any) => item.kind === "windowShader")
  assert.ok(activeShader())
  h.stores.lightMode.Set(true)
  assert.equal(activeShader(), undefined, "light mode withdraws the beam")
  h.stores.lightMode.Set(false)
  assert.ok(activeShader())
  h.state.visibility.Fire(false)
  assert.equal(activeShader(), undefined, "hidden window withdraws the beam")
  h.state.visibility.Fire(true)
  assert.ok(activeShader(), "showing the window restores the beam")
})

test("daily budget falls back to session cost when message-level stats are unavailable", async () => {
  const h = harness([makeSession({ id: "s1", cost: 4, time: { created: NOW, updated: NOW } })])
  h.state.sessions.set("s1", { id: "s1", title: "Work", serverId: "local", directory: "D:/proj", version: 1 })
  h.state.routed = { id: "s1", busy: true, status: "busy", version: 1 }
  setup(h.ctx)
  await flush()
  h.stores.budgetDaily.Set(5)
  const workspace = contribution(h, "slot", (spec: any) => spec.id === "composer-workspace-progress")
  const shown = texts(workspace.spec.render(h.view, { sessionId: "s1" }))
  assert.ok(shown.some((text: string) => text.includes(vi["budget.day"]) && text.includes("80%")), "daily budget matches the Today tile fallback")
})

test("background image at the size limit exports and imports again", async () => {
  const h = harness([])
  h.stores.bgImage = makeStore("@plugin/bg-image.png")
  h.state.dataFiles["bg-image.png"] = new Uint8Array(2999976)
  setup(h.ctx)
  await flush()
  const page = contribution(h, "settingsPage", (spec: any) => spec.id === "workbench")
  const press = (key: string) => find(page.spec.render(h.view, {}), (node) => node.kind === "button" && node.props.text === vi[key]).props.onPress({})
  await press("settings.export")
  const exported = JSON.parse(h.state.clipboard)
  assert.ok(exported.bgImage.length <= 4000000)
  h.stores.bgImage.Set("")
  h.state.confirm = true
  h.state.prompt = JSON.stringify(exported)
  await press("settings.import")
  assert.equal(h.state.toastError, undefined, "a full-size exported image imports again")
  assert.equal(h.stores.bgImage.Get(), "@plugin/bg-image.png")
})

test("history search can be stopped mid-run", async () => {
  const first = Array.from({ length: 10 }, (_, index) => makeSession({ id: `s${index}`, title: `Session ${index}`, time: { created: NOW, updated: NOW } }))
  const h = harness(first)
  h.state.routed = { id: "current", serverId: h.state.server }
  setup(h.ctx)
  await flush()
  const requests: string[] = []
  let release: ((value: any) => void) | undefined
  h.state.respond = (path: string) => {
    requests.push(path)
    return new Promise((resolve) => { release = resolve })
  }
  const panel = contribution(h, "panel", (spec: any) => spec.id === "usage")
  const render = () => panel.spec.render(h.view, { sessionId: "current" })
  find(render(), (node) => node.kind === "tabs").props.onChange({ value: "overview" })
  find(render(), (node) => node.props?.key === "history-search").props.editor.SetText("needle")
  find(render(), (node) => node.props?.text === vi["history.run"]).props.onPress({})
  await flush()
  const progress = find(render(), (node) => node.kind === "text" && String(node.text).includes("0/10"))
  assert.ok(progress, "progress counter is shown while searching")
  find(render(), (node) => node.kind === "button" && node.props.text === vi["history.stop"]).props.onPress({})
  assert.ok(find(render(), (node) => node.props?.text === vi["history.run"]), "search returns to the run button")
  release!({ ok: true, json: { data: [{ id: "m1", type: "user", text: "Needle" }] } })
  await flush()
  await flush()
  assert.equal(requests.length, 1, "no further pages are requested after stopping")
  assert.ok(!find(render(), (node) => node.kind === "button" && node.props.text === vi["history.more"]), "stopped search does not offer more pages")
})
