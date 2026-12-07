import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"

// The plain checkout's ports, unless `devport run` sets a worktree's own. The API reads the root
// `.env` too, so the proxy reads it here as well: a port set there moves both servers. The
// process environment still wins over the file.
const rootEnv = loadEnv("development", fileURLToPath(new URL("../..", import.meta.url)), [
  "API_PORT",
  "WEB_PORT",
])
const API_PORT = Number(rootEnv.API_PORT ?? 6971)
const WEB_PORT = Number(rootEnv.WEB_PORT ?? 6973)

// The paths the API answers on the app's origin, as patterns. In dev the proxy sends them to the
// Hono server. Each is anchored to a whole segment: a plain `/api` key would match by prefix
// and send a workspace slugged `apify` to the API.
const API_PATHS = ["^/api/", "^/rpc/", "^/healthz$"]

export default defineConfig({
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: {
    alias: { "~": fileURLToPath(new URL("src", import.meta.url)) },
  },
  server: {
    port: WEB_PORT,
    strictPort: true,
    proxy: Object.fromEntries(
      API_PATHS.map(path => [path, { target: `http://localhost:${API_PORT}` }]),
    ),
  },
})
