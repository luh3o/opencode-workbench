// Pure statistics helpers shared by the desktop panel and the CLI page.
// No imports and no Date/Intl: the desktop plugin runtime only guarantees
// basic ECMAScript, and callers pass the clock and UTC offset explicitly.

export type Usage = {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
};

export type RawSession = {
  id: string;
  parentID?: string;
  projectID?: string;
  title?: string;
  agent?: string;
  cost?: number;
  tokens?: any;
  model?: { id: string; providerID: string; variant?: string };
  time?: { created?: number; updated?: number };
  location?: { directory?: string };
};

export type Range = "today" | "7d" | "30d" | "all";

export type ModelRow = {
  key: string;
  name: string;
  sessions: number;
  cost: number;
  usage: Usage;
  cacheHit: number;
};

export type SourceRow = {
  key: string;
  name: string;
  sessions: number;
  cost: number;
  usage: Usage;
  cacheHit: number;
};

export type Summary = {
  count: number;
  cost: number;
  usage: Usage;
  cacheHit: number;
  models: ModelRow[];
  providers: SourceRow[];
  agents: SourceRow[];
  projects: { key: string; projectID?: string; directory?: string; cost: number; usage: Usage; sessions: RawSession[] }[];
  recent: RawSession[];
  daily: { labels: string[]; values: number[] };
};

export const DAY_MS = 86400000;

export function emptyUsage(): Usage {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
}

function num(value: any): number {
  return typeof value === "number" && isFinite(value) && value > 0 ? value : 0;
}

/** Accepts the REST shape { cache: { read, write } } and the desktop shape { cacheRead, cacheWrite }. */
export function toUsage(source: any): Usage {
  if (!source) return emptyUsage();
  const cache = source.cache || {};
  return {
    input: num(source.input),
    output: num(source.output),
    reasoning: num(source.reasoning),
    cacheRead: num(source.cacheRead !== undefined ? source.cacheRead : cache.read),
    cacheWrite: num(source.cacheWrite !== undefined ? source.cacheWrite : cache.write),
  };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    reasoning: a.reasoning + b.reasoning,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
  };
}

/** Assistant message tokens, matching OpenCode's context panel (compaction calls excluded). */
export function messagesUsage(messages: readonly SpeedMessage[] | undefined): Usage {
  let total = emptyUsage();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message && message.type === "assistant" && message.tokens) total = addUsage(total, toUsage(message.tokens));
  }
  return total;
}

/** Tokens occupying the model's context window at the last step. */
export function contextUsed(usage: Usage): number {
  return usage.input + usage.output + usage.reasoning + usage.cacheRead + usage.cacheWrite;
}

export function totalTokens(usage: Usage): number {
  return contextUsed(usage);
}

/** Cache reads over every prompt token (fresh input + cache writes + cache reads). */
export function cacheHitRate(usage: Usage): number {
  const prompt = usage.input + usage.cacheWrite + usage.cacheRead;
  return prompt > 0 ? usage.cacheRead / prompt : 0;
}

export function fmtTokens(value: number): string {
  if (!isFinite(value) || value <= 0) return "0";
  if (value < 1000) return String(Math.round(value));
  const units = ["K", "M", "B", "T"];
  let v = value;
  let unit = -1;
  while (v >= 1000 && unit < units.length - 1) {
    v /= 1000;
    unit++;
  }
  if (v >= 999.5 && unit < units.length - 1) {
    v /= 1000;
    unit++;
  }
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  let text = v.toFixed(digits);
  if (text.indexOf(".") >= 0) text = text.replace(/0+$/, "").replace(/\.$/, "");
  return text + units[unit];
}

export function fmtCost(usd: number): string {
  const value = isFinite(usd) && usd > 0 ? usd : 0;
  if (value === 0) return "$0.00";
  if (value < 0.0001) return "<$0.0001";
  if (value < 1) return "$" + value.toFixed(4);
  if (value < 999.995) return "$" + value.toFixed(2);
  return "$" + Math.round(value);
}

export function fmtPct(ratio: number): string {
  if (!isFinite(ratio) || ratio <= 0) return "0%";
  return Math.round(ratio * 100) + "%";
}

