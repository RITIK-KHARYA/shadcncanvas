// server/dev.ts — Dev entry point that serves the Vite app AND provides
// the HTTP bridge for MCP tools to create components on the canvas.
//
// The Express API server handles /api/* routes. Non-API routes are handled
// by the Vite dev server (attached as final middleware).

import express from "express"
import { toNodeHandler } from "better-auth/node"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { registerGraphRoutes } from "./graph-routes.ts"
import { auth } from "./auth.ts"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const ROOT = path.resolve(__dirname, "..")
const SRC = path.resolve(ROOT, "src")

async function main() {
  console.log("Starting dev server with MCP bridge…")

  // ── Start Vite dev server on port 5174 ────────────────────────────────
  const vite = await import("vite")
  const viteServer = await vite.createServer({
    root: ROOT,
    server: {
      port: 5174,
      host: false,
      hmr: { port: 5175 },
      proxy: {
        "/api": {
          target: "http://localhost:5173",
          changeOrigin: true,
        },
      },
    },
    resolve: {
      alias: {
        "@": SRC,
      },
    },
  })

  // Vite middleware is attached to Express below, after all API routes.
  await viteServer.listen(5174);

  // ── Express API server on port 5173 ───────────────────────────────────
  const app = express()

  // Better Auth needs the raw request stream. Mount it before the JSON body
  // parser so the same-origin auth calls work on both dev ports (5173 and
  // 5174) without the Vite proxy/plug-in being in the path.
  const authHandler = toNodeHandler(auth)
  app.use((req: any, res: any, next: any) => {
    if (req.path.startsWith("/api/auth")) {
      void authHandler(req, res)
      return
    }
    next()
  })

  app.use(express.json())

  // GET /api/health
  app.get("/api/health", (_req: any, res: any) => {
    res.json({ ok: true, time: new Date().toISOString() })
  })

  registerGraphRoutes(app)

  // Attach Vite middleware as the final Express middleware (after all API routes).
  app.use((req: any, res: any, next: any) => {
    if (req.path.startsWith("/api/")) return next()
    viteServer.middlewares(req, res, next)
  })

  const PORT = Number(process.env.PORT) || 5173
  app.listen(PORT, "localhost", () => {
    console.log(`  MCP API:        http://localhost:${PORT}/ (MCP bridge)`)
    console.log(`  Vite app:       http://localhost:5174/ (proxied via /)`)
    console.log(`  Vite HMR:       ws://localhost:5175`)
  })
}

main().catch((err) => {
  console.error("Dev server failed:", err)
  process.exit(1)
})
