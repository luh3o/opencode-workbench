<p align="center">
  <img src="docs/images/workbench-mark.svg" width="100" height="100" alt="OpenCode Workbench">
</p>

<h1 align="center">OpenCode Workbench</h1>

<p align="center"><strong>See context usage, model speed, and cost right inside OpenCode.</strong></p>

<p align="center">Open details for the current session or review usage across sessions. On Desktop, an animated border shows when OpenCode is working.</p>

<p align="center">
  <a href="#install-on-windows"><img src="https://img.shields.io/badge/OpenCode-Desktop%20%2B%20TUI-3b5b82" alt="OpenCode Desktop and TUI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2e705e" alt="MIT License"></a>
</p>

<p align="center">
  <a href="#install-on-windows">Install</a> ·
  <a href="#use-workbench">Usage</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="README.vi.md">Tiếng Việt</a>
</p>

![Workbench Overview showing token and cache totals, the date filter and a 14-day cost chart](docs/images/desktop-overview.png)

*Overview in OpenCode Desktop. Cost figures are hidden in the screenshots.*

## What's new

- **Cost budgets:** set daily or monthly budgets in USD (0 turns them off); a yellow chip appears at 80% and a red chip at 100% near the composer.
- **Light mode:** turns off the animated beam and shrinks background images; effects also pause while the window is hidden.
- **Background session notifications:** get a system notification when a session you are not viewing finishes.
- **Report export:** export the current overview as CSV or Markdown.
- **Richer charts:** switch the 14-day chart between cost and tokens, and compare the last 7 days with the week before.
- **Easier search:** stop a history search mid-run, see its progress and the match count for each session.
- **Convenient Git:** copy a branch name or worktree path, and open a draft session in any worktree.
- **Fuller terminal UI:** today's cost, the token breakdown, and sessions that are running or waiting.
- **Cleaner settings:** grouped by purpose, a header shortcut to the usage dashboard, and a confirmation before restoring defaults.

## Install on Windows

You’ll need Git, PowerShell and OpenCode. For Desktop features, use a build with support for the experimental GUI plugin contract 1.22.

If Workbench is already linked in your OpenCode plugins folder, keep the existing link and skip these commands to avoid installing it twice.

Run in PowerShell:

```powershell
$workbenchSource = Join-Path $env:USERPROFILE 'opencode-workbench'
git clone https://github.com/luh3o/opencode-workbench.git $workbenchSource
$workbenchPlugins = Join-Path $env:USERPROFILE '.config\opencode\plugins'
New-Item -ItemType Directory -Path $workbenchPlugins -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $workbenchPlugins 'opencode-workbench') -Target $workbenchSource
```

1. In OpenCode Desktop, open **Settings → Extensions → Plugins** and enable **OpenCode Workbench**. Reload or restart Desktop if the plugin is missing.
2. Approve the `shaders` permission if you want the animated border. Desktop may ask you to approve the updated files again after an update.
3. To update a clone, run `git pull` in the source folder and reload the plugin.

If you're upgrading from the first Workbench build, use **Copy settings JSON** before updating. After reloading, enable **OpenCode Workbench** if prompted and use **Import settings JSON** to restore your display and effect preferences.

## Use Workbench