/** Two decimals, matching OpenCode's context panel cache hit readout. */
export function fmtCachePct(ratio: number): string {
  if (!isFinite(ratio) || ratio <= 0) return "0.00%";
  return (ratio * 100).toFixed(2) + "%";
}

/** Days since 1970-01-01 in the caller's local time zone. */
export function dayIndex(ms: number, offsetSeconds: number): number {
  return Math.floor((ms + offsetSeconds * 1000) / DAY_MS);
}

/** "dd/mm" for a day index (proleptic Gregorian, Howard Hinnant's civil_from_days). */
export function dayLabel(day: number): string {
  const z = day + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const pad = (n: number) => (n < 10 ? "0" + n : String(n));
  return pad(d) + "/" + pad(m);
}

/** Cost per local day for the last `days` days, oldest first, covering root sessions only. */
export function dailyCost(sessions: RawSession[], days: number, now: number, utcOffset: (at: number) => number): { labels: string[]; values: number[] } {
  const today = dayIndex(now, utcOffset(now));
  const first = today - days + 1;
  const sums: number[] = [];
  for (let i = 0; i < days; i++) sums.push(0);
  for (const s of sessions) {
    if (s.parentID) continue;
    const at = s.time && (s.time.updated || s.time.created);
    if (!at) continue;
    const idx = dayIndex(at, utcOffset(at)) - first;
    if (idx >= 0 && idx < days) sums[idx] += num(s.cost);
  }
  const labels: string[] = [];
  for (let i = 0; i < days; i++) labels.push(dayLabel(first + i));
  return { labels, values: sums };
}

export type SummarizeOptions = {
  range: Range;
  now: number;
  utcOffset: (at: number) => number;
  resolveModel?: (providerId: string, modelId: string) => string | undefined;
  resolveProvider?: (providerId: string) => string | undefined;
  recentLimit?: number;
};

export function summarize(sessions: RawSession[], opts: SummarizeOptions): Summary {
  const now = opts.now;
  const span = opts.range === "7d" ? 7 : opts.range === "30d" ? 30 : 0;
  const from = span > 0 ? now - span * DAY_MS : 0;
  const today = dayIndex(now, opts.utcOffset(now));
  const roots = sessions.filter((s) => !s.parentID);
  const scoped = opts.range === "today"
    ? roots.filter((s) => {
        const at = s.time && (s.time.updated || s.time.created);
        return !!at && dayIndex(at, opts.utcOffset(at)) === today;
      })
    : span > 0 ? roots.filter((s) => (s.time && (s.time.updated || s.time.created) || 0) >= from) : roots;

  let cost = 0;
  let usage = emptyUsage();
  const byModel: Record<string, ModelRow> = {};
  const byProvider = new Map<string, SourceRow>();
  const byAgent = new Map<string, SourceRow>();
  const byProject = new Map<string, Summary["projects"][number]>();
  const addSource = (map: Map<string, SourceRow>, key: string, name: string, c: number, u: Usage) => {
    let row = map.get(key);
    if (!row) {
      row = { key, name, sessions: 0, cost: 0, usage: emptyUsage(), cacheHit: 0 };
      map.set(key, row);
    }
    row.sessions += 1;
    row.cost += c;
    row.usage = addUsage(row.usage, u);
  };
  for (const s of scoped) {
    const c = num(s.cost);
    const u = toUsage(s.tokens);
    cost += c;
    usage = addUsage(usage, u);
    const projectID = s.projectID && s.projectID !== "global" ? s.projectID : undefined;
    const directory = s.location?.directory;
    const path = directory?.replace(/[\\/]+$/, "") || directory;
    const normalizedPath = path && /^[a-z]:|^\\\\/i.test(path) ? path.replace(/\\/g, "/").toLowerCase() : path;
    const projectKey = projectID ? "project:" + projectID : "directory:" + (normalizedPath ?? "");
    const project = byProject.get(projectKey) ?? { key: projectKey, projectID, directory, cost: 0, usage: emptyUsage(), sessions: [] };
    project.cost += c;
    project.usage = addUsage(project.usage, u);
    project.sessions.push(s);
    byProject.set(projectKey, project);
    const providerId = (s.model && s.model.providerID) || "";
    const modelId = (s.model && s.model.id) || "";
    const providerName = providerId ? (opts.resolveProvider ? opts.resolveProvider(providerId) : undefined) || providerId : "—";
    addSource(byProvider, providerId || "unknown", providerName, c, u);
    addSource(byAgent, s.agent || "unknown", s.agent || "—", c, u);
    const key = providerId + "/" + modelId;
    if (!byModel[key]) {
      const resolved = opts.resolveModel ? opts.resolveModel(providerId, modelId) : undefined;
      byModel[key] = {
        key,
        name: resolved || modelId || "—",
        sessions: 0,
        cost: 0,
        usage: emptyUsage(),
        cacheHit: 0,
      };
    }
    const row = byModel[key];
    row.sessions += 1;
    row.cost += c;
    row.usage = addUsage(row.usage, u);
  }
  const models = Object.keys(byModel)
    .map((k) => {
      const row = byModel[k];
      row.cacheHit = cacheHitRate(row.usage);
      return row;
    })
    .sort((a, b) => b.cost - a.cost || b.sessions - a.sessions);

  const finishSources = (map: Map<string, SourceRow>) =>
    [...map.values()]
      .map((row) => ({ ...row, cacheHit: cacheHitRate(row.usage) }))
      .sort((a, b) => b.cost - a.cost || b.sessions - a.sessions || a.key.localeCompare(b.key));

  const newestFirst = (a: RawSession, b: RawSession) =>
    (b.time?.updated || b.time?.created || 0) - (a.time?.updated || a.time?.created || 0);
  const projects = [...byProject.values()].sort((a, b) => b.cost - a.cost || b.sessions.length - a.sessions.length);
  for (const project of projects) project.sessions.sort(newestFirst);
  const recentLimit = opts.recentLimit ?? 10;
  const recent = recentLimit > 0
    ? projects.flatMap((project) => project.sessions.slice(0, recentLimit)).sort(newestFirst).slice(0, recentLimit)
    : [];

  return {
    count: scoped.length,
    cost,
    usage,
    cacheHit: cacheHitRate(usage),
    models,
    providers: finishSources(byProvider),
    agents: finishSources(byAgent),
    projects,
    recent,
    daily: dailyCost(roots, 14, now, opts.utcOffset),
  };
}

