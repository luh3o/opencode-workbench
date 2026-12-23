export function registerThemes(ctx: WindowContext): void {
  ctx.AddTheme({
    id: "ocean",
    name: "Workbench Ocean",
    light: {
      seeds: {
        neutral: "#64748b",
        primary: "#0284c7",
        success: "#16a34a",
        warning: "#d97706",
        error: "#dc2626",
        info: "#2563eb",
        interactive: "#0369a1",
        diffAdd: "#16a34a",
        diffDelete: "#dc2626",
      },
    },
    dark: {
      seeds: {
        neutral: "#475569",
        primary: "#38bdf8",
        success: "#34d399",
        warning: "#fbbf24",
        error: "#f87171",
        info: "#60a5fa",
        interactive: "#7dd3fc",
        diffAdd: "#34d399",
        diffDelete: "#f87171",
      },
    },
  })
  ctx.AddTheme({
    id: "sunset",
    name: "Workbench Sunset",
    light: {
      seeds: {
        neutral: "#78716c",
        primary: "#ea580c",
        success: "#16a34a",
        warning: "#ca8a04",
        error: "#dc2626",
        info: "#2563eb",
        interactive: "#c2410c",
        diffAdd: "#16a34a",
        diffDelete: "#dc2626",
      },
    },
    dark: {
      seeds: {
        neutral: "#57534e",
        primary: "#fb923c",
        success: "#4ade80",
        warning: "#facc15",
        error: "#f87171",
        info: "#60a5fa",
        interactive: "#fdba74",
        diffAdd: "#4ade80",
        diffDelete: "#f87171",
      },
    },
  })
  ctx.AddTheme({
    id: "midnight",
    name: "Workbench Midnight",
    light: {
      palette: {
        neutral: "#f4f6ff", ink: "#1b1f38", primary: "#4f46e5", accent: "#7c3aed",
        success: "#15803d", warning: "#b45309", error: "#be123c", info: "#1d4ed8",
        interactive: "#4338ca", diffAdd: "#15803d", diffDelete: "#be123c",
      },
    },
    dark: {
      palette: {
        neutral: "#161a2e", ink: "#e6e9ff", primary: "#818cf8", accent: "#a78bfa",
        success: "#34d399", warning: "#fbbf24", error: "#fb7185", info: "#60a5fa",
        interactive: "#c4b5fd", diffAdd: "#34d399", diffDelete: "#fb7185",
      },
    },
  })
  ctx.AddTheme({
    id: "matcha",
    name: "Workbench Matcha",
    light: {
      palette: {
        neutral: "#f3f8ee", ink: "#1d2a20", primary: "#2f855a", accent: "#65a30d",
        success: "#15803d", warning: "#a16207", error: "#be123c", info: "#0369a1",
        interactive: "#276749", diffAdd: "#15803d", diffDelete: "#be123c",
      },
    },
    dark: {
      palette: {
        neutral: "#12231b", ink: "#e3f4e6", primary: "#34d399", accent: "#a3e635",
        success: "#4ade80", warning: "#fbbf24", error: "#fb7185", info: "#38bdf8",
        interactive: "#86efac", diffAdd: "#4ade80", diffDelete: "#fb7185",
      },
    },
  })
  ctx.AddTheme({
    id: "rose",
    name: "Workbench Rose",
    light: {
      palette: {
        neutral: "#fdf2f6", ink: "#2a1722", primary: "#be185d", accent: "#a21caf",
        success: "#15803d", warning: "#b45309", error: "#be123c", info: "#1d4ed8",
        interactive: "#9d174d", diffAdd: "#15803d", diffDelete: "#be123c",
      },
    },
    dark: {
      palette: {
        neutral: "#241820", ink: "#f7e8f0", primary: "#f472b6", accent: "#f0abfc",
        success: "#34d399", warning: "#fbbf24", error: "#fb7185", info: "#60a5fa",
        interactive: "#f9a8d4", diffAdd: "#34d399", diffDelete: "#fb7185",
      },
    },
  })
  ctx.AddTheme({
    id: "lavender",
    name: "Workbench Lavender",
    light: {
      palette: {
        neutral: "#f6f3ff", ink: "#211b35", primary: "#6d28d9", accent: "#a21caf",
        success: "#15803d", warning: "#b45309", error: "#be123c", info: "#0369a1",
        interactive: "#5b21b6", diffAdd: "#15803d", diffDelete: "#be123c",
      },
    },
    dark: {
      palette: {
        neutral: "#1a1729", ink: "#ece9ff", primary: "#a78bfa", accent: "#f0abfc",
        success: "#34d399", warning: "#fbbf24", error: "#fb7185", info: "#7dd3fc",
        interactive: "#c4b5fd", diffAdd: "#34d399", diffDelete: "#fb7185",
      },
    },
  })
}

