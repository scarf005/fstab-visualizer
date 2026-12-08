import { defineConfig } from "vite-plus"
import solid from "vite-plugin-solid"

// https://vite.dev/config/
export default defineConfig({
  base: "./",
  plugins: [solid()],
  fmt: { semi: false, printWidth: 80 },
  lint: {
    ignorePatterns: ["dist/**"],
    options: { typeAware: true, typeCheck: true },
  },
  test: { environment: "node" },
  staged: { "*": "vp check --no-error-on-unmatched-pattern" },
})