// ---------------------------------------------------------------------------
// Generation speed (per-step throughput and session summary)
// ---------------------------------------------------------------------------

export type SpeedPart = {
  type?: string
  text?: string
  name?: string
  state?: { status?: string; input?: unknown; content?: { type?: string; text?: string }[] }
  time?: { created?: number; ran?: number; completed?: number }
}

export function latestTaskProgress(messages: SpeedMessage[]) {
  const ordered = messages.slice().sort((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0))
  for (const message of ordered) {
    const update = message.content?.findLast((part) =>
      part.type === "tool" && part.name === "todowrite" && part.state?.status === "completed")
    const input = update?.state?.input
    const todos = input && typeof input === "object" && "todos" in input ? input.todos : undefined
    if (!Array.isArray(todos)) continue
    const tasks = todos.filter((item) => typeof item?.content === "string" && typeof item?.status === "string")
    if (!tasks.length) return null
    return {
      done: tasks.filter((item) => item.status === "completed").length,
      total: tasks.length,
      current: tasks.find((item) => item.status === "in_progress")?.content as string | undefined,
    }
  }
  return null
}

export type SpeedMessage = {
  id?: string
  type?: string
  text?: string
  time?: { created?: number; firstToken?: number; streamed?: number; completed?: number }
  tokens?: { input?: number; output?: number; reasoning?: number; cache?: { read?: number; write?: number } }
  content?: SpeedPart[]
  model?: { id?: string; providerID?: string }
  error?: any
  finish?: string
  retry?: any
  cost?: number
}

export function visibleMessageText(message: SpeedMessage): string {
  if (message.type === "user") return message.text ?? ""
  if (message.type !== "assistant") return ""
  return message.content?.filter((part) => part.type === "text").map((part) => part.text).join("\n\n") ?? ""
}

export function conversationMarkdown(title: string, messages: SpeedMessage[], labels: { user: string; assistant: string }): string {
  const heading = title.replace(/\s+/g, " ").trim().replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char] ?? char)
  const sections = ["# " + heading]
  for (const message of messages) {
    const content = visibleMessageText(message)
    if (content.trim()) sections.push("## " + (message.type === "user" ? labels.user : labels.assistant), content)
  }
  return sections.join("\n\n") + "\n"
}

