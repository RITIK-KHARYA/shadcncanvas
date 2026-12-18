import { validateConnection, type Connection } from "../src/lib/connection-engine.ts"
import { wouldCreateCycle } from "../src/lib/graph/cycle.ts"

export type ConnectionInput = {
  source: string
  sourcePort: string
  target: string
  targetPort: string
  transform?: string
  sourceRef?: number
  targetRef?: number
  sourceNodeId?: string
  targetNodeId?: string
}

type Endpoint = { id: string; data: { componentType: string } }

export function planConnections(
  existing: Endpoint[],
  added: Endpoint[],
  stored: Connection[],
  requests: ConnectionInput[],
) {
  const nodes = [...existing, ...added]
  const resolve = (type: string, id?: string, ref?: number) => {
    if (id !== undefined && ref !== undefined) return
    const node = id !== undefined ? nodes.find((n) => n.id === id)
      : ref !== undefined ? (Number.isInteger(ref) ? added[ref] : undefined)
      : [...nodes].reverse().find((n) => n.data.componentType === type)
    return node?.data.componentType === type ? node.id : undefined
  }
  const edges = stored.flatMap((c) => c.sourceNodeId && c.targetNodeId
    ? [{ source: c.sourceNodeId, target: c.targetNodeId, sourcePort: c.sourcePort, targetPort: c.targetPort }]
    : [])
  const planned: Omit<Connection, "id" | "createdAt">[] = []
  const errors: string[] = []
  for (const [index, request] of requests.entries()) {
    if (!request?.source || !request.target || !request.sourcePort || !request.targetPort) {
      errors.push(`connections[${index}]: source, target and ports required`)
      continue
    }
    const { source, target, sourcePort, targetPort, transform } = request
    const prefix = `connections[${index}]`
    const valid = validateConnection(source, sourcePort, target, targetPort)
    if (!valid.ok) {
      errors.push(`${prefix}: ${valid.errors.join("; ")}`)
      continue
    }
    const sourceNodeId = resolve(source, request.sourceNodeId, request.sourceRef)
    const targetNodeId = resolve(target, request.targetNodeId, request.targetRef)
    if (!sourceNodeId || !targetNodeId) {
      errors.push(`${prefix}: invalid or mismatched ${!sourceNodeId ? "source" : "target"} node`)
      continue
    }
    const edge = { source: sourceNodeId, target: targetNodeId, sourcePort, targetPort }
    if (edges.some((e) => e.source === sourceNodeId && e.target === targetNodeId &&
      e.sourcePort === sourcePort && e.targetPort === targetPort)) {
      errors.push(`${prefix}: duplicate connection`)
      continue
    }
    if (wouldCreateCycle(edge, edges)) {
      errors.push(`${prefix}: connection would create a cycle`)
      continue
    }
    edges.push(edge)
    planned.push({ sourceId: source, targetId: target, sourceNodeId, targetNodeId, sourcePort, targetPort, transform })
  }
  return { errors, planned: errors.length ? [] : planned }
}
