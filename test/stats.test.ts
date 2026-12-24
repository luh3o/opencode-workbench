import test from "node:test"
import assert from "node:assert/strict"
import {
  budgetState,
  cacheHitRate,
  contextUsed,
  summaryCsv,
  summaryMarkdown,
  dailyCost,
  dayIndex,
  dayLabel,
  fmtCost,
  fmtDuration,
  fmtLatency,
  fmtPct,
  fmtSpeed,
  fmtTokens,
  latestTaskProgress,
  resolveStepSpeed,
  speedTone,
  stepCacheHit,
  summarize,
  summarizeSpeed,
  toUsage,
  totalTokens,
} from "../gui/stats.ts"
import type { RawSession, SpeedMessage } from "../gui/stats.ts"

test("task progress uses the newest completed checklist and respects an empty reset", () => {
  const update = (created: number, status: string, todos: unknown): SpeedMessage => ({
    time: { created },
    content: [{ type: "tool", name: "todowrite", state: { status, input: { todos } } }],
  })
  const older = update(1, "completed", [{ status: "completed", content: "first" }])
  const latest = update(2, "completed", [
    { status: "completed", content: "first" }, { status: "in_progress", content: "second" },
  ])
  const pending = update(3, "running", [{ status: "pending", content: "third" }])
  assert.deepEqual(latestTaskProgress([older, pending, latest]), { done: 1, total: 2, current: "second" })
  assert.equal(latestTaskProgress([latest, update(4, "completed", [])]), null)
})