export type SpeedSample = {
  idx: number
  timestamp: number
  outputTokens: number
  thinkingTokens: number
  ttftMs: number | null
  durationMs: number
  requestMs: number
  streamingMs: number | null
  tps: number
  wholeTps: number | null
  mode: "stream" | "whole"
  cacheHit: number | null
  model: { providerID: string; id: string } | null
}

export type SpeedModelRow = {
  key: string
  providerID: string
  modelId: string
  requests: number
  outputTokens: number
  totalTokens: number
  avgTps: number | null
  cost: number
}

export type SpeedSummary = {
  steps: number
  requestCount: number
  errorCount: number
  retries: number
  toolCount: number
  samples: SpeedSample[]
  series: SpeedSample[]
  avgTps: number | null
  peakTps: number | null
  latestTps: number | null
  seriesAvgTps: number | null
  avgTtftMs: number | null
  lastTtftMs: number | null
  modelTimeMs: number
  toolTimeMs: number
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  totalTokens: number
  cacheHit: number | null
  latestModel: { providerID: string; id: string } | null
  models: SpeedModelRow[]
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function hiddenReasoning(step: SpeedMessage): boolean {
  const tokens = step.tokens
  const reasoning = tokens ? Math.max(0, num(tokens.reasoning)) : 0
  if (reasoning <= 0 || !step.content) return false
  let chars = 0
  for (const part of step.content) {
    if (part && part.type === "reasoning" && typeof part.text === "string") chars += part.text.length
  }
  return chars < reasoning
}

/** Cache hit percentage (0..100), keeping one decimal just below 100. */
function cachePercent(read: number, prompt: number): number | null {
  if (prompt <= 0) return null
  const raw = (read / prompt) * 100
  if (raw >= 99 && raw < 100) return Math.floor(raw * 10) / 10
  return Math.round(raw)
}

/** Prompt cache hit percentage (0..100), keeping one decimal between 99 and 100. */
export function stepCacheHit(tokens: SpeedMessage["tokens"]): number | null {
  if (!tokens) return null
  const cache = tokens.cache || {}
  const read = Math.max(0, num(cache.read))
  const write = Math.max(0, num(cache.write))
  const input = Math.max(0, num(tokens.input))
  return cachePercent(read, input + read + write)
}

/**
 * Speed of one assistant step. Output counts output + reasoning tokens.
 * Decode time (first token to end of stream) is used when the provider
 * demonstrably streamed the reply; otherwise the whole request time is used,
 * like OpenCode's own turn measurement (hidden reasoning, buffered bursts).
 */
export function resolveStepSpeed(step: SpeedMessage): SpeedSample | null {
  if (!step || step.type !== "assistant" || !step.tokens) return null
  const out = Math.max(0, num(step.tokens.output)) + Math.max(0, num(step.tokens.reasoning))
  if (out <= 0) return null
  const time = step.time || {}
  const created = num(time.created)
  if (created <= 0) return null
  const first = num(time.firstToken)
  const streamed = num(time.streamed)
  const completed = num(time.completed)
  const end = streamed > 0 ? streamed : completed > 0 ? completed : 0
  if (end <= created) return null
  const requestMs = end - created
  const streamingMs = first > 0 && streamed > 0 ? Math.max(0, streamed - first) : null
  const ttftMs = first > 0 ? Math.max(0, first - created) : null
  const buffered =
    streamingMs != null && streamingMs < 1500 && streamingMs / requestMs < 0.06 && out >= 500
  const tooFast = streamingMs != null && out > (streamingMs / 1000) * 3000
  const isStreamed =
    streamingMs != null && streamingMs >= 500 && out >= 20 && !buffered && !tooFast && !hiddenReasoning(step)
  const durationMs = isStreamed && streamingMs != null ? streamingMs : requestMs
  if (!(durationMs > 0)) return null
  const tps = round1((out * 1000) / durationMs)
  if (!(tps > 0)) return null
  const wholeTps = round1((out * 1000) / requestMs)
  const model =
    step.model && step.model.id ? { providerID: step.model.providerID || "", id: step.model.id } : null
  return {
    idx: 0,
    timestamp: created,
    outputTokens: out,
    thinkingTokens: Math.max(0, num(step.tokens.reasoning)),
    ttftMs,
    durationMs,
    requestMs,
    streamingMs,
    tps,
    wholeTps,
    mode: isStreamed ? "stream" : "whole",
    cacheHit: stepCacheHit(step.tokens),
    model,
  }
}

/** Session throughput summary from assistant messages (oldest or newest first). */
export function summarizeSpeed(messages: SpeedMessage[], limit = 14): SpeedSummary {
  const rows = Array.isArray(messages) ? messages.filter((m) => m && typeof m === "object") : []
  const ordered = rows.slice().sort((a, b) => num(a.time && a.time.created) - num(b.time && b.time.created))
  const samples: SpeedSample[] = []
  const modelMap: Record<string, any> = {}
  let steps = 0
  let errorCount = 0
  let retries = 0
  let toolCount = 0
  let inputTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let modelTimeMs = 0
  let toolTimeMs = 0
  let ttftSum = 0
  let ttftCount = 0
  let lastTtft: number | null = null
  let latestModel: { providerID: string; id: string } | null = null

  for (const step of ordered) {
    if (step.type !== "assistant") continue
    steps++
    if (step.error) errorCount++
    if (step.retry) retries++
    const content = step.content || []
    for (const part of content) {
      if (!part || part.type !== "tool") continue
      toolCount++
      const t = part.time || {}
      const created = num(t.created)
      const done = num(t.completed)
      if (created > 0 && done > created) toolTimeMs += done - created
    }
    const tokens = step.tokens
    const input = tokens ? Math.max(0, num(tokens.input)) : 0
    const cache = tokens && tokens.cache ? tokens.cache : {}
    const read = Math.max(0, num(cache.read))
    const write = Math.max(0, num(cache.write))
    const output = tokens ? Math.max(0, num(tokens.output)) : 0
    const reasoning = tokens ? Math.max(0, num(tokens.reasoning)) : 0
    const generated = output + reasoning
    inputTokens += input
    cacheReadTokens += read
    cacheWriteTokens += write
    outputTokens += generated
    reasoningTokens += reasoning
    const model =
      step.model && step.model.id ? { providerID: step.model.providerID || "", id: step.model.id } : null
    if (model) latestModel = model
    let sample: SpeedSample | null = null
    if (tokens) {
      sample = resolveStepSpeed(step)
      if (sample) {
        sample.idx = samples.length + 1
        samples.push(sample)
        const start = sample.timestamp
        const end = num(step.time && step.time.streamed) > 0 ? num(step.time && step.time.streamed) : num(step.time && step.time.completed)
        if (end > start) modelTimeMs += end - start
        if (sample.ttftMs != null) {
          ttftSum += sample.ttftMs
          ttftCount++
          lastTtft = sample.ttftMs
        }
      }
    }
    if (model) {
      const key = model.providerID + "/" + model.id
      if (!modelMap[key]) {
        modelMap[key] = {
          key,
          providerID: model.providerID,
          modelId: model.id,
          requests: 0,
          outputTokens: 0,
          totalTokens: 0,
          avgTps: null,
          cost: 0,
          weightedOut: 0,
          weightedMs: 0,
        }
      }
      const row = modelMap[key]
      row.requests++
      row.outputTokens += generated
      row.totalTokens += input + read + write + generated
      row.cost += num(step.cost)
      if (sample) {
        row.weightedOut += sample.outputTokens
        row.weightedMs += sample.durationMs
      }
    }
  }

  const stream = samples.filter((s) => s.mode === "stream")
  const whole = samples.filter((s) => s.mode !== "stream")
  const sustained = stream.filter((s) => (s.streamingMs || 0) >= 3000 && s.outputTokens >= 100)
  let pool = sustained.length > 0 ? sustained : stream.length > 0 ? stream : whole
  if (pool.length >= 5) {
    const sorted = pool.map((s) => s.tps).sort((a, b) => a - b)
    const quantile = (p: number) => {
      const pos = (sorted.length - 1) * p
      const lo = Math.floor(pos)
      const hi = Math.ceil(pos)
      return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
    }
    const q1 = quantile(0.25)
    const q3 = quantile(0.75)
    const fence = Math.max(q3 + 1.5 * (q3 - q1), q3 * 1.25)
    const accepted = pool.filter((s) => s.tps <= fence || (s.wholeTps != null && s.wholeTps >= s.tps * 0.5))
    if (accepted.length > 0) pool = accepted
  }
  let poolOut = 0
  let poolMs = 0
  let peak = 0
  for (const s of pool) {
    poolOut += s.outputTokens
    poolMs += s.durationMs
    if (s.tps > peak) peak = s.tps
  }
  const avgTps = poolMs > 0 ? round1((poolOut * 1000) / poolMs) : null
  const peakTps = pool.length > 0 ? round1(peak) : null
  const latestTps = samples.length > 0 ? samples[samples.length - 1].tps : null
  const series = samples.slice(-Math.max(1, limit))
  let seriesOut = 0
  let seriesMs = 0
  for (const s of series) {
    seriesOut += s.outputTokens
    seriesMs += s.durationMs
  }
  const seriesAvgTps = seriesMs > 0 ? round1((seriesOut * 1000) / seriesMs) : null
  const prompt = inputTokens + cacheReadTokens + cacheWriteTokens
  const cacheHit = cachePercent(cacheReadTokens, prompt)
  const models: SpeedModelRow[] = []
  const keys = Object.keys(modelMap)
  for (const key of keys) {
    const row = modelMap[key]
    models.push({
      key: row.key,
      providerID: row.providerID,
      modelId: row.modelId,
      requests: row.requests,
      outputTokens: row.outputTokens,
      totalTokens: row.totalTokens,
      avgTps: row.weightedMs > 0 ? round1((row.weightedOut * 1000) / row.weightedMs) : null,
      cost: round1(row.cost * 10000) / 10000,
    })
  }
  models.sort((a, b) => b.requests - a.requests || b.totalTokens - a.totalTokens)

  return {
    steps,
    requestCount: steps,
    errorCount,
    retries,
    toolCount,
    samples,
    series,
    avgTps,
    peakTps,
    latestTps,
    seriesAvgTps,
    avgTtftMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : null,
    lastTtftMs: lastTtft,
    modelTimeMs,
    toolTimeMs,
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
    cacheHit,
    latestModel,
    models,
  }
}

export function fmtSpeed(tps: number | null | undefined): string {
  if (tps == null || !isFinite(tps) || tps <= 0) return "—"
  return (Math.round(tps * 10) / 10).toFixed(1) + " tok/s"
}

export function speedTone(tps: number | null | undefined): "status-success" | "status-warning" | undefined {
  if (tps == null || !isFinite(tps)) return undefined
  if (tps >= 60) return "status-success"
  if (tps < 25) return "status-warning"
  return undefined
}

export function fmtLatency(ms: number | null | undefined): string {
  if (ms == null || !isFinite(ms) || ms < 0) return "—"
  if (ms < 1000) return Math.round(ms) + "ms"
  const seconds = ms / 1000
  return (seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds))) + "s"
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !isFinite(ms) || ms <= 0) return "0s"
  if (ms < 1000) return Math.round(ms) + "ms"
  if (ms < 60000) {
    const seconds = ms / 1000
    return (seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds))) + "s"
  }
  const total = Math.round(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return minutes + "m " + (seconds < 10 ? "0" + seconds : String(seconds)) + "s"
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours + "h " + (rest < 10 ? "0" + rest : String(rest)) + "m"
}

