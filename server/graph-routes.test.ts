import express from "express"
import { afterEach, describe, expect, it, vi } from "vitest"
import { registerGraphRoutes } from "./graph-routes"
import { emitEvent } from "./mcp-event-hub"
import { useGraphStore } from "../src/store/graph-store"

vi.mock("./mcp-event-hub", () => ({ emitEvent: vi.fn(), sseHandler: () => vi.fn() }))

const app = express()
app.use(express.json())
registerGraphRoutes(app)
const state = useGraphStore.getState
const components = [{ type: "button" }, { type: "button" }, { type: "input" }]
const wire = { source: "button", sourcePort: "pressed", target: "button", targetPort: "disabled" }
const ab = { ...wire, sourceRef: 0, targetRef: 1 }
const ba = { ...wire, sourceRef: 1, targetRef: 0 }

afterEach(() => {
  useGraphStore.setState(useGraphStore.getInitialState(), true)
  vi.clearAllMocks()
})

describe("graph bridge", () => {
  async function request(path: string, body?: unknown) {
    const server = app.listen(0, "127.0.0.1")
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve))
      const address = server.address()
      if (!address || typeof address === "string") throw Error("No test port")
      const response = await fetch(`http://127.0.0.1:${address.port}/api/${path}`, {
        method: body ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      return response.status
    } finally {
      server.close()
    }
  }

  it.each([[ab, ba], [ab, ab], [wire], [{ ...ab, sourceRef: 2 }]])("rejects invalid batches atomically %j", async (...connections) => {
    expect(await request("batch-nodes", { components, connections })).toBe(400)
    expect(state().nodes).toHaveLength(0)
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it("checks existing wires and identity and emits ordered changes", async () => {
    expect(await request("batch-nodes", { components, connections: [ab] })).toBe(200)
    const [a,b,i] = state().nodes
    expect(vi.mocked(emitEvent).mock.calls.map(([event]) => event)).toEqual([
      "node.added", "node.added", "node.added", "connection.added",
    ])
    for (const [source,target] of [[a,b],[b,a],[a,a],[i,b]]) {
      expect(await request("connections", { ...wire, sourceNodeId: source.id, targetNodeId: target.id })).toBe(400)
    }
    const [conn] = state().listConnections()
    state().undo()
    expect(state().listConnections()).toEqual([])
    state().redo()
    expect(state().listConnections()).toEqual([conn])
    expect(await request("connections/" + conn.id)).toBe(200)
    expect(emitEvent).toHaveBeenLastCalledWith("connection.removed", { id: conn.id })
    expect(state().connections).toEqual([])
    state().undo()
    expect(state().connections).toEqual([conn])
  })

  it("clears clone selection and reconciles missing remote wires without deleting local edges", async () => {
    await request("batch-nodes", { components, connections: [ab] })
    const [a,b] = state().nodes
    const edge = { source: a.id, target: b.id, id: "mcp-" + state().connections[0].id }
    state().mergeRemoteEdges([edge, { ...edge, source: b.id, target: a.id, id: "local" }])
    state().duplicateNode(a.id)
    state().syncRemoteConnections([])
    state().undo()
    expect(state().selectedNodeIds).toEqual([])
    expect(state().connections).toEqual([])
    expect(state().edges.map(e => e.id)).toEqual(["local"])
  })
})
