import {
  addEdge as addFlowEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react"
import { create } from "zustand"

import { evalTransform } from "@/lib/graph/transforms"
import { nodeRegistry } from "@/lib/registry/node-registry"
import { parseEffectHandle } from "@/lib/registry/effects-registry"
import type {
  CanvasEdge,
  CanvasNode,
  EffectConfig,
  NodeLayout,
  NodeState,
  NodeStyleOverride,
} from "@/types/graph"

type Snapshot = {
  connections: ComponentConnection[]
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

const MAX_HISTORY = 40

const activeApiControllers = new Map<string, AbortController>()

import { addConnection, removeConnection, type Connection as ComponentConnection } from "../lib/connection-engine.ts"

type GraphStore = {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  connections: ComponentConnection[]
  selectedNodeId: string | null
  selectedNodeIds: string[]
  selectedEdgeId: string | null
  history: Snapshot[]
  future: Snapshot[]
  canUndo: boolean
  canRedo: boolean
  hydrate: (nodes: CanvasNode[], edges: CanvasEdge[]) => void
  pushHistory: () => void
  undo: () => void
  redo: () => void
  addNode: (node: CanvasNode) => void
  addEdge: (connection: Connection) => void
  addConnection: (connection: Omit<ComponentConnection, "id" | "createdAt">) => ComponentConnection
  removeConnection: (connId: string) => boolean
  listConnections: () => ComponentConnection[]
  mergeRemoteNodes: (nodes: CanvasNode[]) => void
  syncRemoteConnections: (connections: ComponentConnection[]) => void
  mergeRemoteEdges: (edges: CanvasEdge[]) => void
  clearCanvas: () => void
  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void
  setSelectedNodeId: (id: string | null) => void
  setSelectedNodeIds: (ids: string[]) => void
  setSelectedEdgeId: (id: string | null) => void
  updateNodeProps: (nodeId: string, props: Record<string, unknown>) => void
  updateNodeLayout: (nodeId: string, layout: Partial<NodeLayout>) => void
  updateNodePosition: (
    nodeId: string,
    position: { x?: number; y?: number },
  ) => void
  renameNode: (nodeId: string, name: string) => void
  duplicateNode: (nodeId: string) => void
  deleteNode: (nodeId: string) => void
  updateNodeState: (nodeId: string, newState: NodeState) => void
  updateNodeStyle: (nodeId: string, patch: Partial<NodeStyleOverride>) => void
  resetNodeStyle: (nodeId: string, key?: keyof NodeStyleOverride) => void
  updateNodeEffects: (nodeId: string, effects: EffectConfig[]) => void
  updateEdgeTransform: (edgeId: string, transform: string) => void
  propagate: (
    nodeId: string,
    outputKey: string,
    value: boolean | string | number,
    visited?: Set<string>,
  ) => void
  triggerApiCall: (nodeId: string) => Promise<void>
}

function cloneSnapshot({ nodes, edges, connections }: Snapshot): Snapshot {
  return structuredClone({ nodes, edges, connections })
}

function edgeKey(
  edge: Pick<CanvasEdge, "source" | "target" | "sourceHandle" | "targetHandle">,
) {
  return `${edge.source}::${edge.sourceHandle ?? ""}::${edge.target}::${edge.targetHandle ?? ""}`
}

function syncHistoryFlags(state: { history: Snapshot[]; future: Snapshot[] }) {
  return {
    canUndo: state.history.length > 0,
    canRedo: state.future.length > 0,
  }
}

export const useGraphStore = create<GraphStore>((set, get) => ({
  nodes: [],
  edges: [],
  connections: [],
  selectedNodeId: null,
  selectedNodeIds: [],
  selectedEdgeId: null,
  history: [],
  future: [],
  canUndo: false,
  canRedo: false,

  hydrate: (nodes, edges) => {
    set({
      nodes,
      edges,
      connections: [],
      selectedNodeId: null,
      selectedEdgeId: null,
      selectedNodeIds: [],
      history: [],
      future: [],
      ...syncHistoryFlags({ history: [], future: [] }),
    })
  },

  pushHistory: () => {
    const { history } = get()
    const snapshot = cloneSnapshot(get())
    const nextHistory = [...history, snapshot].slice(-MAX_HISTORY)
    set({
      history: nextHistory,
      future: [],
      ...syncHistoryFlags({ history: nextHistory, future: [] }),
    })
  },

  undo: () => {
    const { history, future } = get()
    if (history.length === 0) return

    const previous = history[history.length - 1]
    const nextHistory = history.slice(0, -1)
    const nextFuture = [cloneSnapshot(get()), ...future].slice(
      0,
      MAX_HISTORY,
    )

    set({
      ...previous,
      history: nextHistory,
      future: nextFuture,
      selectedNodeId: null,
      selectedEdgeId: null,
      selectedNodeIds: [],
      ...syncHistoryFlags({ history: nextHistory, future: nextFuture }),
    })
  },

  redo: () => {
    const { history, future } = get()
    if (future.length === 0) return

    const next = future[0]
    const nextFuture = future.slice(1)
    const nextHistory = [...history, cloneSnapshot(get())].slice(
      -MAX_HISTORY,
    )

    set({
      ...next,
      history: nextHistory,
      future: nextFuture,
      selectedNodeId: null,
      selectedEdgeId: null,
      selectedNodeIds: [],
      ...syncHistoryFlags({ history: nextHistory, future: nextFuture }),
    })
  },

  addNode: (node) => {
    get().pushHistory()
    set({ nodes: [...get().nodes, node] })
  },

  addEdge: (connection) => {
    if (!connection.source || !connection.target) return

    get().pushHistory()

    const newEdge: CanvasEdge = {
      id: crypto.randomUUID(),
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle,
      targetHandle: connection.targetHandle,
      data: { transform: "passthrough" },
    }

    set({
      edges: addFlowEdge(newEdge, get().edges),
    })

    const sourceNode = get().nodes.find((n) => n.id === connection.source)
    if (!sourceNode || !connection.sourceHandle) return

    const sourceConfig = nodeRegistry[sourceNode.data.componentType]
    const outputDef = sourceConfig?.outputs.find(
      (output) => output.key === connection.sourceHandle,
    )

    const rawValue = sourceNode.data.state[connection.sourceHandle]
    const value =
      rawValue !== undefined
        ? rawValue
        : outputDef?.type === "boolean"
          ? false
          : undefined

    if (
      value !== undefined &&
      (typeof value === "boolean" ||
        typeof value === "string" ||
        typeof value === "number")
    ) {
      get().propagate(connection.source, connection.sourceHandle, value)
    }
  },

  addConnection: (connection) => {
    const duplicate = get().connections.find((c) =>
      (c.sourceNodeId ?? c.sourceId) === (connection.sourceNodeId ?? connection.sourceId) &&
      (c.targetNodeId ?? c.targetId) === (connection.targetNodeId ?? connection.targetId) &&
      c.sourcePort === connection.sourcePort && c.targetPort === connection.targetPort)
    if (duplicate) return duplicate
    get().pushHistory()
    const conn = addConnection(connection)
    set({ connections: [...get().connections, conn] })
    return conn
  },

  removeConnection: (connId) => {
    if (!get().connections.some((connection) => connection.id === connId)) {
      return false
    }
    // Keep browser persistence in sync; in the Node dev server this is a no-op.
    get().pushHistory()
    removeConnection(connId)
    set({
      connections: get().connections.filter((c) => c.id !== connId),
    })
    return true
  },

  listConnections: () => {
    return [...get().connections]
  },

  mergeRemoteNodes: (incoming) => {
    const existing = new Set(get().nodes.map((node) => node.id))
    const fresh = incoming.filter((node) => !existing.has(node.id))
    if (fresh.length > 0) set({ nodes: [...get().nodes, ...fresh] })
  },

  syncRemoteConnections: (connections) => {
    const active = new Set(connections.map((c) => `mcp-${c.id}`))
    const keep = (edge: CanvasEdge) => !edge.id.startsWith("mcp-") || active.has(edge.id)
    const reconcile = (snapshot: Snapshot) => ({
      ...snapshot, connections, edges: snapshot.edges.filter(keep),
    })
    const state = get()
    set({
      connections,
      edges: state.edges.filter(keep),
      selectedEdgeId: state.selectedEdgeId?.startsWith("mcp-") && !active.has(state.selectedEdgeId)
        ? null : state.selectedEdgeId,
      history: state.history.map(reconcile),
      future: state.future.map(reconcile),
    })
  },

  mergeRemoteEdges: (incoming) => {
    const seen = new Set(get().edges.map(edgeKey))
    const fresh = incoming.filter((edge) => !seen.has(edgeKey(edge)))
    if (fresh.length > 0) set({ edges: [...get().edges, ...fresh] })
  },

  clearCanvas: () => {
    const { nodes, edges } = get()
    if (nodes.length === 0 && edges.length === 0) return

    get().pushHistory()
    set({
      nodes: [],
      edges: [],
      connections: [],
      selectedNodeId: null,
      selectedEdgeId: null,
      selectedNodeIds: [],
    })
  },

  onNodesChange: (changes) => {
    const shouldRecord = changes.some(
      (change) => change.type === "remove" || change.type === "add",
    )
    if (shouldRecord) get().pushHistory()
    set({ nodes: applyNodeChanges(changes, get().nodes) })
  },

  onEdgesChange: (changes) => {
    const shouldRecord = changes.some((change) => change.type === "remove")
    if (shouldRecord) get().pushHistory()
    set({ edges: applyEdgeChanges(changes, get().edges) })
  },

  setSelectedNodeId: (id) => set({ selectedNodeId: id }),

  setSelectedNodeIds: (ids) => set({ selectedNodeIds: ids }),

  setSelectedEdgeId: (id) => set({ selectedEdgeId: id }),

  updateNodeProps: (nodeId, props) => {
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                props: { ...node.data.props, ...props },
              },
            }
          : node,
      ),
    })
  },

  updateNodeLayout: (nodeId, layout) => {
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                layout: { ...node.data.layout, ...layout },
              },
            }
          : node,
      ),
    })
  },

  updateNodePosition: (nodeId, position) => {
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              position: {
                x: position.x ?? node.position.x,
                y: position.y ?? node.position.y,
              },
            }
          : node,
      ),
    })
  },

  renameNode: (nodeId, name) => {
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId ? { ...node, data: { ...node.data, name } } : node,
      ),
    })
  },

  duplicateNode: (nodeId) => {
    const source = get().nodes.find((node) => node.id === nodeId)
    if (!source) return

    get().pushHistory()

    const clone: CanvasNode = structuredClone({
      ...source,
      id: crypto.randomUUID(),
      position: { x: source.position.x + 24, y: source.position.y + 24 },
      selected: false,
    })

    set({
      nodes: [...get().nodes, clone],
      selectedNodeId: clone.id,
      selectedNodeIds: [clone.id],
    })
  },

  deleteNode: (nodeId) => {
    get().pushHistory()
    set({
      nodes: get().nodes.filter((node) => node.id !== nodeId),
      edges: get().edges.filter(
        (edge) => edge.source !== nodeId && edge.target !== nodeId,
      ),
      selectedNodeId: null,
      selectedNodeIds: [],
    })
  },

  updateNodeState: (nodeId, newState) =>
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                props: { ...node.data.props, ...newState },
                state: { ...node.data.state, ...newState },
              },
            }
          : node,
      ),
    }),

  updateNodeStyle: (nodeId, patch) =>
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                style: { ...node.data.style, ...patch },
              },
            }
          : node,
      ),
    }),

  resetNodeStyle: (nodeId, key) =>
    set({
      nodes: get().nodes.map((node) => {
        if (node.id !== nodeId) return node
        if (!key) return { ...node, data: { ...node.data, style: {} } }
        const next = { ...node.data.style }
        delete next[key]
        return { ...node, data: { ...node.data, style: next } }
      }),
    }),

  updateNodeEffects: (nodeId, effects) => {
    const validEffectIds = new Set((effects ?? []).map((e) => e.id))
    set({
      nodes: get().nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                effects: effects.length > 0 ? effects : undefined,
              },
            }
          : node,
      ),
      // Drop wires that targeted ports of an effect that no longer exists.
      edges: get().edges.filter((edge) => {
        if (edge.target !== nodeId) return true
        const parsed = parseEffectHandle(edge.targetHandle)
        return !parsed || validEffectIds.has(parsed.effectId)
      }),
    })
  },

  updateEdgeTransform: (edgeId, transform) => {
    get().pushHistory()
    set({
      edges: get().edges.map((edge) =>
        edge.id === edgeId
          ? { ...edge, data: { ...edge.data, transform } }
          : edge,
      ),
    })

    const edge = get().edges.find((e) => e.id === edgeId)
    if (!edge?.source || !edge.sourceHandle) return

    const sourceNode = get().nodes.find((n) => n.id === edge.source)
    if (!sourceNode) return

    const value = sourceNode.data.state[edge.sourceHandle]
    if (
      value !== undefined &&
      (typeof value === "boolean" ||
        typeof value === "string" ||
        typeof value === "number")
    ) {
      get().propagate(edge.source, edge.sourceHandle, value)
    }
  },

  triggerApiCall: async (nodeId) => {
    const node = get().nodes.find((n) => n.id === nodeId)
    if (!node || node.data.componentType !== "apiCall") return

    const { url, method, headers, bodyMode, staticBody, timeoutMs } = node.data
      .props as {
      url?: string
      method?: string
      headers?: { key: string; value: string }[]
      bodyMode?: string
      staticBody?: string
      timeoutMs?: number
    }

    if (!url || typeof url !== "string" || url.trim() === "") {
      const errMsg = "Invalid URL: empty endpoint"
      get().updateNodeState(nodeId, { status: "error", isLoading: false, isSuccess: false, isError: true, error: errMsg })
      get().propagate(nodeId, "status", "error")
      get().propagate(nodeId, "isLoading", false)
      get().propagate(nodeId, "isSuccess", false)
      get().propagate(nodeId, "isError", true)
      get().propagate(nodeId, "error", errMsg)
      return
    }
    try {
      const parsed = new URL(url)
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error()
    } catch {
      const errMsg = `Invalid URL: ${url}`
      get().updateNodeState(nodeId, { status: "error", isLoading: false, isSuccess: false, isError: true, error: errMsg })
      get().propagate(nodeId, "status", "error")
      get().propagate(nodeId, "isLoading", false)
      get().propagate(nodeId, "isSuccess", false)
      get().propagate(nodeId, "isError", true)
      get().propagate(nodeId, "error", errMsg)
      return
    }

    activeApiControllers.get(nodeId)?.abort()
    const controller = new AbortController()
    activeApiControllers.set(nodeId, controller)

    const timeout = setTimeout(() => controller.abort(), timeoutMs ?? 10000)

    get().updateNodeState(nodeId, { status: "loading", isLoading: true, isSuccess: false, isError: false, error: "", data: "" })
    get().propagate(nodeId, "status", "loading")
    get().propagate(nodeId, "isLoading", true)
    get().propagate(nodeId, "isSuccess", false)
    get().propagate(nodeId, "isError", false)

    try {
      const headerObj = Object.fromEntries(
        (headers ?? []).filter((h) => h.key).map((h) => [h.key, h.value]),
      )

      const rawBody =
        bodyMode === "bound"
          ? (get().nodes.find((n) => n.id === nodeId)?.data.state.payload as
              string | undefined)
          : staticBody

      let body: string | undefined
      if (method !== "GET") {
        if (rawBody == null || rawBody === "") {
          body = undefined
        } else if (typeof rawBody === "string") {
          body = rawBody
        } else {
          body = JSON.stringify(rawBody)
        }
      }

      const res = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json", ...headerObj } : { ...headerObj },
        body,
        signal: controller.signal,
      })

      const json = await res.json().catch(() => ({}))

      if (!res.ok) {
        const errMsg = json && typeof json === "object" && "message" in json
          ? `HTTP ${res.status}: ${String((json as Record<string, unknown>).message)}`
          : `HTTP ${res.status}: ${res.statusText}`
        get().updateNodeState(nodeId, { status: "error", isLoading: false, isSuccess: false, isError: true, error: errMsg })
        get().propagate(nodeId, "status", "error")
        get().propagate(nodeId, "isLoading", false)
        get().propagate(nodeId, "isSuccess", false)
        get().propagate(nodeId, "isError", true)
        get().propagate(nodeId, "error", errMsg)
        return
      }

      const dataStr = JSON.stringify(json)
      get().updateNodeState(nodeId, { status: "success", isLoading: false, isSuccess: true, isError: false, data: dataStr })
      get().propagate(nodeId, "status", "success")
      get().propagate(nodeId, "isLoading", false)
      get().propagate(nodeId, "isSuccess", true)
      get().propagate(nodeId, "isError", false)
      get().propagate(nodeId, "data", dataStr)
    } catch (err) {
      if (controller.signal.aborted && activeApiControllers.get(nodeId) !== controller) return
      const errMsg =
        err instanceof Error && err.name === "AbortError"
          ? "Request timed out"
          : String(err)
      get().updateNodeState(nodeId, { status: "error", isLoading: false, isSuccess: false, isError: true, error: errMsg })
      get().propagate(nodeId, "status", "error")
      get().propagate(nodeId, "isLoading", false)
      get().propagate(nodeId, "isSuccess", false)
      get().propagate(nodeId, "isError", true)
      get().propagate(nodeId, "error", errMsg)
    } finally {
      clearTimeout(timeout)
      if (activeApiControllers.get(nodeId) === controller) activeApiControllers.delete(nodeId)
    }
  },

  propagate: (nodeId, outputKey, value, visited = new Set()) => {
    const hopKey = `${nodeId}:${outputKey}:${String(value)}`
    if (visited.has(hopKey)) return
    visited.add(hopKey)

    const { edges } = get()
    const relevantEdges = edges.filter(
      (edge) => edge.source === nodeId && edge.sourceHandle === outputKey,
    )

    for (const edge of relevantEdges) {
      if (!edge.target || !edge.targetHandle) continue

      const transformed = edge.data?.transform
        ? evalTransform(String(edge.data.transform), value)
        : value

      const effectTarget = parseEffectHandle(edge.targetHandle)

      if (effectTarget) {
        // Write into the wrapped effect's own props, not the host node props.
        const { effectId, portKey } = effectTarget
        set({
          nodes: get().nodes.map((node) =>
            node.id === edge.target
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    effects: (node.data.effects ?? []).map((effect) =>
                      effect.id === effectId
                        ? {
                            ...effect,
                            props: {
                              ...effect.props,
                              [portKey]: transformed,
                            },
                          }
                        : effect,
                    ),
                  },
                }
              : node,
          ),
        })
        continue
      }

      set({
        nodes: get().nodes.map((node) =>
          node.id === edge.target
            ? {
                ...node,
                data: {
                  ...node.data,
                  props: {
                    ...node.data.props,
                    [edge.targetHandle!]: transformed,
                  },
                  state: {
                    ...node.data.state,
                    [edge.targetHandle!]: transformed,
                  },
                },
              }
            : node,
        ),
      })

      const targetNode = get().nodes.find((n) => n.id === edge.target)
      const targetConfig = targetNode
        ? nodeRegistry[targetNode.data.componentType]
        : null

      if (
        targetNode?.data.componentType === "apiCall" &&
        edge.targetHandle === "trigger" &&
        transformed === true
      ) {
        void get().triggerApiCall(edge.target)
      }

      for (const output of targetConfig?.outputs ?? []) {
        const outValue = get().nodes.find((n) => n.id === edge.target)?.data
          .state[output.key]
        if (
          outValue !== undefined &&
          (typeof outValue === "boolean" ||
            typeof outValue === "string" ||
            typeof outValue === "number")
        ) {
          get().propagate(edge.target, output.key, outValue, visited)
        }
      }
    }
  },
}))

export function recordNodeDragHistory() {
  useGraphStore.getState().pushHistory()
}