// ---------------------------------------------------------------------------
// Budgets and reports
// ---------------------------------------------------------------------------

export type BudgetLevel = "ok" | "warn" | "over"

/** Spend against a USD limit; null when the limit is off (0 or invalid). */
export function budgetState(spent: number, limit: number): { ratio: number; level: BudgetLevel } | null {
  const cap = Number(limit)
  if (!isFinite(cap) || cap <= 0) return null
  const used = isFinite(spent) && spent > 0 ? spent : 0
  const ratio = used / cap
  return { ratio, level: ratio >= 1 ? "over" : ratio >= 0.8 ? "warn" : "ok" }
}

function csvCell(value: unknown): string {
  let text = String(value ?? "")
  // Spreadsheets evaluate cells starting with these characters as formulas; prefix text cells only.
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(?:\.\d+)?$/.test(text)) text = "'" + text
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

function csvNumber(value: number, digits = 6): string {
  if (!isFinite(value) || value === 0) return "0"
  return String(Math.round(value * Math.pow(10, digits)) / Math.pow(10, digits))
}

/** One tidy CSV: totals, usage rows by model/provider/agent/project, then the 14-day cost series. */
export function summaryCsv(summary: Summary): string {
  const rows: (string | number)[][] = [["section", "key", "sessions", "cost_usd", "tokens", "cache_hit_percent"]]
  const usageRow = (section: string, key: string, sessions: number, cost: number, usage: Usage, cacheHit: number) =>
    [section, key, sessions, csvNumber(cost), csvNumber(totalTokens(usage)), csvNumber(cacheHit * 100, 1)]
  rows.push(usageRow("total", "", summary.count, summary.cost, summary.usage, summary.cacheHit))
  for (const row of summary.models) rows.push(usageRow("model", row.name, row.sessions, row.cost, row.usage, row.cacheHit))
  for (const row of summary.providers) rows.push(usageRow("provider", row.name, row.sessions, row.cost, row.usage, row.cacheHit))
  for (const row of summary.agents) rows.push(usageRow("agent", row.name, row.sessions, row.cost, row.usage, row.cacheHit))
  for (const row of summary.projects) rows.push(usageRow("project", row.key, row.sessions.length, row.cost, row.usage, cacheHitRate(row.usage)))
  for (let i = 0; i < summary.daily.labels.length; i++) {
    rows.push(["day", summary.daily.labels[i], "", csvNumber(summary.daily.values[i] || 0), "", ""])
  }
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n"
}