const DAY = 86400000
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0)
const sessions: RawSession[] = [
  {
    id: "root1",
    title: "Root one",
    cost: 2,
    tokens: { input: 100, output: 50, reasoning: 10, cache: { read: 800, write: 50 } },
    model: { providerID: "magpie", id: "m1" },
    time: { created: NOW - DAY, updated: NOW - DAY },
  },
  {
    id: "root2",
    title: "Old root",
    cost: 10,
    tokens: { input: 10, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
    model: { providerID: "magpie", id: "m2" },
    time: { created: NOW - 20 * DAY, updated: NOW - 20 * DAY },
  },
  {
    id: "kid",
    parentID: "root1",
    cost: 0.5,
    tokens: { input: 5, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
    model: { providerID: "magpie", id: "m1" },
    time: { created: NOW, updated: NOW },
  },
]

test("toUsage accepts REST and desktop token shapes", () => {
  assert.deepEqual(toUsage({ input: 1, output: 2, reasoning: 3, cache: { read: 4, write: 5 } }), {
    input: 1,
    output: 2,
    reasoning: 3,
    cacheRead: 4,
    cacheWrite: 5,
  })
  assert.deepEqual(toUsage({ input: 1, cacheRead: 7 }), { input: 1, output: 0, reasoning: 0, cacheRead: 7, cacheWrite: 0 })
  assert.deepEqual(toUsage(null), { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(toUsage({ input: -3, output: "x", cacheRead: Infinity }), { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
})

test("cache hit and context math", () => {
  const u = toUsage({ input: 100, output: 50, reasoning: 10, cacheRead: 800, cacheWrite: 50 })
  assert.equal(contextUsed(u), 1010)
  assert.equal(totalTokens(u), 1010)
  assert.ok(Math.abs(cacheHitRate(u) - 800 / 950) < 1e-12)
  assert.equal(cacheHitRate(toUsage({})), 0)
})

test("summarize counts root sessions only and filters by range", () => {
  const resolveModel = (providerId: string, modelId: string) => (modelId === "m1" ? "Model One" : "Model Two")
  const week = summarize(sessions, { range: "7d", now: NOW, utcOffset: () => 0, resolveModel })
  assert.equal(week.count, 1)
  assert.equal(week.cost, 2)
  assert.equal(week.models.length, 1)
  assert.equal(week.models[0].name, "Model One")
  assert.equal(week.models[0].sessions, 1)
  assert.equal(week.recent.length, 1)
  assert.equal(week.recent[0].id, "root1")
  assert.equal(totalTokens(week.usage), 1010)

  const month = summarize(sessions, { range: "30d", now: NOW, utcOffset: () => 0, resolveModel })
  assert.equal(month.count, 2)
  assert.equal(month.cost, 12)
  assert.deepEqual(month.models.map((m) => [m.name, m.sessions, m.cost]), [
    ["Model Two", 1, 10],
    ["Model One", 1, 2],
  ])
  assert.equal(totalTokens(month.usage), 110 + 60 + 10 + 800 + 50)

  const all = summarize(sessions, { range: "all", now: NOW, utcOffset: () => 0, resolveModel, recentLimit: 1 })
  assert.equal(all.count, 2)
  assert.equal(all.recent.length, 1)
  assert.equal(all.models[0].name, "Model Two")

  // Today uses the local calendar day, not the last 24 hours.
  const todayRows: RawSession[] = [
    { id: "today", cost: 5, time: { created: NOW - 3600000, updated: NOW - 3600000 } },
    { id: "yesterday", cost: 7, time: { created: NOW - 2 * DAY, updated: NOW - 2 * DAY } },
  ]
  const today = summarize(todayRows, { range: "today", now: NOW, utcOffset: () => 0 })
  assert.equal(today.count, 1)
  assert.equal(today.cost, 5)
  assert.equal(today.recent[0].id, "today")
})

test("summarize groups usage by provider and agent", () => {
  const rows: RawSession[] = [
    { id: "a", cost: 3, agent: "build", tokens: { input: 10, cache: { read: 90 } }, model: { providerID: "p1", id: "m1" }, time: { updated: NOW } },
    { id: "b", cost: 1, agent: "plan", tokens: { input: 5 }, model: { providerID: "p1", id: "m2" }, time: { updated: NOW } },
    { id: "c", cost: 2, agent: "build", tokens: { output: 3 }, model: { providerID: "p2", id: "m3" }, time: { updated: NOW } },
  ]
  const summary = summarize(rows, {
    range: "7d",
    now: NOW,
    utcOffset: () => 0,
    resolveProvider: (id) => (id === "p1" ? "Provider One" : undefined),
  })
  assert.deepEqual(summary.providers.map((p) => [p.name, p.sessions, p.cost]), [["Provider One", 2, 4], ["p2", 1, 2]])
  assert.ok(Math.abs(summary.providers[0].cacheHit - 90 / 105) < 1e-12)
  assert.deepEqual(summary.agents.map((a) => [a.name, a.sessions, a.cost]), [["build", 2, 5], ["plan", 1, 1]])

  const unknown = summarize([{ id: "d", cost: 1 }], { range: "all", now: NOW, utcOffset: () => 0 })
  assert.deepEqual(unknown.providers.map((p) => p.name), ["—"])
  assert.deepEqual(unknown.agents.map((a) => a.name), ["—"])
})

test("daily cost buckets root sessions by local day", () => {
  const daily = dailyCost(sessions, 14, NOW, () => 0)
  assert.equal(daily.values.length, 14)
  assert.equal(daily.labels[13], "19/12")
  assert.equal(daily.values[12], 2)
  assert.equal(daily.values.reduce((a, b) => a + b, 0), 2)

  const shifted = dayIndex(Date.UTC(2026, 11, 18, 20, 0, 0), 7 * 3600)
  assert.equal(shifted, dayIndex(Date.UTC(2026, 11, 18, 20, 0, 0), 0) + 1)
  assert.equal(dayLabel(dayIndex(Date.UTC(2026, 0, 1, 12, 0, 0), 0)), "01/01")
})

test("daily cost uses the local offset in effect on each activity day", () => {
  const transition = Date.UTC(2026, 2, 8, 7)
  const utcOffset = (at: number) => (at < transition ? -5 : -4) * 3600
  const now = Date.UTC(2026, 2, 9, 16)
  const updated = Date.UTC(2026, 2, 8, 4, 30)
  const daily = dailyCost([{ id: "s1", cost: 5, time: { updated } }], 3, now, utcOffset)
  assert.deepEqual(daily.values, [5, 0, 0])
})

test("formatters", () => {
  assert.equal(fmtTokens(0), "0")
  assert.equal(fmtTokens(999), "999")
  assert.equal(fmtTokens(1000), "1K")
  assert.equal(fmtTokens(1234), "1.23K")
  assert.equal(fmtTokens(123456), "123K")
  assert.equal(fmtTokens(999999), "1M")
  assert.equal(fmtTokens(1500000), "1.5M")
  assert.equal(fmtCost(0), "$0.00")
  assert.equal(fmtCost(-1), "$0.00")
  assert.equal(fmtCost(0.00001), "<$0.0001")
  assert.equal(fmtCost(0.03798), "$0.0380")
  assert.equal(fmtCost(12.3456), "$12.35")
  assert.equal(fmtCost(1234.5), "$1235")
  assert.equal(fmtCost(999.994), "$999.99")
  assert.equal(fmtCost(999.999), "$1000")
  assert.equal(fmtPct(0.873), "87%")
  assert.equal(fmtPct(0), "0%")
  assert.equal(fmtPct(-0.2), "0%")
})

const REASONING_TEXT = "r".repeat(200)

function step(overrides: any): SpeedMessage {
  return {
    type: "assistant",
    content: [],
    ...overrides,
  }
}

test("step cache hit keeps a decimal only just below 100%", () => {
  assert.equal(stepCacheHit(undefined), null)
  assert.equal(stepCacheHit({ input: 0, cache: { read: 0, write: 0 } }), null)
  assert.equal(stepCacheHit({ input: 50, cache: { read: 900, write: 50 } }), 90)
  assert.equal(stepCacheHit({ input: 5, cache: { read: 995, write: 0 } }), 99.5)
  assert.equal(stepCacheHit({ input: 1, cache: { read: 999, write: 0 } }), 99.9)
  assert.equal(stepCacheHit({ input: 1, cache: { read: 100, write: 0 } }), 99)
  assert.equal(stepCacheHit({ cache: { read: 0, write: 0 } }), null)
})

test("resolveStepSpeed separates streamed decode from whole-request timing", () => {
  const streamed = resolveStepSpeed(
    step({
      time: { created: 1000, firstToken: 1500, streamed: 4500, completed: 4550 },
      tokens: { input: 50, output: 200, reasoning: 100, cache: { read: 900, write: 50 } },
      content: [{ type: "reasoning", text: REASONING_TEXT }],
      model: { providerID: "p", id: "m1" },
    }),
  )
  assert.ok(streamed)
  assert.equal(streamed.mode, "stream")
  assert.equal(streamed.outputTokens, 300)
  assert.equal(streamed.thinkingTokens, 100)
  assert.equal(streamed.ttftMs, 500)
  assert.equal(streamed.streamingMs, 3000)
  assert.equal(streamed.durationMs, 3000)
  assert.equal(streamed.requestMs, 3500)
  assert.equal(streamed.tps, 100)
  assert.equal(streamed.wholeTps, 85.7)
  assert.equal(streamed.cacheHit, 90)
  assert.deepEqual(streamed.model, { providerID: "p", id: "m1" })

  // Hidden chain of thought: token count is far larger than any streamed reasoning text.
  const hidden = resolveStepSpeed(
    step({
      time: { created: 1000, firstToken: 1500, streamed: 4500, completed: 4550 },
      tokens: { output: 200, reasoning: 100 },
      content: [{ type: "reasoning", text: "short" }],
    }),
  )
  assert.ok(hidden)
  assert.equal(hidden.mode, "whole")
  assert.equal(hidden.durationMs, 3500)
  assert.equal(hidden.tps, 85.7)

  // Older providers without first-token timing fall back to whole-request time.
  const whole = resolveStepSpeed(
    step({
      time: { created: 1000, completed: 2000 },
      tokens: { output: 25 },
    }),
  )
  assert.ok(whole)
  assert.equal(whole.mode, "whole")
  assert.equal(whole.ttftMs, null)
  assert.equal(whole.streamingMs, null)
  assert.equal(whole.tps, 25)
  assert.equal(whole.wholeTps, 25)

  // Tiny answers, buffered bursts and implausibly fast bursts use whole-request time.
  const tiny = resolveStepSpeed(step({ time: { created: 1000, firstToken: 1100, streamed: 3000 }, tokens: { output: 10 } }))
  assert.equal(tiny && tiny.mode, "whole")
  const buffered = resolveStepSpeed(step({ time: { created: 1000, firstToken: 18000, streamed: 19000 }, tokens: { output: 600 } }))
  assert.equal(buffered && buffered.mode, "whole")
  assert.equal(buffered && buffered.tps, 33.3)
  const burst = resolveStepSpeed(step({ time: { created: 1000, firstToken: 1100, streamed: 3000 }, tokens: { output: 7000 } }))
  assert.equal(burst && burst.mode, "whole")

  // In-flight steps, non-assistant rows and empty outputs have no speed yet.
  assert.equal(resolveStepSpeed(step({ time: { created: 1000 }, tokens: { output: 0 } })), null)
  assert.equal(resolveStepSpeed(step({ time: { created: 1000 }, tokens: { output: 50 } })), null)
  assert.equal(resolveStepSpeed(step({ type: "user", time: { created: 1000, completed: 2000 }, tokens: { output: 50 } })), null)
  assert.equal(resolveStepSpeed(step({ time: { created: 1000, completed: 2000 } })), null)
})

test("summarizeSpeed aggregates throughput, cache, tokens, tools and models", () => {
  const messages: SpeedMessage[] = [
    step({
      type: "user",
      time: { created: 500 },
    }),
    step({
      time: { created: 20000, firstToken: 20500, streamed: 22500, completed: 22600 },
      tokens: { input: 250, output: 250, reasoning: 0 },
      model: { providerID: "p", id: "m2" },
      error: "boom",
      retry: true,
      cost: 0.02,
    }),
    step({
      time: { created: 1000, firstToken: 1300, streamed: 5300, completed: 5350 },
      tokens: { input: 100, output: 300, reasoning: 100, cache: { read: 900, write: 0 } },
      content: [
        { type: "reasoning", text: REASONING_TEXT },
        { type: "tool", time: { created: 6000, ran: 6100, completed: 9000 } },
        { type: "tool", time: { created: 9000, ran: 9100 } },
      ],
      model: { providerID: "p", id: "m1" },
      cost: 0.01,
    }),
    step({
      time: { created: 10000, firstToken: 10200, streamed: 13000, completed: 13050 },
      tokens: { input: 100, output: 200, reasoning: 0, cache: { read: 0, write: 100 } },
      model: { providerID: "p", id: "m1" },
    }),
  ]
  const s = summarizeSpeed(messages)
  assert.equal(s.steps, 3)
  assert.equal(s.requestCount, 3)
  assert.equal(s.errorCount, 1)
  assert.equal(s.retries, 1)
  assert.equal(s.toolCount, 2)
  assert.equal(s.toolTimeMs, 3000)
  assert.equal(s.modelTimeMs, 4300 + 3000 + 2500)
  assert.deepEqual(s.samples.map((x) => x.idx), [1, 2, 3])
  assert.deepEqual(s.samples.map((x) => x.tps), [100, 71.4, 125])
  assert.equal(s.avgTps, 100, "only the sustained streamed sample sets the average")
  assert.equal(s.peakTps, 100)
  assert.equal(s.latestTps, 125)
  assert.equal(s.seriesAvgTps, 96.6)
  assert.equal(s.avgTtftMs, 333)
  assert.equal(s.lastTtftMs, 500)
  assert.equal(s.inputTokens, 450)
  assert.equal(s.outputTokens, 850)
  assert.equal(s.reasoningTokens, 100)
  assert.equal(s.cacheReadTokens, 900)
  assert.equal(s.cacheWriteTokens, 100)
  assert.equal(s.totalTokens, 2300)
  assert.equal(s.cacheHit, 62)
  assert.deepEqual(s.latestModel, { providerID: "p", id: "m2" })
  assert.equal(s.models.length, 2)
  assert.equal(s.models[0].key, "p/m1")
  assert.equal(s.models[0].requests, 2)
  assert.equal(s.models[0].outputTokens, 600)
  assert.equal(s.models[0].avgTps, 88.2)
  assert.equal(s.models[0].cost, 0.01)
  assert.equal(s.models[1].key, "p/m2")
  assert.equal(s.models[1].requests, 1)
  assert.equal(s.models[1].avgTps, 125)

  const short = summarizeSpeed(messages, 2)
  assert.equal(short.series.length, 2)
  assert.deepEqual(short.series.map((x) => x.idx), [2, 3])
  assert.equal(summarizeSpeed([]).series.length, 0)
  assert.equal(summarizeSpeed([]).avgTps, null)
})

test("request totals include failures that produced no tokens", () => {
  const result = summarizeSpeed([
    step({ error: "timeout", model: { providerID: "p", id: "m" } }),
    step({ type: "user" }),
  ])
  assert.equal(result.requestCount, 1)
  assert.equal(result.errorCount, 1)
  assert.equal(result.models[0].requests, 1)
  assert.equal(result.samples.length, 0)
})

test("summarizeSpeed drops statistical outliers from the average", () => {
  const rows: SpeedMessage[] = []
  for (let i = 0; i < 4; i++) {
    rows.push(
      step({
        time: { created: 1000 + i * 10000, firstToken: 1100 + i * 10000, streamed: 4100 + i * 10000, completed: 4200 + i * 10000 },
        tokens: { output: 300 },
      }),
    )
  }
  // One request is ten times faster but had a long wait before the first token.
  rows.push(
    step({
      time: { created: 100000, firstToken: 105000, streamed: 108000, completed: 108100 },
      tokens: { output: 3000 },
    }),
  )
  const s = summarizeSpeed(rows)
  assert.equal(s.samples.length, 5)
  assert.equal(s.samples[4].tps, 1000)
  assert.equal(s.samples[4].wholeTps, 375)
  assert.equal(s.avgTps, 100, "outlier is excluded from the session average")
  assert.equal(s.peakTps, 100)
})

test("speed formatters and tone thresholds", () => {
  assert.equal(fmtSpeed(148.23), "148.2 tok/s")
  assert.equal(fmtSpeed(0), "—")
  assert.equal(fmtSpeed(null), "—")
  assert.equal(speedTone(60), "status-success")
  assert.equal(speedTone(59.9), undefined)
  assert.equal(speedTone(25), undefined)
  assert.equal(speedTone(24.9), "status-warning")
  assert.equal(fmtLatency(null), "—")
  assert.equal(fmtLatency(850), "850ms")
  assert.equal(fmtLatency(1400), "1.4s")
  assert.equal(fmtLatency(12345), "12s")
  assert.equal(fmtDuration(250), "250ms")
  assert.equal(fmtDuration(3000), "3.0s")
  assert.equal(fmtDuration(25000), "25s")
  assert.equal(fmtDuration(80000), "1m 20s")
  assert.equal(fmtDuration(3725000), "1h 02m")
  assert.equal(fmtDuration(null), "0s")
})

test("budget thresholds and exported reports", () => {
  assert.equal(budgetState(5, 0), null, "0 turns the budget off")
  assert.equal(budgetState(5, -1), null)
  assert.equal(budgetState(Number.NaN, 10)?.level, "ok")
  assert.equal(budgetState(7.99, 10)?.level, "ok")
  assert.equal(budgetState(8, 10)?.level, "warn")
  assert.equal(budgetState(12, 10)?.level, "over")

  const resolveModel = (_providerId: string, modelId: string) => (modelId === "m1" ? "Model One" : "Model Two")
  const summary = summarize(sessions, { range: "all", now: NOW, utcOffset: () => 0, resolveModel, recentLimit: 0 })
  assert.deepEqual(summary.recent, [])
  const csv = summaryCsv(summary)
  assert.match(csv, /^section,key,sessions,cost_usd,tokens,cache_hit_percent\n/)
  assert.match(csv, /^total,,2,12,1030,/m)
  assert.match(csv, /^model,Model One,1,2,1010,/m)
  assert.match(csv, /^day,\d\d\/\d\d,,2,,/m, "14-day cost rows are exported")
  assert.ok(csv.endsWith("\n"), "trailing newline")
  assert.equal(csv.trim().split("\n").length, csv.split("\n").length - 1, "no blank rows")

  const formula = summarize([{ ...sessions[0], agent: "=1+1" }], {
    range: "all", now: NOW, utcOffset: () => 0, resolveModel, recentLimit: 0,
  })
  assert.match(summaryCsv(formula), /^agent,'=1\+1,1,/m, "formula-like cells are neutralized")

  const labels = {
    title: "Báo cáo", generated: "Tạo lúc", total: "Tổng", sessions: "Phiên", cost: "Chi phí", tokens: "Token",
    cache: "Cache", byModel: "Theo model", byProvider: "Theo nhà cung cấp", byAgent: "Theo tác nhân",
    byProject: "Theo dự án", daily: "14 ngày", day: "Ngày", name: "Tên",
  }
  const md = summaryMarkdown(summary, labels, "Tất cả", "19/12 12:00")
  assert.match(md, /^# Báo cáo\n/)
  assert.match(md, /Tất cả · Tạo lúc: 19\/12 12:00/)
  assert.match(md, /- Phiên: 2/)
  assert.match(md, /## Theo model/)
  assert.match(md, /\| Model One \| 1 \| \$2\.00 \| 1\.01K \|/)
  assert.match(md, /## 14 ngày/)
  // Pipes in names cannot break table cells.
  const tricky = summarize([{ ...sessions[0], title: "a|b", model: { providerID: "p", id: "m|x" } }], {
    range: "all", now: NOW, utcOffset: () => 0, recentLimit: 0, resolveModel: () => "a|b",
  })
  assert.match(summaryMarkdown(tricky, labels, "x", "y"), /a\\\|b/)
})
