import { Plugin } from "@opencode/plugin"

// The desktop UI lives in gui/; the server part only carries the package identity
// so OpenCode can load the bundle.
export default Plugin.define({
  id: "workbench",
  setup() {},
})
