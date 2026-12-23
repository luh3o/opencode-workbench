import test from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import {
  BEAM_DEFAULT_PALETTE,
  BEAM_DEFAULT_TARGET,
  BEAM_PALETTE_IDS,
  BEAM_PALETTES,
  BEAM_STYLE_IDS,
  BEAM_TARGET_IDS,
  beamState,
  beamUniforms,
  isBeamPalette,
  isBeamStyle,
  isBeamTarget,
} from "../gui/beam.ts"

test("beam palettes and uniforms pack as the shader expects", () => {
  assert.deepEqual(BEAM_PALETTE_IDS, Object.keys(BEAM_PALETTES))
  assert.equal(BEAM_DEFAULT_PALETTE, "gemini")
  for (const id of BEAM_PALETTE_IDS) {
    const colors = BEAM_PALETTES[id]
    assert.ok(colors.length >= 2 && colors.length <= 8)
    for (const color of colors) {
      assert.equal(color.length, 4)
      for (const value of color) assert.ok(value >= 0 && value <= 1)
    }
  }

  const gemini = beamUniforms("gemini", 100, 100)
  assert.equal(gemini.length, 37)
  assert.equal(gemini[32], 6)
  assert.equal(gemini[33], 1)
  assert.equal(gemini[34], 1)
  assert.deepEqual(gemini.slice(0, 4), [0.26, 0.52, 0.96, 1])
  assert.deepEqual(gemini.slice(20, 24), [0.2, 0.66, 0.33, 1])
  assert.deepEqual(gemini.slice(24, 28), [0, 0, 0, 0])

  const neon = beamUniforms("neon", 200, 50)
  assert.equal(neon[32], 4)
  assert.equal(neon[33], 2)
  assert.equal(neon[34], 0.5)
  assert.deepEqual(neon.slice(16, 20), [0, 0, 0, 0], "unused color slots stay zero")

  // Unknown palettes fall back to the default; scales clamp to 0.25..2; bad scales default to 1.
  assert.deepEqual(beamUniforms("nope", 1, 999), beamUniforms("gemini", 25, 200))
  assert.equal(beamUniforms("aurora", Number.NaN, 0)[33], 1)
  const clamped = beamUniforms("aurora", -5, 1e9)
  assert.equal(clamped[33], 0.25)
  assert.equal(clamped[34], 2)
  assert.deepEqual(beamUniforms("toString", 100, 100), gemini)
  assert.equal(isBeamPalette("aurora"), true)
  assert.equal(isBeamPalette("toString"), false)
  assert.equal(isBeamPalette(3), false)

  // Waiting on the user uses the built-in slow amber cue instead of the chosen palette.
  const waiting = beamUniforms("gemini", 100, 100, true)
  assert.equal(waiting[32], 5)
  assert.deepEqual(waiting.slice(0, 4), [0.86, 0.35, 0.02, 0.35])
  assert.deepEqual(waiting.slice(16, 20), [0.86, 0.35, 0.02, 0.35])
  assert.ok(Math.abs(waiting[33] - 0.35) < 1e-9)
  assert.equal(waiting[34], 1)
  assert.ok(Math.abs(beamUniforms("gemini", 200, 100, true)[33] - 0.7) < 1e-9)
  assert.equal(beamUniforms("gemini", 25, 100, true)[33], 0.25, "waiting speed never drops below the slowest valid speed")

  // Beam styles pack into slot 36; bad styles fall back to flow.
  assert.equal(gemini[36], 0)
  assert.equal(beamUniforms("ice", 100, 100, false, "breathe")[36], 1)
  assert.equal(beamUniforms("ice", 100, 100, false, "nope")[36], 0)
  assert.equal(isBeamStyle("breathe"), true)
  assert.equal(isBeamStyle("flow"), true)
  assert.equal(isBeamStyle("spin"), false)
  for (const id of ["pastel", "ember", "ice"]) assert.equal(isBeamPalette(id), true)
  assert.deepEqual(BEAM_STYLE_IDS, ["flow", "breathe"])
})

test("effect area targets are limited to shader shell regions", () => {
  assert.deepEqual(BEAM_TARGET_IDS, ["content", "timeline", "sidebar"])
  assert.equal(BEAM_DEFAULT_TARGET, "timeline")
  assert.equal(isBeamTarget("timeline"), true)
  assert.equal(isBeamTarget("sidebar"), true)
  assert.equal(isBeamTarget("window"), false)
  assert.equal(isBeamTarget(""), false)
  assert.equal(isBeamTarget(null), false)
})

test("beam state separates active work, waiting on the user and idle", () => {
  assert.equal(beamState(null), "off")
  assert.equal(beamState(undefined), "off")
  assert.equal(beamState({ busy: false, status: "idle" }), "off")
  assert.equal(beamState({ busy: true }), "working")
  assert.equal(beamState({ busy: true, status: "busy" }), "working")
  assert.equal(beamState({ busy: true, status: "waiting-permission" }), "waiting")
  assert.equal(beamState({ busy: true, status: "waiting-question" }), "waiting")
  // Sessions on another server report waiting states with busy false; they still deserve the cue.
  assert.equal(beamState({ busy: false, status: "waiting-permission" }), "waiting")
  assert.equal(beamState({ status: "waiting-question" }), "waiting")
})

test("manifest declares the shader capability, beam stores and search entries", () => {
  const toml = readFileSync(new URL("../gui/plugin.toml", import.meta.url), "utf8")
  const gui = new URL("../gui/", import.meta.url)
  const init = readdirSync(gui).filter((name) => name.endsWith(".ts")).map((name) => readFileSync(new URL(name, gui), "utf8")).join("\n")
  const shader = readFileSync(new URL("../gui/beam.wgsl", import.meta.url), "utf8")

  assert.match(toml, /^capabilities = \["shaders"\]$/m)
  const declaredStores = [...toml.matchAll(/\[\[stores\]\]\s*\nname = "([^"]+)"/g)].map((match) => match[1])
  const usedStores = [...init.matchAll(/Store\.(?:Value|Memory|SessionValue)(?:<[^>]+>)?\("([^"]+)"/g)].map((match) => match[1])
  assert.ok(usedStores.length >= 6)
  for (const name of usedStores) assert.ok(declaredStores.includes(name), "store declared: " + name)
  const searchIds = [...toml.matchAll(/\[\[settings_search\]\]\s*\nid = "([^"]+)"/g)].map((match) => match[1])
  for (const id of ["pill", "footer", "density", "beam", "beamTarget", "beamPalette", "beamStyle", "beamSpeed", "beamThickness", "beamPreview", "summaryCards", "bgImage", "bgOpacity"]) {
    assert.ok(searchIds.includes(id), "settings search entry: " + id)
    assert.ok(init.includes('id: "' + id + '"'), "settings row or entry: " + id)
  }
  assert.ok(Buffer.byteLength(shader) <= 64 * 1024, "shader fits the 64 KiB limit")
  assert.match(shader, /@fragment\s+fn fs_main\(in: RuneShaderIn\) -> @location\(0\) vec4<f32>/)
  assert.match(shader, /rune_sample_srgb\(in\.uv\)/)
  assert.match(shader, /let output_alpha = alpha \+ background_alpha;/, "the beam stays visible over transparent timeline pixels")
  assert.match(shader, /1\.0 - smoothstep\(-0\.2 \* thickness/, "reversed smoothstep edges rewritten")
  assert.match(shader, /if \(sd < -27\.0 \* thickness\)/, "frame interior skips the beam math")
})