- **Desktop settings.** Click the sliders icon at the top right to open Workbench settings, grouped into **Appearance & tables** (panel density, summary cards, background image and opacity), **Composer & conversation** (context ring, stats under messages, speed), **Performance & alerts** (light mode, notifications, daily and monthly budgets) and **Beam effect**. The header button opens the usage dashboard directly, and **Restore defaults** asks for confirmation first.
- **Themes.** Pick one of six Workbench themes in **Settings › Appearance**: Ocean, Sunset, Midnight, Matcha, Rose and Lavender, each with light and dark variants.
- **Background image.** In **Workbench settings → Appearance & tables**, click **Choose image…** to open the system file picker (PNG, JPG, WebP, GIF, BMP, SVG). OpenCode's sandbox only lets plugins read files inside the current workspace, so the chosen image must live in the project folder; it is then copied into the plugin's data folder (about 3 MB max) and stays after a restart, while settings only keep a short reference; exporting settings embeds the image as a data URL. Files outside the workspace are refused with a clear message — copy them into the project folder or use **Paste URL…**, which accepts an `http(s)` image URL, a `data:image/...` URL, or a workspace-relative path (for example `assets/bg.jpg`). The image covers the window; adjust **Background opacity** between 5% and 80% (default 15%) and click **Remove image** to turn it off.
- **At a glance.** Click the Workbench button in the title bar for a quick summary of spend, tokens, sessions and running or waiting work in the selected range. The app badge counts background sessions that finished while you were away until you open them.
- **Lighter & alerts.** In Workbench settings, **Light mode** turns off the animated beam and shrinks background images to cut memory use; the beam also pauses while the window is hidden. **Notify when a background session finishes** shows a system notification for sessions you are not viewing. Set a **daily** or **monthly budget** (USD, 0 turns it off) to get a yellow chip at 80% and a red chip at 100% near the composer.
- **Desktop usage dashboard.** Enter `/workbench` in the composer or choose **Workbench: Open usage panel** from the command palette. The panel has **Session**, **Overview** and **Activity** tabs.
- **Overview.** Filter by Today, 7 days, 30 days or all time, review totals, a **Today** cost tile, the 14-day cost chart, and usage by project, provider and agent. Today's cost, the Today card and the chart use OpenCode's message-level session stats, so a conversation spanning several days is charged to the day each step happened. Expand a project to see its usage and open a recent session. Search recent conversations across sessions, including terminal commands and output, loading older sessions and more matches on demand, with a **Stop searching** button, progress and match counts. Switch the 14-day chart between cost and tokens, compare the last 7 days with the week before, and export the current view as **CSV** or **Markdown**.
- **Activity.** Find running sessions and child sessions, requests awaiting permission or input, recently completed sessions and the latest errors.
- **Session details.** Open the conversation outline to jump to a prompt, search prompts and replies, or search the full conversation. Sort recent turns by cost, filter by model, time range or errors, or copy the conversation as Markdown. Expand **Git branches** to see the current branch, filter branches, copy a branch name, list project worktrees with **Copy** and **Open draft session**, read workspace changes and click a file to view its read-only diff. The composer shows the workspace, Git branch, checklist progress (hidden once all tasks are done) and OpenCode Go limits when applicable.
- **Desktop border effects.** In Workbench settings, open **Beam effect** to choose the area, palette (Gemini, Aurora, Colorful, Neon, Pastel, Ember, Ice), style (Circling or Breathe), speed and thickness. Toggle **Preview** to try it.
- **Messages & overview.** Below each message, colored chips summarize input/output tokens, reasoning, cache, cost and steps. The session header stays native, so OpenCode's own context button is unchanged. The Overview tab adds a cache reuse ring and a colored cache tile.
- **Terminal UI.** Enter `/workbench` or `/usage` to open the usage page. It shows today's cost, the token breakdown (input, output, reasoning, cache read and write), running or waiting sessions, and the existing totals and charts. The terminal UI displays statistics in Vietnamese.

The Desktop context ring uses green below 50% used, orange from 50% and red from 90%. Speed is orange below 25 tok/s, uses the theme's foreground color from 25 to under 60 tok/s, and is green from 60 tok/s. Speed is an estimate based on recent session telemetry and appears once data is available. The animated border is a Desktop feature and follows the reduced-motion setting.

## Screenshots

### Context usage

Click the context ring to see token counts and cache hits. Select **Open usage panel → Overview** for totals across sessions.

<img src="docs/images/desktop-context.png" width="360" alt="Context usage · OpenCode Workbench">

### Model speed

Click the clock next to `tok/s` to see recent, average and peak speed, plus throughput and cache charts.

<img src="docs/images/desktop-speed.png" width="360" alt="Model speed · OpenCode Workbench">

### Animated border

All three effect areas, recorded on OpenCode Desktop with conversation text and session names hidden. To try them, open **Workbench settings → Effects**, pick an **Effect area**, and turn on **Preview**.

#### Messages

![Animated beam following the perimeter of the message area above the composer](docs/images/desktop-beam-messages.gif)

#### Working frame

![Animated beam running around the outside of the full working frame](docs/images/desktop-beam-working-frame.gif)

#### Sidebar

![Animated beam following the full perimeter of the left sidebar](docs/images/desktop-beam-sidebar.gif)

## Troubleshooting

- **Plugin missing:** Confirm the junction points to the cloned folder and that the folder contains `package.json` and `gui/plugin.toml`, then restart OpenCode.
- **Border missing:** Enable the animated border and grant the `shaders` permission. If reduced motion is enabled, the border is paused.
- **Uninstall:** Disable the plugin in OpenCode. To remove its registration, delete just the `opencode-workbench` junction under `.config\opencode\plugins` in File Explorer. The cloned source folder is separate.

## Develop

With Node.js 26 and npm, run `npm ci`, `npm test` and `npm run typecheck` in the source folder.

## Credits

OpenCode Workbench is developed by [Luh3o](https://github.com/luh3o).

Inspired by [AGY Powertools](https://github.com/WhiteBr1ck/agy-powertools), the original project by WhiteBr1ck for Antigravity. OpenCode Workbench is built for OpenCode’s plugin APIs.

## License

[MIT](LICENSE)
