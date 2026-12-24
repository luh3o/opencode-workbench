import ui from "@opencode/ui"
import type { Workbench } from "./workbench.ts"
import {
  BG_DEFAULT_OPACITY,
  BG_IMAGE_MAX,
  BG_OPACITY_MAX,
  BG_OPACITY_MIN,
  bgImageDataFile,
  bgImageRefFor,
  bytesToBase64,
  imageMime,
  isBgImageRef,
} from "./workbench.ts"
import {
  BEAM_DEFAULT_PALETTE,
  BEAM_DEFAULT_SPEED,
  BEAM_DEFAULT_STYLE,
  BEAM_DEFAULT_TARGET,
  BEAM_DEFAULT_THICKNESS,
  BEAM_PALETTE_IDS,
  BEAM_SCALE_PERCENT_MAX,
  BEAM_SCALE_PERCENT_MIN,
  BEAM_STYLE_IDS,
  BEAM_TARGET_IDS,
  isBeamPalette,
  isBeamStyle,
  isBeamTarget,
} from "./beam.ts"

const B64_LOOKUP = (() => {
  const table = new Int16Array(128)
  table.fill(-1)
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  for (let i = 0; i < alphabet.length; i++) table[alphabet.charCodeAt(i)] = i
  return table
})()

// Yields between chunks so the plugin VM stays under its draw watchdog on large images.
async function base64ToBytes(data: string): Promise<Uint8Array | null> {
  const clean = data.replace(/\s+/g, "")
  if (!clean || clean.length % 4 !== 0) return null
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0
  const out = new Uint8Array((clean.length / 4) * 3 - pad)
  const CHUNK = 40000
  const char = (code: number) => code === 61 ? 0 : code < 128 ? B64_LOOKUP[code] : -1
  let i = 0
  let o = 0
  while (i < clean.length) {
    const end = Math.min(clean.length, i + CHUNK)
    for (; i < end; i += 4) {
      const c0 = char(clean.charCodeAt(i))
      const c1 = char(clean.charCodeAt(i + 1))
      const c2 = char(clean.charCodeAt(i + 2))
      const c3 = char(clean.charCodeAt(i + 3))
      if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return null
      const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
      if (o < out.length) out[o++] = (n >> 16) & 255
      if (o < out.length) out[o++] = (n >> 8) & 255
      if (o < out.length) out[o++] = n & 255
    }
    if (i < clean.length) await task.wait()
  }
  return out
}

async function dataUrlBytes(dataUrl: string): Promise<{ bytes: Uint8Array; ext: string } | null> {
  const match = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]*)$/i.exec(dataUrl)
  if (!match) return null
  const mime = match[1].toLowerCase()
  const ext = mime === "jpeg" || mime === "jpg" ? "jpg"
    : mime === "svg+xml" ? "svg"
      : mime === "png" || mime === "webp" || mime === "gif" || mime === "bmp" ? mime : ""
  if (!ext) return null
  const bytes = await base64ToBytes(match[2])
  return bytes && bytes.length > 0 ? { bytes, ext } : null
}

function shortPath(value: string, max: number): string {
  if (value.length <= max) return value
  const head = Math.ceil((max - 1) / 2)
  return value.slice(0, head) + "…" + value.slice(-(max - 1 - head))
}

export const BUDGET_DAILY_MAX = 50
export const BUDGET_MONTHLY_MAX = 500
// Room for the data:image/...;base64, prefix so an exported image always passes validBgImage on import.
export const BG_IMAGE_MAX_BYTES = Math.floor(((BG_IMAGE_MAX - 32) * 3) / 4)

