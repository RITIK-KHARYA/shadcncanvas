// src/lib/connection-engine.ts
// Intelligent component-connection engine for shadcncanvas.
// Analyzes component port schemas, matches compatible data-flow edges,
// and suggests/validates connections. Shared between the MCP server and
// the graph-editor UI.

import { nodeRegistry, getNodesByCategory } from "./registry/node-registry"
import { nodeSchemas } from "./registry/node-schemas"

// ------------------------------------------------------------------ types

export type PortType = "boolean" | "string" | "number"

export type PortDef = {
  key: string
  label: string
  type: PortType
}

export type ComponentDef = {
  id: string
  label: string
  category: string
  inputs: PortDef[]
  outputs: PortDef[]
  defaultProps: Record<string, unknown>
  schemaKey: string
}

export type Connection = {
  id: string
  sourceId: string
  sourcePort: string
  targetId: string
  targetPort: string
  sourceNodeId?: string
  targetNodeId?: string
  transform?: string
  createdAt: number
}

export type ConnectionSuggestion = {
  id: string
  sourceId: string
  sourceLabel: string
  sourcePort: string
  sourcePortType: PortType
  targetId: string
  targetLabel: string
  targetPort: string
  targetPortType: PortType
  match: boolean
  score: number
  reason?: string
}

export type GraphSummary = {
  components: number
  connections: number
  suggestions: ConnectionSuggestion[]
  categoryCounts: Record<string, number>
}

// ------------------------------------------------------------------ storage

const STORAGE_KEY = "shadcncanvas:connections"

export function listConnections(): Connection[] {
  if (typeof window === "undefined") return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Connection[]) : []
  } catch {
    return []
  }
}

export function loadConnections(): Connection[] {
  if (typeof window === "undefined") return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Connection[]) : []
  } catch {
    return []
  }
}

