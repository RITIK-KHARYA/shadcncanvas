import type express from "express"
import { nodeRegistry } from "../src/lib/registry/node-registry.ts"
import { planConnections, type ConnectionInput } from "./connection-plan.ts"
import { useGraphStore } from "../src/store/graph-store.ts"
import { emitEvent, sseHandler } from "./mcp-event-hub.ts"
import type { CanvasNode } from "../src/types/graph.ts"

export function registerGraphRoutes(app: ReturnType<typeof express>) {
  // GET /api/events — server-sent events stream of canvas mutations
  app.get(
    "/api/events",
    sseHandler(() => {
      const { nodes, edges, connections } = useGraphStore.getState()
      return { nodes, edges, connections }
    }),
  )

  // POST /api/nodes — create a component on the canvas
  app.post("/api/nodes", async (req: any, res: any) => {
    try {
      const body = req.body as { componentType?: string; props?: Record<string, unknown> }
      const { componentType, props = {} } = body
      if (!componentType) {
        return res.status(400).json({ ok: false, error: "componentType required" })
      }
      const config = nodeRegistry[componentType]
      if (!config) {
        return res.status(404).json({ ok: false, error: `Unknown component: ${componentType}` })
      }
      const state = useGraphStore.getState()
      const index = state.nodes.length
      const nodeId = crypto.randomUUID()
      const canvasNode: CanvasNode = {
        id: nodeId,
        type: "baseNode",
        position: {
          x: 80 + (index % 4) * 320,
          y: 80 + Math.floor(index / 4) * 240,
        },
        data: {
          componentType,
          props: { ...config.defaultProps, ...props },
          state: {},
          layout: { sizeMode: "default" },
        },
      }
      state.addNode(canvasNode)
      emitEvent("node.added", canvasNode)
      res.json({
        ok: true,
        nodeId,
        componentType,
        label: config.label,
        props: canvasNode.data.props,
      })
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err) })
    }
  })

  // GET /api/nodes — list current canvas nodes
  app.get("/api/nodes", async (_req: any, res: any) => {
    try {
      const nodes = useGraphStore.getState().nodes
      res.json({ ok: true, nodes })
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err) })
    }
  })

  // ============================================================================
  // Connection API routes
  // ============================================================================
  // POST /api/batch-nodes — create components and connections in one call
  app.post("/api/batch-nodes", async (req: any, res: any) => {
    try {
      const body = req.body as {
        components?: Array<{ type: string; props?: Record<string, unknown> }>
        connections?: ConnectionInput[]
      }
      const { components = [], connections = [] } = body

      if (components.length === 0 && connections.length === 0) {
        return res.status(400).json({ ok: false, error: "At least one component or connection required" })
      }

      // Validate everything before mutating the store (all-or-nothing).
      const errors: string[] = []
      for (const item of components) {
        if (!nodeRegistry[item.type]) errors.push(`Unknown component: ${item.type}`)
      }

      const existingNodes = useGraphStore.getState().nodes
      if (errors.length > 0) {
        return res.status(400).json({ ok: false, errors })
      }

      const startIndex = existingNodes.length
      const pending: CanvasNode[] = []
      const createdNodes: Array<{ nodeId: string; type: string }> = []

      components.forEach((item, offset) => {
        const config = nodeRegistry[item.type]
        const nodeId = crypto.randomUUID()
        const index = startIndex + offset
        const canvasNode: CanvasNode = {
          id: nodeId,
          type: "baseNode",
          position: {
            x: 80 + (index % 4) * 320,
            y: 80 + Math.floor(index / 4) * 240,
          },
          data: {
            componentType: item.type,
            props: { ...config.defaultProps, ...item.props },
            state: {},
            layout: { sizeMode: "default" },
          },
        }
        pending.push(canvasNode)
        createdNodes.push({ nodeId, type: item.type })
      })

      const plan = planConnections(existingNodes, pending, useGraphStore.getState().connections, connections)
      if (plan.errors.length) return res.status(400).json({ ok: false, error: plan.errors[0], errors: plan.errors })

      for (const node of pending) {
        useGraphStore.getState().addNode(node)
        emitEvent("node.added", node)
      }
      const createdConnections = plan.planned.map((input) => {
        const connection = useGraphStore.getState().addConnection(input)
        emitEvent("connection.added", connection)
        return connection
      })

      res.json({ ok: true, nodes: createdNodes, connections: createdConnections })
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err) })
    }
  })

  // POST /api/connections — create a connection
  app.post("/api/connections", async (req: any, res: any) => {
    try {
      const state = useGraphStore.getState()
      const plan = planConnections(state.nodes, [], state.connections, [req.body])
      if (plan.errors.length) return res.status(400).json({ ok: false, error: plan.errors[0], errors: plan.errors })
      const connection = state.addConnection(plan.planned[0])
      emitEvent("connection.added", connection)
      res.json({ ok: true, connection })
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err) })
    }
  })

  app.get("/api/connections", async (_req: any, res: any) => {
    try {
      const connections = useGraphStore.getState().connections
      res.json({ ok: true, connections })
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err) })
    }
  })

  // DELETE /api/connections/:id — delete a connection
  app.delete("/api/connections/:id", async (req: any, res: any) => {
    try {
      const { id } = req.params
      const state = useGraphStore.getState()
      const removed = state.removeConnection(id)
      if (!removed) {
        return res.status(404).json({ ok: false, error: "Connection not found" })
      }
      emitEvent("connection.removed", { id })
      res.json({ ok: true, message: "Connection deleted" })
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err) })
    }
  })
}
