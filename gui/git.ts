import ui from "@opencode/ui"
import type { Workbench } from "./workbench.ts"

export type VcsInfo = { data?: { branch?: { current?: string } } }
export type ProjectWorktrees = { directory: string }[]
export type GitFile = { file: string; additions?: number; deletions?: number; status?: string }
export type FileDiff = { file: string; patch?: string; additions?: number; deletions?: number; status?: string; more?: boolean }

export function createGit(wb: Workbench, hooks: { onBranchUpdated?: () => void }) {
  const { Server, Sessions, I18n, System, Toast, Tabs } = wb.ctx.services
  const { changed, T } = wb
  const copyText = (text: string, messageKey: string): void => {
    try {
      System.CopyText(text)
      Toast.Success(T(messageKey))
    } catch {
      // Clipboard failures leave the list usable.
    }
  }
  let branchVersion = 0
  const branchSearch = wb.ctx.CreateEditor()
  let branchListOpen = false
  let diffFile: string | null = null
  let diffRequestedFor: string | null = null
  branchSearch.Changed.Connect(() => changed.Fire())
  Sessions.RoutedChanged.Connect(() => {
    if (branchSearch.Text()) branchSearch.SetText("")
    diffFile = null
    diffRequestedFor = null
  })
  function toggleDiff(session: Session, file: string): void {
    diffFile = diffFile === file ? null : file
    diffRequestedFor = diffFile ? session.id : null
    changed.Fire()
  }

  function gitResource<T>(session: Session, path: string, version: string | number = branchVersion): Resource<T> {
    return Server.Resource<T>(path + "?location%5Bdirectory%5D=" + encodeURIComponent(session.directory), version, { server: session.serverId })
  }

  // Working-tree state changes with session activity, not only with branch events.
  function gitWorkVersion(session: Session): string {
    return branchVersion + ":" + session.version
  }

  function worktreeList(view: View, session: Session, resource: Resource<ProjectWorktrees>): UiNode {
    const normalize = (path: string) => {
      const windows = /^[a-z]:|^[\\/]{2}/i.test(path)
      const value = windows ? path.replace(/\\/g, "/").toLowerCase() : path
      return value.replace(/\/+$/, "") || "/"
    }
    const current = normalize(session.directory)
    const directories = new Map<string, string>([[current, session.directory]])
    if (resource.status === "ready" && Array.isArray(resource.json)) {
      for (const entry of resource.json) {
        if (typeof entry?.directory !== "string" || !entry.directory) continue
        const key = normalize(entry.directory)
        if (!directories.has(key)) directories.set(key, entry.directory)
      }
    }
    return ui.col({ w: "full", gap: 4 }, [
      ui.divider({}),
      ui.text(T("git.worktrees"), { size: 12, weight: "semibold" }),
      resource.status !== "ready" ? ui.text(T(resource.status === "loading" ? "git.worktreesLoading" : "git.worktreesUnavailable"),
        { size: 12, color: "text-weak", wrap: true }) : null,
      ...[...directories].map(([key, directory]) => ui.row({ key, w: "full", align: "center", gap: 6, wrap: true }, [
        ui.text(directory, { size: 12, grow: 1, shrink: true, truncate: true, help: directory }),
        key === current ? ui.badge({ text: T("git.currentWorktree"), variant: "neutral" }) : null,
        ui.button({
          text: T("git.copy"), size: "small", variant: "ghost",
          onPress: view.Handler(() => copyText(directory, "git.pathCopied")),
        }),
        ui.button({
          text: T("git.openSession"), size: "small", variant: "outline",
          onPress: view.Handler(() => {
            try {
              Tabs.Open({ directory, server: session.serverId, focus: true })
            } catch {
              // Opening a draft is best-effort when the host does not support draft tabs.
            }
          }),
        }),
      ])),
    ])
  }

  function fileStatus(view: View, session: Session, status: Resource<{ data?: GitFile[] }>, diff?: Resource<{ data?: FileDiff[] }>): UiNode[] {
    const files = status.status === "ready" && Array.isArray(status.json?.data)
      ? status.json.data.filter((entry) => typeof entry?.file === "string" && entry.file) : []
    if (!files.length) return [ui.divider({}), ui.text(T(status.status === "loading" ? "git.statusLoading"
      : status.status === "error" ? "git.statusUnavailable" : "git.statusClean"), { size: 12, color: "text-weak", wrap: true })]
    const patches = diff?.status === "ready" && Array.isArray(diff.json?.data) ? diff.json.data : []
    const rows: UiNode[] = [
      ui.divider({}),
      ui.text(T("git.statusCount", { count: files.length }), { size: 12, weight: "semibold" }),
      ...files.slice(0, 100).map((entry, index) => {
        const adds = typeof entry.additions === "number" && entry.additions > 0 ? "+" + entry.additions : ""
        const dels = typeof entry.deletions === "number" && entry.deletions > 0 ? "-" + entry.deletions : ""
        const label = typeof entry.status === "string" ? T("git.state." + entry.status) : ""
        const open = diffFile === entry.file
        const body: (UiNode | null)[] = [
          ui.row({
            key: entry.file + ":" + index,
            w: "full",
            align: "center",
            gap: 8,
            cursor: "pointer",
            hover: "surface-hover",
            radius: 6,
            role: "button",
            focusable: true,
            label: entry.file,
            onPress: view.Handler(() => toggleDiff(session, entry.file)),
          }, [
            ui.text(entry.file, { size: 12, grow: 1, shrink: true, truncate: true, help: entry.file }),
            label.startsWith("git.state.") ? null : ui.badge({ text: label, variant: "neutral" }),
            adds || dels ? ui.text([adds, dels].filter(Boolean).join(" "), { size: 11, color: "text-weak", tabular: true }) : null,
          ]),
        ]
        if (open) {
          const entryDiff = patches.find((item) => item?.file === entry.file)
          if (diff?.status === "loading") {
            body.push(ui.row({ w: "full", gap: 6, align: "center" }, [
              ui.loader({ size: 12 }),
              ui.text(T("git.diffLoading"), { size: 11, color: "text-weaker" }),
            ]))
          } else if (diff?.status === "error") {
            body.push(ui.text(T("git.diffUnavailable"), { size: 11, color: "status-warning", wrap: true }))
          } else if (entryDiff?.patch) {
            body.push(ui.code({ key: "git-diff:" + index, w: "full", content: entryDiff.patch, language: "diff", maxLines: 200 }))
          } else {
            body.push(ui.text(T("git.diffEmpty"), { size: 11, color: "text-weak", wrap: true }))
          }
        }
        return ui.col({ key: "file:" + entry.file + ":" + index, w: "full", gap: 4 }, body)
      }),
    ]
    if (files.length > 100) rows.push(ui.text(T("git.statusTruncated"), { size: 11, color: "text-weak" }))
    return rows
  }

  function branchList(view: View, session: Session, branches?: Resource<{ data?: string[] }>, vcs?: Resource<VcsInfo>, worktrees?: Resource<ProjectWorktrees>, status?: Resource<{ data?: GitFile[] }>, diff?: Resource<{ data?: FileDiff[] }>): UiNode | null {
    if (!session.directory) return null
    const current = vcs?.json?.data?.branch?.current
    const query = branchSearch.Text().trim().toLowerCase()
    const names = branches?.status === "ready" && Array.isArray(branches.json?.data) ? [...new Set(branches.json.data)] : []
    const filtered = names.filter((name) => name.toLowerCase().includes(query))
    return ui.collapsible({ key: "git-branches", title: T("git.branches"), open: branchListOpen,
      badge: branchListOpen && branches?.status === "ready" ? I18n.Number(filtered.length) : undefined,
      onToggle: view.Handler(({ open }) => {
        if (open === undefined) return
        branchListOpen = open
        changed.Fire()
      }),
    }, branchListOpen ? [
      ui.field({ key: "git-branch-search", editor: branchSearch, w: "full", size: "small", clearable: true,
        label: T("git.search"), placeholder: T("git.search") }),
      !filtered.length ? ui.text(T(branches?.status === "loading" ? "git.loading" : branches?.status === "error" ? "git.unavailable" : query ? "git.noMatches" : "git.empty"),
        { size: 12, color: "text-weak", wrap: true }) : null,
      ...filtered.map((name) => ui.row({ key: name, w: "full", align: "center", gap: 6 }, [
        ui.text(name, { size: 12, color: "text-base", grow: 1, shrink: true, truncate: true, help: name }),
        name === current ? ui.text(T("git.current"), { size: 11, color: "text-weak" }) : null,
        ui.button({
          text: T("git.copy"), size: "small", variant: "ghost",
          onPress: view.Handler(() => copyText(name, "git.copied")),
        }),
      ])),
      worktrees ? worktreeList(view, session, worktrees) : null,
      ...(status ? fileStatus(view, session, status, diff) : []),
    ] : [])
  }

  Server.OnEvent("vcs.branch.updated", { allServers: true }).Connect(() => {
    branchVersion++
    hooks.onBranchUpdated?.()
    if (branchListOpen) changed.Fire()
  })

  return {
    toggleDiff, gitResource, gitWorkVersion, branchList,
    isBranchListOpen: () => branchListOpen,
    getDiffRequestedFor: () => diffRequestedFor,
  }
}

export type Git = ReturnType<typeof createGit>
