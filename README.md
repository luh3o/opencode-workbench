# OpenCode Workbench

[Tiếng Việt](README.vi.md)

OpenCode Workbench is a plugin by [Luh3o](https://github.com/luh3o) for OpenCode Desktop and the terminal UI. It brings context usage, token counts, cache hits, cost and model speed into the session interface.

Inspired by [AGY Powertools](https://github.com/WhiteBr1ck/agy-powertools), the original project by WhiteBr1ck for Antigravity. OpenCode Workbench is built for OpenCode's plugin APIs.

## Install on Windows

Use a recent OpenCode v2 build. Desktop features require the experimental GUI plugin contract 1.22. The clone requires access to the GitHub repository.

Run in PowerShell:

```powershell
$workbenchSource = Join-Path $env:USERPROFILE 'opencode-workbench'
git clone https://github.com/luh3o/opencode-workbench.git $workbenchSource
$workbenchPlugins = Join-Path $env:USERPROFILE '.config\opencode\plugins'
New-Item -ItemType Directory -Path $workbenchPlugins -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $workbenchPlugins 'opencode-workbench') -Target $workbenchSource
```

If you already linked the project as `opencode-powertools`, keep that link and skip these commands. A second link can make OpenCode discover the same plugin twice.

1. In OpenCode Desktop, open **Settings → Extensions → Plugins** and enable **OpenCode Workbench**. Reload or restart Desktop if the plugin is missing.
2. Approve the `shaders` permission if you want the animated border. Desktop may ask you to approve the updated files again after an update.
3. To update a clone, run `git pull` in the source folder and reload the plugin.

## Use Workbench

| Where | What you can do |
| --- | --- |
| Desktop title bar | Click the sliders icon at the top right to open Workbench settings directly. |
| Desktop composer | Click the context ring for token and cache details. Click the clock next to `tok/s` for speed statistics. |
| Desktop command palette or composer | Run **Workbench: Open usage panel** or enter `/powertools` for the usage dashboard. |
| Workbench settings | Choose an animated border region, palette, speed and thickness. Use **Preview** to check it before sending a message. |
| Terminal UI | Start OpenCode and enter `/powertools` or `/usage` to open the usage page. The terminal UI shows statistics in Vietnamese. |

The Desktop context ring uses green below 50% used, orange from 50% and red from 90%. Speed is orange below 25 tok/s, uses the theme's foreground color from 25 to under 60 tok/s, and is green from 60 tok/s. Speed is an estimate based on recent session telemetry and appears once data is available. The animated border is a Desktop feature and follows the reduced-motion setting.

## Develop

With Node.js 26 and npm, run `npm ci`, `npm test` and `npm run typecheck` in the source folder.

## License

[MIT](LICENSE)
