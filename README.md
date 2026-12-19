# OpenCode Workbench

[Tiếng Việt](README.vi.md)

OpenCode Workbench adds context usage, model speed and session statistics to OpenCode Desktop and the terminal UI. Created by [Luh3o](https://github.com/luh3o).

[Install on Windows](#install-on-windows) · [Screenshots](#screenshots) · [Use Workbench](#use-workbench) · [Credits](#credits)

![Workbench Overview showing token and cache totals, the date filter and a 14-day cost chart](docs/images/desktop-overview.png)

*Overview in OpenCode Desktop. Cost figures are hidden in the screenshots.*

## Screenshots

| Context usage | Model speed |
| --- | --- |
| <img src="docs/images/desktop-context.png" width="360" alt="Context popover with window usage, input and output tokens, and cache hit rate"> | <img src="docs/images/desktop-speed.png" width="360" alt="Model speed popover with average, peak, latest throughput and cache charts"> |
| Click the **context ring** to see context usage, token counts and cache hits. Select **Open usage panel → Overview** for totals across sessions. | Click the **clock next to `tok/s`** to see average, peak and latest speed, plus throughput and cache history. |

### Animated border

All three effect areas, recorded on OpenCode Desktop with conversation text and session names hidden. To try them, open **Workbench settings → Effects**, pick an **Effect area**, and turn on **Preview**.

#### Messages

![Animated beam following the perimeter of the message area above the composer](docs/images/desktop-beam-messages.gif)

#### Working frame

![Animated beam running around the outside of the full working frame](docs/images/desktop-beam-working-frame.gif)

#### Sidebar

![Animated beam following the full perimeter of the left sidebar](docs/images/desktop-beam-sidebar.gif)

## Install on Windows

You’ll need Git, PowerShell and OpenCode. For Desktop features, use a build with support for the experimental GUI plugin contract 1.22.

Run in PowerShell:

```powershell
$workbenchSource = Join-Path $env:USERPROFILE 'opencode-workbench'
git clone https://github.com/luh3o/opencode-workbench.git $workbenchSource
$workbenchPlugins = Join-Path $env:USERPROFILE '.config\opencode\plugins'
New-Item -ItemType Directory -Path $workbenchPlugins -Force | Out-Null
New-Item -ItemType Junction -Path (Join-Path $workbenchPlugins 'opencode-workbench') -Target $workbenchSource
```

If Workbench is already linked in your OpenCode plugins folder, keep the existing link and skip these commands to avoid installing it twice.

1. In OpenCode Desktop, open **Settings → Extensions → Plugins** and enable **OpenCode Workbench**. Reload or restart Desktop if the plugin is missing.
2. Approve the `shaders` permission if you want the animated border. Desktop may ask you to approve the updated files again after an update.
3. To update a clone, run `git pull` in the source folder and reload the plugin.

If you're upgrading from the first Workbench build, use **Copy settings JSON** before updating. After reloading, enable **OpenCode Workbench** if prompted and use **Import settings JSON** to restore your display and effect preferences.

## Use Workbench

| Where | What you can do |
| --- | --- |
| Desktop title bar | Click the sliders icon at the top right to open Workbench settings directly. |
| Desktop composer | Click the context ring for token and cache details. Click the clock next to `tok/s` for speed statistics. |
| Desktop command palette or composer | Run **Workbench: Open usage panel**, or enter `/workbench` in the composer. |
| Workbench settings | Choose an animated border region, palette, speed and thickness. Use **Preview** to check it before sending a message. |
| Terminal UI | Enter `/workbench` or `/usage` to open the usage page. The terminal UI shows statistics in Vietnamese. |

The Desktop context ring uses green below 50% used, orange from 50% and red from 90%. Speed is orange below 25 tok/s, uses the theme's foreground color from 25 to under 60 tok/s, and is green from 60 tok/s. Speed is an estimate based on recent session telemetry and appears once data is available. The animated border is a Desktop feature and follows the reduced-motion setting.

## Troubleshooting

- **Plugin missing:** Confirm the junction points to the cloned folder and that the folder contains `package.json` and `gui/plugin.toml`, then restart OpenCode.
- **Border missing:** Enable the animated border and grant the `shaders` permission. If reduced motion is enabled, the border is paused.
- **Uninstall:** Disable the plugin in OpenCode. To remove its registration, delete just the `opencode-workbench` junction under `.config\opencode\plugins` in File Explorer. The cloned source folder is separate.

## Develop

With Node.js 26 and npm, run `npm ci`, `npm test` and `npm run typecheck` in the source folder.

## Credits

Inspired by [AGY Powertools](https://github.com/WhiteBr1ck/agy-powertools), the original project by WhiteBr1ck for Antigravity. OpenCode Workbench is built for OpenCode’s plugin APIs.

## License

[MIT](LICENSE)
