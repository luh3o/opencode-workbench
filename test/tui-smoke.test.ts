import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { registerHooks } from "node:module"

const tsmod: any = await import("typescript")
const ts = tsmod.default ?? tsmod
const solidUrl = import.meta.resolve("solid-js/dist/solid.js")
const tuiUrl = new URL("../src/tui.tsx", import.meta.url).href

const PLUGIN_STUB = `
export const Plugin = { define(plugin) { return plugin } }
export const usePlugin = () => globalThis.__tuiCtx
`
const JSX_STUB = `
import { createComponent } from "solid-js"
export function jsx(type, props) {
  if (typeof type === "function") return createComponent(type, props)
  const raw = props || {}
  const { children, ...rest } = raw
  return { kind: type, props: rest, children }
}
export const jsxs = jsx
export const jsxDEV = jsx
export function Fragment(props) { return props.children ?? null }
`

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "solid-js") return { url: solidUrl, shortCircuit: true }
    if (specifier === "@opencode/plugin/tui") return { url: "data:text/javascript," + encodeURIComponent(PLUGIN_STUB), shortCircuit: true }
    if (specifier === "@opentui/solid/jsx-runtime" || specifier === "@opentui/solid/jsx-dev-runtime") {
      return { url: "data:text/javascript," + encodeURIComponent(JSX_STUB), shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === tuiUrl) {
      const source = readFileSync(new URL(url), "utf8")
      const out = ts.transpileModule(source, {
        fileName: "tui.tsx",
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          jsxImportSource: "@opentui/solid",
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText
      return { format: "module", source: out, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const Solid = await import(solidUrl)
const plugin = (await import(tuiUrl)).default as any

const DAY = 86400000
const NOW = Date.now()

function materialize(node: any): any {
  if (typeof node === "function") return materialize(node())
  if (Array.isArray(node)) {
    const out: any[] = []
    for (const item of node) {
      const value = materialize(item)
      if (value === null || value === undefined || value === false || value === true) continue
      if (Array.isArray(value)) out.push(...value)
      else out.push(value)
    }
    return out
  }
  if (node === null || node === undefined || typeof node !== "object") return node
  return { kind: node.kind, props: node.props, children: materialize(node.children) }
}

function collectText(node: any, out: string[] = []): string[] {
  if (node === null || node === undefined || node === false || node === true) return out
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, out)
    return out
  }
  if (typeof node === "object") collectText(node.children, out)
  return out
}

function findNode(node: any, pred: (node: any) => boolean): any {
  if (node === null || node === undefined || typeof node !== "object") return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findNode(item, pred)
      if (hit) return hit
    }
    return undefined
  }
  if (pred(node)) return node
  return findNode(node.children, pred)
}

function renderInRoot(fn: () => any) {
  let dispose = () => {}
  let value: any
  Solid.createRoot((d: () => void) => {
    dispose = d
    value = materialize(fn())
  })
  return { value, dispose }
}

function makeHarness() {
  const sessions = [
    {
      id: "s1",
      title: "Session one",
      cost: 1.5,
      tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 50, write: 0 } },
      model: { providerID: "magpie", id: "m1" },
      time: { created: NOW - 3600000, updated: NOW },
    },
    {
      id: "s2",
      title: "Old session",
      cost: 10,
      tokens: { input: 10, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      model: { providerID: "magpie", id: "m2" },
      time: { created: NOW - 40 * DAY, updated: NOW - 40 * DAY },
    },
    {
      id: "empty",
      title: "Empty",
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: NOW, updated: NOW },
    },
    {
      id: "costonly",
      title: "Cost only",
      cost: 0.5,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: NOW, updated: NOW },
    },
  ]
  const messages: Record<string, any[]> = {
    s1: [
      { type: "user" },
      { type: "assistant", model: { providerID: "magpie", id: "m1" }, tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 50, write: 0 } } },
    ],
  }
  const models = [
    { id: "m1", modelID: "m1", providerID: "magpie", name: "Model One", limit: { context: 1000, output: 500 } },
    { id: "m2", modelID: "m2", providerID: "magpie", name: "Model Two", limit: { context: 2000, output: 500 } },
  ]
  const handlers = new Map<string, Set<(...args: any[]) => void>>()
  const layers: any[] = []
  const routes: any[] = []
  const slots: any[] = []
  const nav: any[] = []
  const theme = {
    text: {
      base: "#fff",
      muted: "#aaa",
      faint: "#777",
      feedback: {
        error: { base: "#f00" },
        warning: { base: "#fa0" },
        success: { base: "#0f0" },
        info: { base: "#0af" },
      },
    },
    background: { raised: { base: "#111" } },
  }
  const ctx: any = {
    theme,
    data: {
      session: {
        list: () => sessions,
        get: (id: string) => sessions.find((session) => session.id === id),
        message: { list: (id: string) => messages[id] || [] },
      },
      location: { model: { list: () => models } },
      on(type: string, handler: (...args: any[]) => void) {
        if (!handlers.has(type)) handlers.set(type, new Set())
        handlers.get(type)!.add(handler)
        return () => handlers.get(type)!.delete(handler)
      },
    },
    ui: {
      router: {
        register(page: any) {
          routes.push(page)
          return () => routes.splice(routes.indexOf(page), 1)
        },
        navigate(dest: any) {
          nav.push(dest)
        },
        current: () => ({ type: "home" }),
      },
      slot(opts: any) {
        slots.push(opts)
        return () => slots.splice(slots.indexOf(opts), 1)
      },
    },
    keymap: {
      layer(factory: () => any) {
        layers.push(factory())
        return () => {}
      },
    },
  }
  ;(globalThis as any).__tuiCtx = ctx
  return { sessions, handlers, layers, routes, slots, nav, ctx }
}