export function createSettings(wb: Workbench) {
  const { Dialog, Toast, System, Workspace, Sessions, Layout, I18n, App } = wb.ctx.services
  const {
    changed, settingsChanged, T, dense, reducedMotion,
    pillOn, footerOn, speedOn, beamOn, beamPalette, beamSpeed, beamThickness, beamTarget, beamStyle,
    summaryCards, lightMode, notifyDone, budgetDaily, budgetMonthly,
    bgImage, bgOpacity, density, invalidateBgImage,
  } = wb
  const displayStores = { pill: pillOn, footer: footerOn, speed: speedOn, beam: beamOn }
  const extraStores = { summaryCards, lightMode, notifyDone }
  const validBudget = (value: unknown, max: number): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max
  async function exportSettings(): Promise<void> {
    let bgImageValue = bgImage.Get()
    if (isBgImageRef(bgImageValue.trim())) {
      const dataFile = bgImageDataFile(bgImageValue.trim())
      let data = ""
      try {
        if (App && typeof App.ReadDataBytesAsync === "function") {
          const bytes = await App.ReadDataBytesAsync(dataFile)
          if (bytes && bytes.length > 0) data = "data:" + imageMime(dataFile) + ";base64," + await bytesToBase64(bytes)
        }
      } catch {
        data = ""
      }
      bgImageValue = data
    }
    System.CopyText(JSON.stringify({ version: 1,
      ...Object.fromEntries(Object.entries(displayStores).map(([name, store]) => [name, store.Get()])),
      ...Object.fromEntries(Object.entries(extraStores).map(([name, store]) => [name, store.Get()])),
      beamPalette: beamPalette.Get(), beamTarget: beamTarget.Get(), beamStyle: beamStyle.Get(),
      beamSpeed: beamSpeed.Get(), beamThickness: beamThickness.Get(),
      density: dense() ? "compact" : "comfortable",
      budgetDaily: budgetDaily.Get(), budgetMonthly: budgetMonthly.Get(),
      bgImage: bgImageValue, bgOpacity: bgOpacity.Get(),
    }))
    Toast.Success(T("settings.copied"))
  }

  async function storeBgImageBytes(ref: string, bytes: Uint8Array): Promise<boolean> {
    if (!App || typeof App.WriteDataFileAsync !== "function") return false
    try {
      const result = await App.WriteDataFileAsync(bgImageDataFile(ref), bytes)
      if (result && result.ok) invalidateBgImage()
      return !!(result && result.ok)
    } catch {
      return false
    }
  }

  async function persistBgDataUrl(dataUrl: string): Promise<string | null> {
    const parsed = await dataUrlBytes(dataUrl)
    if (!parsed || parsed.bytes.length > BG_IMAGE_MAX_BYTES) return null
    const ref = bgImageRefFor("bg-image." + parsed.ext)
    return await storeBgImageBytes(ref, parsed.bytes) ? ref : null
  }

  async function migrateBgImage(): Promise<void> {
    const src = bgImage.Get().trim()
    if (!src || !/^data:image\//i.test(src)) return
    const ref = await persistBgDataUrl(src)
    if (ref && bgImage.Get().trim() === src) bgImage.Set(ref)
  }

  // Allowed: http(s), data:image, or a workspace-relative path (not a scheme and not a protocol-relative //host).
  function validBgImage(src: string): boolean {
    if (!src || src.length > BG_IMAGE_MAX) return false
    if (/^(https?:|data:image\/)/i.test(src)) return true
    return !/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[/\\]{2}/.test(src)
  }

  async function pickBgImageUrl(): Promise<void> {
    const text = await Dialog.PromptAsync({ title: T("settings.bgImageUrl"), body: T("settings.bgImageHint") })
    if (text == null) return
    const src = text.trim()
    if (!src) {
      bgImage.Set("")
      changed.Fire()
      return
    }
    if (!validBgImage(src)) {
      Toast.Error(T("settings.bgImageError"))
      return
    }
    bgImage.Set(src)
    changed.Fire()
    Toast.Success(T("settings.bgImageSet"))
  }

  function workspaceDirectory(): string | undefined {
    try {
      const routed = Sessions.Routed()
      const current = routed ? Sessions.Get(routed.id) : null
      if (current && current.directory) return current.directory
      for (const session of Sessions.List()) if (session.directory) return session.directory
    } catch {
      // Fall through: no active workspace directory to resolve against.
    }
    return undefined
  }

  async function pickBgImageFile(): Promise<void> {
    if (!Workspace || typeof Workspace.PickFileAsync !== "function") {
      void pickBgImageUrl()
      return
    }
    let picked: string[] | null | undefined
    try {
      picked = await Workspace.PickFileAsync({
        title: T("settings.bgImage"),
        extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"],
      })
    } catch {
      picked = null
    }
    const path = picked && picked[0]
    if (!path) return
    const readBytes = async (source: string): Promise<Uint8Array | null> => {
      try {
        if (typeof Workspace.ReadBytesAsync !== "function") return null
        const result = await Workspace.ReadBytesAsync(source)
        return result && result.length > 0 ? result : null
      } catch {
        return null
      }
    }
    const directory = workspaceDirectory()
    let relative: string | null = null
    try {
      if (directory && typeof Workspace.Relative === "function") relative = Workspace.Relative(path, directory)
    } catch {
      relative = null
    }
    // The picker returns an absolute path; the sandboxed readers usually want the workspace-relative one.
    const bytes = (await readBytes(path)) || (relative ? await readBytes(relative) : null)
    if (bytes) {
      // Base64 grows by 4/3: reject before encoding so a huge picked file is not copied in memory.
      if (bytes.length > BG_IMAGE_MAX_BYTES) {
        Toast.Error(T("settings.bgImageTooLarge"))
        return
      }
      const ref = bgImageRefFor(path)
      if (await storeBgImageBytes(ref, bytes)) {
        bgImage.Set(ref)
        changed.Fire()
        Toast.Success(T("settings.bgImageSet"))
        return
      }
      // Older hosts cannot write plugin data files; fall back to a data URL kept in the store.
      const data = "data:" + imageMime(path) + ";base64," + await bytesToBase64(bytes)
      if (data.length > BG_IMAGE_MAX) {
        Toast.Error(T("settings.bgImageTooLarge"))
        return
      }
      bgImage.Set(data)
      changed.Fire()
      Toast.Success(T("settings.bgImageSet"))
      return
    }
    if (relative) {
      bgImage.Set(relative)
      changed.Fire()
      Toast.Success(T("settings.bgImageSet"))
      return
    }
    Toast.Error(T("settings.bgImageOutside"))
  }

  async function importSettings(): Promise<void> {
    const text = await Dialog.PromptAsync({ title: T("settings.import"), body: T("settings.importHint") })
    if (text == null) return
    let value
    try {
      value = JSON.parse(text)
    } catch {
      Toast.Error(T("settings.importError"))
      return
    }
    const validScale = (scale: unknown): scale is number => typeof scale === "number"
      && scale >= BEAM_SCALE_PERCENT_MIN && scale <= BEAM_SCALE_PERCENT_MAX
    if (value?.version !== 1 || !Object.keys(displayStores).every((name) => typeof value[name] === "boolean")
      || !Object.keys(extraStores).every((name) => value[name] === undefined || typeof value[name] === "boolean")
      || !isBeamPalette(value.beamPalette) || !isBeamTarget(value.beamTarget)
      || (value.beamStyle !== undefined && !isBeamStyle(value.beamStyle))
      || !validScale(value.beamSpeed) || !validScale(value.beamThickness)
      || (value.density !== undefined && value.density !== "comfortable" && value.density !== "compact")
      || (value.bgImage !== undefined && (typeof value.bgImage !== "string" || (value.bgImage !== "" && !validBgImage(value.bgImage.trim()))))
      || (value.bgOpacity !== undefined && (typeof value.bgOpacity !== "number" || !Number.isFinite(value.bgOpacity)
        || value.bgOpacity < BG_OPACITY_MIN || value.bgOpacity > BG_OPACITY_MAX))
      || (value.budgetDaily !== undefined && !validBudget(value.budgetDaily, BUDGET_DAILY_MAX))
      || (value.budgetMonthly !== undefined && !validBudget(value.budgetMonthly, BUDGET_MONTHLY_MAX))) {
      Toast.Error(T("settings.importError"))
      return
    }
    if (!await Dialog.ConfirmAsync({ title: T("settings.import"), body: T("settings.importConfirm") })) return
    for (const [name, store] of Object.entries(displayStores)) store.Set(value[name])
    for (const [name, store] of Object.entries(extraStores)) if (typeof value[name] === "boolean") store.Set(value[name])
    beamPalette.Set(value.beamPalette)
    beamTarget.Set(value.beamTarget)
    if (isBeamStyle(value.beamStyle)) beamStyle.Set(value.beamStyle)
    beamSpeed.Set(value.beamSpeed)
    beamThickness.Set(value.beamThickness)
    if (value.density === "comfortable" || value.density === "compact") density.Set(value.density)
    if (typeof value.budgetDaily === "number") budgetDaily.Set(value.budgetDaily)
    if (typeof value.budgetMonthly === "number") budgetMonthly.Set(value.budgetMonthly)
    let nextBgImage = typeof value.bgImage === "string" ? value.bgImage : undefined
    if (nextBgImage && /^data:image\//i.test(nextBgImage.trim())) {
      const ref = await persistBgDataUrl(nextBgImage.trim())
      if (ref) nextBgImage = ref
    }
    if (typeof value.bgImage === "string") {
      bgImage.Set(nextBgImage ?? "")
      changed.Fire()
    }
    if (typeof value.bgOpacity === "number") bgOpacity.Set(value.bgOpacity)
    Toast.Success(T("settings.imported"))
  }

  function settingsEntries() {
    return [
      { id: "density", title: T("settings.density"), description: T("settings.densityDesc") },
      { id: "summaryCards", title: T("settings.summaryCards"), description: T("settings.summaryCardsDesc") },
      { id: "bgImage", title: T("settings.bgImage"), description: T("settings.bgImageDesc") },
      { id: "bgOpacity", title: T("settings.bgOpacity"), description: T("settings.bgOpacityDesc") },
      { id: "pill", title: T("settings.pill"), description: T("settings.pillDesc") },
      { id: "footer", title: T("settings.footer"), description: T("settings.footerDesc") },
      { id: "speed", title: T("settings.speed"), description: T("settings.speedDesc") },
      { id: "lightMode", title: T("settings.lightMode"), description: T("settings.lightModeDesc") },
      { id: "notifyDone", title: T("settings.notifyDone"), description: T("settings.notifyDoneDesc") },
      { id: "budgetDaily", title: T("settings.budgetDaily"), description: T("settings.budgetDailyDesc") },
      { id: "budgetMonthly", title: T("settings.budgetMonthly"), description: T("settings.budgetMonthlyDesc") },
      { id: "beam", title: T("settings.beam"), description: T("settings.beamDesc") },
      { id: "beamTarget", title: T("settings.beamTarget"), description: T("settings.beamTargetDesc") },
      { id: "beamPalette", title: T("settings.beamPalette"), description: T("settings.beamPaletteDesc") },
      { id: "beamStyle", title: T("settings.beamStyle"), description: T("settings.beamStyleDesc") },
      { id: "beamSpeed", title: T("settings.beamSpeed"), description: T("settings.beamSpeedDesc") },
      { id: "beamThickness", title: T("settings.beamThickness"), description: T("settings.beamThicknessDesc") },
      { id: "beamPreview", title: T("settings.beamPreview"), description: T("settings.beamPreviewDesc") },
    ]
  }

  function renderActions(view: View): UiNode {
    return ui.button({
      text: T("actions.openPanel"),
      icon: "window-analytics",
      variant: "outline",
      size: "small",
      onPress: view.Handler(() => Layout.OpenPanel("usage")),
    })
  }

  function renderSettings(view: View): UiNode | null {
    const toggleRow = (id: string, title: string, description: string, checked: boolean, set: (on: boolean) => void, disabled = false) =>
      ui.settingsRow(
        { id, title, description },
        ui.switch({
          checked,
          disabled,
          onChange: view.Handler((ev) => {
            set(ev.checked === true)
            changed.Fire()
          }),
        }),
      )
    const version = [
      "s5",
      settingsChanged.Version(),
      wb.beam.preview,
      pillOn.Version(),
      footerOn.Version(),
      speedOn.Version(),
      density.Version(),
      beamOn.Version(),
      beamPalette.Version(),
      beamSpeed.Version(),
      beamThickness.Version(),
      beamTarget.Version(),
      beamStyle.Version(),
      summaryCards.Version(),
      lightMode.Version(),
      notifyDone.Version(),
      budgetDaily.Version(),
      budgetMonthly.Version(),
      bgImage.Version(),
      bgOpacity.Version(),
      reducedMotion() ? "rm1" : "rm0",
      I18n.Locale().id,
    ].join("|")
    return view.Memo("workbench-settings", version, () => {
      const bg = bgImage.Get().trim()
      const picked = isBgImageRef(bg)
      const embedded = bg.startsWith("data:")
      const bgLabel = picked || embedded ? T("settings.bgImagePicked") : shortPath(bg, 44)
      const beamDisabled = !beamOn.Get() || lightMode.Get()
      return ui.col({ w: "full", maxW: 720, gap: 16, pb: 24 }, [
        ui.settingsList({ title: T("settings.appearanceGroup") }, [
          ui.settingsRow(
            { id: "density", title: T("settings.density"), description: T("settings.densityDesc") },
            ui.segmented({
              items: [
                { id: "comfortable", label: T("settings.density.comfortable") },
                { id: "compact", label: T("settings.density.compact") },
              ],
              value: dense() ? "compact" : "comfortable",
              onChange: view.Handler((ev) => {
                if (ev.value !== "comfortable" && ev.value !== "compact") return
                density.Set(ev.value)
                changed.Fire()
              }),
            }),
          ),
          toggleRow("summaryCards", T("settings.summaryCards"), T("settings.summaryCardsDesc"), summaryCards.Get(), (on) => summaryCards.Set(on)),
          ui.settingsRow(
            {
              id: "bgImage",
              title: T("settings.bgImage"),
              description: bg ? T("settings.bgImageCurrent", { path: bgLabel }) : T("settings.bgImageDesc"),
              help: bg && !picked && !embedded && bgLabel !== bg ? bg : undefined,
            },
            ui.row({ gap: 6, align: "center", wrap: true }, [
              ui.button({
                text: T(bg ? "settings.bgImageChange" : "settings.bgImagePick"),
                size: "small",
                variant: "outline",
                onPress: view.Handler(() => pickBgImageFile()),
              }),
              ui.button({
                text: T("settings.bgImageUrl"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => pickBgImageUrl()),
              }),
              bg
                ? ui.button({
                    text: T("settings.bgImageClear"),
                    size: "small",
                    variant: "ghost",
                    onPress: view.Handler(() => {
                      bgImage.Set("")
                      changed.Fire()
                    }),
                  })
                : null,
            ]),
          ),
          ui.settingsRow(
            { id: "bgOpacity", title: T("settings.bgOpacity"), description: T("settings.bgOpacityDesc") },
            ui.slider({
              w: 150,
              value: bgOpacity.Get(),
              min: BG_OPACITY_MIN,
              max: BG_OPACITY_MAX,
              step: 5,
              showValue: true,
              size: "small",
              disabled: !bg,
              onChange: view.Handler((ev) => {
                if (typeof ev.numberValue === "number") {
                  bgOpacity.Set(Math.min(BG_OPACITY_MAX, Math.max(BG_OPACITY_MIN, Math.round(ev.numberValue))))
                  changed.Fire()
                }
              }),
            }),
          ),
        ]),
        ui.settingsList({ title: T("settings.group") }, [
          toggleRow("pill", T("settings.pill"), T("settings.pillDesc"), pillOn.Get(), (on) => pillOn.Set(on)),
          toggleRow("footer", T("settings.footer"), T("settings.footerDesc"), footerOn.Get(), (on) => footerOn.Set(on)),
          toggleRow("speed", T("settings.speed"), T("settings.speedDesc"), speedOn.Get(), (on) => speedOn.Set(on)),
        ]),
        ui.settingsList({ title: T("settings.budgetGroup") }, [
          toggleRow("lightMode", T("settings.lightMode"), T("settings.lightModeDesc"), lightMode.Get(), (on) => {
            lightMode.Set(on)
            if (on && wb.beam.preview) wb.setBeamPreview(false)
          }),
          toggleRow("notifyDone", T("settings.notifyDone"), T("settings.notifyDoneDesc"), notifyDone.Get(), (on) => notifyDone.Set(on)),
          ui.settingsRow(
            { id: "budgetDaily", title: T("settings.budgetDaily"), description: T("settings.budgetDailyDesc") },
            ui.slider({
              w: 150,
              value: budgetDaily.Get(),
              min: 0,
              max: BUDGET_DAILY_MAX,
              step: 0.5,
              showValue: true,
              size: "small",
              onChange: view.Handler((ev) => {
                if (typeof ev.numberValue === "number") {
                  budgetDaily.Set(Math.min(BUDGET_DAILY_MAX, Math.max(0, Math.round(ev.numberValue * 100) / 100)))
                  changed.Fire()
                }
              }),
            }),
          ),
          ui.settingsRow(
            { id: "budgetMonthly", title: T("settings.budgetMonthly"), description: T("settings.budgetMonthlyDesc") },
            ui.slider({
              w: 150,
              value: budgetMonthly.Get(),
              min: 0,
              max: BUDGET_MONTHLY_MAX,
              step: 5,
              showValue: true,
              size: "small",
              onChange: view.Handler((ev) => {
                if (typeof ev.numberValue === "number") {
                  budgetMonthly.Set(Math.min(BUDGET_MONTHLY_MAX, Math.max(0, Math.round(ev.numberValue * 100) / 100)))
                  changed.Fire()
                }
              }),
            }),
          ),
        ]),
        ui.settingsList({ title: T("settings.beamGroup") }, [
          ui.settingsRow(
            { id: "beam", title: T("settings.beam"), description: T("settings.beamDesc") },
            ui.switch({
              checked: beamOn.Get(),
              disabled: lightMode.Get(),
              onChange: view.Handler((ev) => {
                beamOn.Set(ev.checked === true)
                changed.Fire()
              }),
            }),
          ),
          ui.settingsRow(
            { id: "beamTarget", title: T("settings.beamTarget"), description: T("settings.beamTargetDesc") },
            ui.select({
              w: 150,
              value: beamTarget.Get(),
              disabled: beamDisabled,
              options: BEAM_TARGET_IDS.map((id) => ({ value: id, label: T("beam.target." + id) })),
              onChange: view.Handler((ev) => {
                if (ev.value && isBeamTarget(ev.value)) beamTarget.Set(ev.value)
              }),
            }),
          ),
          ui.settingsRow(
            { id: "beamPalette", title: T("settings.beamPalette"), description: T("settings.beamPaletteDesc") },
            ui.select({
              w: 150,
              value: beamPalette.Get(),
              disabled: beamDisabled,
              options: BEAM_PALETTE_IDS.map((id) => ({ value: id, label: T("beam.palette." + id) })),
              onChange: view.Handler((ev) => {
                if (ev.value) beamPalette.Set(ev.value)
              }),
            }),
          ),
          ui.settingsRow(
            { id: "beamStyle", title: T("settings.beamStyle"), description: T("settings.beamStyleDesc") },
            ui.select({
              w: 150,
              value: isBeamStyle(beamStyle.Get()) ? beamStyle.Get() : BEAM_DEFAULT_STYLE,
              disabled: beamDisabled,
              options: BEAM_STYLE_IDS.map((id) => ({ value: id, label: T("beam.style." + id) })),
              onChange: view.Handler((ev) => {
                if (ev.value && isBeamStyle(ev.value)) beamStyle.Set(ev.value)
              }),
            }),
          ),
          ui.settingsRow(
            { id: "beamSpeed", title: T("settings.beamSpeed"), description: T("settings.beamSpeedDesc") },
            ui.slider({
              w: 150,
              value: beamSpeed.Get(),
              min: BEAM_SCALE_PERCENT_MIN,
              max: BEAM_SCALE_PERCENT_MAX,
              step: 5,
              showValue: true,
              size: "small",
              disabled: beamDisabled,
              onChange: view.Handler((ev) => {
                if (typeof ev.numberValue === "number") beamSpeed.Set(Math.round(ev.numberValue))
              }),
            }),
          ),
          ui.settingsRow(
            { id: "beamThickness", title: T("settings.beamThickness"), description: T("settings.beamThicknessDesc") },
            ui.slider({
              w: 150,
              value: beamThickness.Get(),
              min: BEAM_SCALE_PERCENT_MIN,
              max: BEAM_SCALE_PERCENT_MAX,
              step: 5,
              showValue: true,
              size: "small",
              disabled: beamDisabled,
              onChange: view.Handler((ev) => {
                if (typeof ev.numberValue === "number") beamThickness.Set(Math.round(ev.numberValue))
              }),
            }),
          ),
          ui.settingsRow(
            { id: "beamPreview", title: T("settings.beamPreview"), description: T("settings.beamPreviewDesc") },
            ui.switch({
              checked: wb.beam.preview,
              disabled: beamDisabled || reducedMotion(),
              onChange: view.Handler((ev) => {
                wb.setBeamPreview(ev.checked === true)
              }),
            }),
          ),
        ]),
        ui.col({ w: "full", gap: 4 }, [
          reducedMotion() ? ui.text(T("settings.beamReducedMotion"), { size: 12, color: "text-weak", wrap: true }) : null,
          ui.text(T("settings.beamNote"), { size: 12, color: "text-weak", wrap: true }),
          ui.text(T("settings.generalNote"), { size: 12, color: "text-weak", wrap: true }),
        ]),
        ui.row({ w: "full", gap: 8, wrap: true }, [
          ui.button({ text: T("settings.export"), variant: "outline", size: "small", onPress: view.Handler(exportSettings) }),
          ui.button({ text: T("settings.import"), variant: "outline", size: "small", onPress: view.Handler(importSettings) }),
          ui.button({
            text: T("settings.reset"),
            icon: "reset",
            variant: "ghost",
            size: "small",
            onPress: view.Handler(async () => {
              const confirmed = typeof Dialog.ConfirmAsync === "function"
                ? await Dialog.ConfirmAsync({ title: T("settings.reset"), body: T("settings.resetConfirm") })
                : true
              if (!confirmed) return
              pillOn.Set(true)
              footerOn.Set(true)
              speedOn.Set(true)
              density.Set("comfortable")
              summaryCards.Set(true)
              lightMode.Set(false)
              notifyDone.Set(true)
              budgetDaily.Set(0)
              budgetMonthly.Set(0)
              bgImage.Set("")
              bgOpacity.Set(BG_DEFAULT_OPACITY)
              beamOn.Set(true)
              beamPalette.Set(BEAM_DEFAULT_PALETTE)
              beamSpeed.Set(BEAM_DEFAULT_SPEED)
              beamThickness.Set(BEAM_DEFAULT_THICKNESS)
              beamTarget.Set(BEAM_DEFAULT_TARGET)
              beamStyle.Set(BEAM_DEFAULT_STYLE)
              wb.setBeamPreview(false)
            }),
          }),
        ]),
      ])
    })
  }

  void migrateBgImage()
  return { exportSettings, pickBgImageUrl, pickBgImageFile, importSettings, entries: settingsEntries, renderActions, render: renderSettings }
}

export type Settings = ReturnType<typeof createSettings>