export type ReportLabels = {
  title: string
  generated: string
  total: string
  sessions: string
  cost: string
  tokens: string
  cache: string
  byModel: string
  byProvider: string
  byAgent: string
  byProject: string
  daily: string
  day: string
  name: string
}

/** Markdown report: totals, usage tables and the 14-day cost list. */
export function summaryMarkdown(summary: Summary, labels: ReportLabels, scope: string, generated: string): string {
  const cell = (value: unknown) => String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ")
  const table = (rows: string[][]) => [
    "| " + rows[0].map(cell).join(" | ") + " |",
    "| " + rows[0].map(() => "---").join(" | ") + " |",
    ...rows.slice(1).map((row) => "| " + row.map(cell).join(" | ") + " |"),
  ]
  const usageTable = (list: { name: string; sessions: number; cost: number; usage: Usage; cacheHit: number }[]) =>
    table([
      [labels.name, labels.sessions, labels.cost, labels.tokens, labels.cache],
      ...list.map((row) => [row.name, String(row.sessions), fmtCost(row.cost), fmtTokens(totalTokens(row.usage)), fmtPct(row.cacheHit)]),
    ])
  const out = [
    "# " + labels.title,
    "",
    scope + " · " + labels.generated + ": " + generated,
    "",
    "## " + labels.total,
    "",
    "- " + labels.sessions + ": " + summary.count,
    "- " + labels.cost + ": " + fmtCost(summary.cost),
    "- " + labels.tokens + ": " + fmtTokens(totalTokens(summary.usage)),
    "- " + labels.cache + ": " + fmtPct(summary.cacheHit),
  ]
  if (summary.models.length) out.push("", "## " + labels.byModel, "", ...usageTable(summary.models))
  if (summary.providers.length) out.push("", "## " + labels.byProvider, "", ...usageTable(summary.providers))
  if (summary.agents.length) out.push("", "## " + labels.byAgent, "", ...usageTable(summary.agents))
  if (summary.projects.length) {
    out.push("", "## " + labels.byProject, "", ...table([
      [labels.name, labels.sessions, labels.cost, labels.tokens],
      ...summary.projects.map((row) => [row.key, String(row.sessions.length), fmtCost(row.cost), fmtTokens(totalTokens(row.usage))]),
    ]))
  }
  if (summary.daily.labels.length) {
    out.push("", "## " + labels.daily, "", ...table([
      [labels.day, labels.cost],
      ...summary.daily.labels.map((label, i) => [label, fmtCost(summary.daily.values[i] || 0)]),
    ]))
  }
  return out.join("\n") + "\n"
}