test("TUI setup registers route, slots and command; page and pill render with real Solid reactivity", () => {
  const h = makeHarness()
  const cleanup = plugin.setup(h.ctx)
  assert.equal(plugin.id, "workbench.cli")
  assert.equal(h.routes.length, 1)
  assert.equal(h.routes[0].name, "usage")
  assert.deepEqual(h.slots.map((slot) => slot.append).sort(), ["home.footer.status", "session.composer.top"])
  assert.equal(h.layers.length, 1)
  const usageCommand = h.layers[0].commands.find((command: any) => command.id === "workbench.usage")
  assert.ok(usageCommand.palette)
  assert.ok(usageCommand.suggested)
  assert.deepEqual(usageCommand.slash, { name: "workbench", aliases: ["usage"] })
  usageCommand.run()
  assert.deepEqual(h.nav, [{ type: "plugin", name: "usage" }])
  assert.equal(h.layers[0].commands.some((command: any) => command.id === "workbench.range"), false)

  // Usage page renders under a real Solid root.
  const page = renderInRoot(() => h.routes[0].render({}))
  const pageText = collectText(page.value).join(" | ")
  assert.match(pageText, /Workbench · Thống kê/)
  assert.match(pageText, /Phiên theo mô hình đang chọn/)
  assert.match(pageText, /\[tất cả\]/)
  assert.match(pageText, /\$12\.00/)
  assert.match(pageText, /Model One/)
  assert.match(pageText, /Model Two/)
  assert.match(pageText, /Session one/)
  assert.match(pageText, /Hôm nay/)
  assert.match(pageText, /Đầu vào/)
  assert.match(pageText, /Đầu ra/)
  assert.match(pageText, /Suy luận/)
  assert.match(pageText, /Cache đọc/)
  assert.match(pageText, /Cache ghi/)
  assert.match(pageText, /Phiên đang xử lý hoặc chờ bạn/)
  assert.match(pageText, /r: đổi khoảng/)
  const spark = collectText(page.value).find((text) => /^[ ▁▂▃▄▅▆▇█]{14}$/.test(text))
  assert.ok(spark, "14-day sparkline is drawn")
  assert.equal(spark.trim(), "█", "zero-cost days stay blank")
  assert.equal(page.value && h.layers.length, 2, "the r binding is registered from the page component")
  const rangeCommand = h.layers[1].commands[0]
  assert.equal(rangeCommand.bind, "r")
  assert.equal(rangeCommand.enabled, undefined)

  // Events subscribed by the page are cleaned up when the route leaves.
  assert.ok((h.handlers.get("session.usage.updated")?.size || 0) > 0)
  page.dispose()
  assert.equal(h.handlers.get("session.usage.updated")?.size || 0, 0)

  // r cycles the range: all -> today -> 7d -> 30d -> all
  h.layers[1].commands[0].run()
  const todayRoot = renderInRoot(() => h.routes[0].render({}))
  assert.match(collectText(todayRoot.value).join(" | "), /\[hôm nay\]/)
  h.layers[2].commands[0].run()
  const week = renderInRoot(() => h.routes[0].render({}))
  const weekText = collectText(week.value).join(" | ")
  assert.match(weekText, /ngoài bộ lọc/)
  assert.match(weekText, /\[7 ngày\]/)
  assert.match(weekText, /Chi phí \| \$2\.00/)
  assert.doesNotMatch(weekText, /\$12\.00/)
  h.layers[3].commands[0].run()
  const month = renderInRoot(() => h.routes[0].render({}))
  assert.match(collectText(month.value).join(" | "), /\[30 ngày\]/)
  h.layers[4].commands[0].run()
  const all = renderInRoot(() => h.routes[0].render({}))
  assert.match(collectText(all.value).join(" | "), /\[tất cả\]/)
  for (const root of [todayRoot, week, month, all]) root.dispose()

  // Pill slot
  const pillSlot = h.slots.find((slot) => slot.append === "session.composer.top")
  h.ctx.data.session.get("s1").model.id = "m2"
  const pill = renderInRoot(() => pillSlot.render({ sessionID: "s1" }))
  assert.equal(collectText(pill.value).join(""), "ctx 20% · cache 33% · $1.50")
  pill.dispose()
  delete h.ctx.data.session.message.list("s1")[1].model
  const unknownModel = renderInRoot(() => pillSlot.render({ sessionID: "s1" }))
  assert.equal(collectText(unknownModel.value).join(""), "ctx 200 · cache 33% · $1.50")
  unknownModel.dispose()
  const empty = renderInRoot(() => pillSlot.render({ sessionID: "empty" }))
  assert.equal(collectText(empty.value).join(""), "")
  empty.dispose()
  const costOnly = renderInRoot(() => pillSlot.render({ sessionID: "costonly" }))
  assert.equal(collectText(costOnly.value).join(""), "$0.5000")
  costOnly.dispose()
  assert.equal(h.handlers.get("session.usage.updated")?.size || 0, 0)

  // Today cost footer slot
  const todaySlot = h.slots.find((slot) => slot.append === "home.footer.status")
  const today = renderInRoot(() => todaySlot.render({}))
  assert.equal(collectText(today.value).join(""), "Chi phí phiên hoạt động hôm nay $2.00")
  assert.ok((h.handlers.get("session.created")?.size || 0) > 0)
  today.dispose()
  assert.equal(h.handlers.get("session.created")?.size || 0, 0)

  cleanup()
  assert.equal(h.routes.length, 0)
  assert.equal(h.slots.length, 0)
})