export function addConnection(
  connection: Omit<Connection, "id" | "createdAt">,
): Connection {
  const id = `conn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const conn: Connection = { ...connection, id, createdAt: Date.now() }
  const connections = loadConnections()
  connections.push(conn)
  saveConnections(connections)
  return conn
}

export function removeConnection(connId: string): boolean {
  const connections = loadConnections()
  const filtered = connections.filter((c) => c.id !== connId)
  if (filtered.length === connections.length) return false
  saveConnections(filtered)
  return true
}

export function clearConnections(): void {
  if (typeof window === "undefined") return
  localStorage.setItem(STORAGE_KEY, "[]")
}

export function saveConnections(connections: Connection[]): void {
  if (typeof window === "undefined") return
  localStorage.setItem(STORAGE_KEY, JSON.stringify(connections))
}

// ------------------------------------------------------------------ schema helpers

export function getComponentSchema(componentId: string) {
  return nodeSchemas[componentId]
}

export function hasValidSchema(componentId: string): boolean {
  return nodeSchemas[componentId] !== undefined
}

// ------------------------------------------------------------------ port analysis

function toPortDef(port: { key: string; label: string; type: string }): PortDef {
  return { key: port.key, label: port.label, type: port.type as PortType }
}

export function getComponentDef(componentId: string): ComponentDef | null {
  const config = nodeRegistry[componentId]
  if (!config) return null
  return {
    id: componentId,
    label: config.label,
    category: config.category,
    inputs: config.inputs.map(toPortDef),
    outputs: config.outputs.map(toPortDef),
    defaultProps: config.defaultProps,
    schemaKey: componentId,
  }
}

export function listComponents(): ComponentDef[] {
  return Object.entries(nodeRegistry).map(([id, config]) => ({
    id,
    label: config.label,
    category: config.category,
    inputs: config.inputs.map(toPortDef),
    outputs: config.outputs.map(toPortDef),
    defaultProps: config.defaultProps,
    schemaKey: id,
  }))
}

export function listCategories() {
  return getNodesByCategory()
}

// ------------------------------------------------------------------ matching

/**
 * Check whether a connection is type-compatible.
 * Strings can be connected to any string-type target port; booleans only to booleans; numbers only to numbers.
 */
export function isTypeCompatible(a: PortDef, b: PortDef): boolean {
  return a.type === b.type
}

/**
 * Determine how well a source port can drive a target port.
 * Returns a score 0-100 plus a human-readable reason.
 */
export function connectionScore(a: PortDef, b: PortDef): { score: number; reason: string } {
  if (!isTypeCompatible(a, b)) {
    return { score: 0, reason: `Type mismatch: source is ${a.type}, target expects ${b.type}` }
  }

  // boolean -> boolean is an explicit trigger/state gate
  if (a.type === "boolean" && b.type === "boolean") {
    return { score: 95, reason: "boolean → boolean (trigger/state) — direct gate" }
  }

  // number → number (numeric data flow)
  if (a.type === "number" && b.type === "number") {
    return { score: 90, reason: "number → number (numeric data flow)" }
  }

  // string → string (data flow)
  if (a.type === "string" && b.type === "string") {
    return { score: 88, reason: "string → string (data flow)" }
  }

  // Fallback (should not be reached given the guards above)
  return { score: 0, reason: "Incompatible types" }
}

// ------------------------------------------------------------------ suggestion engine

/**
 * Suggest candidate connections for a given source component.
 * Returns all valid target ports plus a ranked list of suggestions.
 */
export function suggestConnections(
  sourceId: string,
  targets: ComponentDef[],
): ConnectionSuggestion[] {
  const source = getComponentDef(sourceId)
  if (!source) return []

  const suggestions: ConnectionSuggestion[] = []

  for (const target of targets) {
    if (target.id === sourceId) continue

    for (const outPort of source.outputs) {
      for (const inPort of target.inputs) {
        const { score, reason } = connectionScore(outPort, inPort)
        if (score === 0) continue

        const namedMatch = outPort.key === inPort.key
        suggestions.push({
          id: `${sourceId}->${target.id}:${outPort.key}->${inPort.key}`,
          sourceId: sourceId,
          sourceLabel: source.label,
          sourcePort: outPort.key,
          sourcePortType: outPort.type,
          targetId: target.id,
          targetLabel: target.label,
          targetPort: inPort.key,
          targetPortType: inPort.type,
          match: true,
          score: Math.min(100, score + (namedMatch ? 5 : 0)),
          reason: namedMatch ? `${reason} — matching port names` : reason,
        })
      }
    }
  }

  // sort by score descending
  suggestions.sort((a, b) => b.score - a.score)
  return suggestions
}

/**
 * Find all safe (type-compatible) connections for a given component
 * against the full registry, excluding the component itself.
 */
export function findSafeConnections(componentId: string): ConnectionSuggestion[] {
  const source = getComponentDef(componentId)
  if (!source) return []

  const all = listComponents()
  return suggestConnections(componentId, all)
}

/**
 * Suggest an entire form wiring from a list of field components.
 * Form values are configured through `form.props.fields`; the form has no
 * per-field input ports, so port-level field→form edges are not suggested.
 */
export type FormWiringPlan = {
  components: Array<{ type: string; props: Record<string, unknown> }>
  connections: never[]
}

export function suggestFormWiring(fieldNames: string[]): FormWiringPlan {
  const fieldMap: Record<string, { component: string; inputType?: string }> = {
    email: { component: "input", inputType: "email" },
    password: { component: "input", inputType: "password" },
    number: { component: "input", inputType: "number" },
    phone: { component: "input", inputType: "tel" },
    url: { component: "input", inputType: "url" },
    checkbox: { component: "checkbox" },
    switch: { component: "switch" },
    select: { component: "select" },
    textarea: { component: "textarea" },
    date: { component: "calendar" },
  }

  const specs = fieldNames.map((name) => ({
    name,
    ...(fieldMap[name.toLowerCase()] ?? { component: "input" }),
  }))

  return {
    components: [
      {
        type: "form",
        props: {
          title: "Form",
          fields: specs.map((spec) => ({
            name: spec.name,
            type: spec.inputType ?? spec.component,
            required: false,
          })),
        },
      },
      ...specs.map((spec) => ({
        type: spec.component,
        props: spec.inputType
          ? { inputType: spec.inputType, placeholder: spec.name }
          : { placeholder: spec.name },
      })),
    ],
    connections: [],
  }
}

// ------------------------------------------------------------------ validation

/**
 * Validate a proposed connection against the registry.
 * Returns { ok: true } with a compatibility report, or { ok: false, errors } with details.
 * Port/type only — the API layer rejects duplicate or cyclic edges against the live graph.
 */
export function validateConnection(
  sourceId: string,
  sourcePort: string,
  targetId: string,
  targetPort: string,
): {
  ok: boolean
  errors: string[]
  suggestions: ConnectionSuggestion[]
  score: number
} {
  const source = getComponentDef(sourceId)
  const target = getComponentDef(targetId)
  const errors: string[] = []

  if (!source) {
    return { ok: false, errors: [`Unknown source component: ${sourceId}`], suggestions: [], score: 0 }
  }
  if (!target) {
    return { ok: false, errors: [`Unknown target component: ${targetId}`], suggestions: [], score: 0 }
  }

  const sourcePortDef = source.outputs.find((p) => p.key === sourcePort)
  const targetPortDef = target.inputs.find((p) => p.key === targetPort)

  if (!sourcePortDef) {
    return { ok: false, errors: [`Source component "${sourceId}" has no port "${sourcePort}"`], suggestions: [], score: 0 }
  }
  if (!targetPortDef) {
    return { ok: false, errors: [`Target component "${targetId}" has no port "${targetPort}"`], suggestions: [], score: 0 }
  }

  // Type compatibility only: cycle/duplicate checks need the live graph and
  // are enforced by the API layer that persists connections.
  const base = connectionScore(sourcePortDef, targetPortDef)
  const score = base.score === 0 ? 0 : Math.min(100, base.score + (sourcePort === targetPort ? 5 : 0))

  if (score === 0) {
    errors.push(`Type mismatch: cannot connect ${sourceId}.${sourcePort} → ${targetId}.${targetPort} (${sourcePortDef.type} → ${targetPortDef.type})`)
  }

  const suggestions = suggestConnections(sourceId, [target])
  return {
    ok: score > 0,
    errors,
    suggestions,
    score,
  }
}

// ------------------------------------------------------------------ graph summary

export function getGraphSummary(): GraphSummary {
  const components = listComponents()
  const connections = loadConnections()

  const categoryCounts: Record<string, number> = {}
  for (const c of components) {
    categoryCounts[c.category] = (categoryCounts[c.category] ?? 0) + 1
  }

  return {
    components: components.length,
    connections: connections.length,
    suggestions: [],
    categoryCounts,
  }
}

// ------------------------------------------------------------------ MCP exports

export const CONNECTION_TOOLS = {
  // Build a suggestion: source component → target component
  suggestConnection: (sourceId: string) => {
    const all = listComponents()
    return suggestConnections(sourceId, all)
  },
  // Find all safe connections for a component
  findSafeConnections,
  // Validate a proposed connection
  validateConnection,
  // List existing connections from storage
  listConnections: () => loadConnections(),
  // Clear the connection store
  clearConnections: () => {
    saveConnections([])
    return { ok: true }
  },
}
