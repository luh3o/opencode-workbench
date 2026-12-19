import { Plugin } from "@opencode/plugin"

// The desktop UI lives in gui/ and the CLI UI in src/tui.tsx; the server part only
// carries the package identity so OpenCode can load the bundle.
export default Plugin.define({
  id: "powertools",
  setup() {},
})
