import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"

import { nodeRegistry, getNodesByCategory, categoryLabels } from "../src/lib/registry/node-registry.ts"
import {
  suggestConnections,
  findSafeConnections,
  validateConnection,
  suggestFormWiring,
  ComponentDef,
} from "../src/lib/connection-engine.ts"
import { arrayJson, json } from "./mcp-budget.ts"

// ---------------------------------------------------------------------------
// MCP API URL for the HTTP bridge (starts the website dev server)
// ---------------------------------------------------------------------------
const MCP_API_URL = process.env.MCP_API_URL || "http://localhost:5173/api"
const BRIDGE_TIMEOUT_MS = 5000

const server = new McpServer({ name: "shadcncanvas", version: "1.0.0" })

// ---------- Helpers ----------

function errorResult(message: string) {
  return {
    content: [{ type: "text" as const, text: json({ ok: false, error: message }) }],
    isError: true,
  }
}

async function bridge(path: string, init?: RequestInit): Promise<{ response: Response; data: any }> {
  const url = `${MCP_API_URL}${path}`
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS) })
  } catch (err) {
    throw new Error(
      `MCP bridge unreachable at ${url}. Start it with 'bun run dev'. (${String(err)})`,
    )
  }
  const data = await response.json().catch(() => ({}))
  return { response, data }
}

server.tool(
  "list_components",
  "List the UI components available in the shadcncanvas graph editor. Optionally filter by category. Use compact=true to shrink output (defaultProps stripped).",
  {
    category: z.string().optional().describe("Filter by component category (e.g. form, layout, charts)"),
    compact: z.boolean().optional().default(false).describe("Strip defaultProps from results (defaultProps is verbose; use false for full detail)"),
    limit: z.number().int().nonnegative().optional().describe("Max components to return (default: all that fit the budget)"),
  },
  async ({ category, compact = false, limit }) => {
    const components = Object.values(nodeRegistry)
      .filter((component) => !category || component.category === category)
      .map(({ type, label, category: cat, defaultProps, inputs, outputs }) => ({
        type,
        label,
        category: cat,
        defaultProps: compact ? undefined : defaultProps,
        inputs,
        outputs,
      }))

    if (components.length === 0) {
      return {
        content: [
          {
            type: "text" as const,
            text: json({ components: [], total: 0, category: category ?? null, note: `No components in category "${category}".` }),
          },
        ],
      }
    }

    return {
      content: [
        {
          type: "text" as const,
          text: arrayJson(components, "components", { limit, extra: { category: category ?? null } }),
        },
      ],
    }
  },
)

server.tool(
  "get_component_schema",
  "Get the default props, configurable properties, and input/output ports for a graph component (compact).",
  { component: z.string().describe("Component type, such as button or form") },
  async ({ component }) => {
    const definition = nodeRegistry[component]
    if (!definition) {
      return errorResult(`Unknown component: ${component}. Call list_components to see available types.`)
    }

    const { type, label, category, defaultProps, configurableProps, inputs, outputs } = definition
    return {
      content: [
        {
          type: "text" as const,
          text: json({ type, label, category, inputs, outputs, defaultProps, configurableProps }),
        },
      ],
    }
  },
)

server.tool(
  "list_categories",
  "List all component categories available in the shadcncanvas graph editor.",
  {},
  async () => {
    const groups = getNodesByCategory()
    const result = Array.from(groups.entries()).map(([category, nodes]) => ({
      category,
      label: categoryLabels[category],
      count: nodes.length,
    }))
    return { content: [{ type: "text" as const, text: json(result) }] }
  },
)

// ---------- Resources ----------

server.resource(
  "components",
  "shadcncanvas://components",
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: json(
          Array.from(getNodesByCategory().entries()).map(([category, nodes]) => ({
            category,
            label: categoryLabels[category],
            components: nodes.map((n) => ({ type: n.type, label: n.label })),
          })),
        ),
      },
    ],
  }),
)

// ---------- Prompts ----------
// NOTE: build_form prompt removed in favor of suggest_form + build_graph tools.
// The agent should use list_components → suggest_form → build_graph for form creation.

// ---------- Connection tools (intelligent wiring) ----------

server.tool(
  "suggest_connection",
  "Suggest a connection between two components. Returns up to 10 type-compatible output→input matches ranked by confidence.",
  {
    source: z.string().describe("Source component type, e.g. 'form' or 'input'"),
    target: z.string().describe("Target component type, e.g. 'input' or 'select'"),
  },
  async ({ source, target }) => {
    const def = nodeRegistry[source]
    if (!def) {
      return errorResult(`Unknown source component: ${source}. Call list_components to see available types.`)
    }
    const targetDef = nodeRegistry[target]
    if (!targetDef) {
      return errorResult(`Unknown target component: ${target}. Call list_components to see available types.`)
    }
    const targetComponent: ComponentDef = {
      id: target,
      label: targetDef.label,
      category: targetDef.category,
      inputs: targetDef.inputs,
      outputs: targetDef.outputs,
      defaultProps: targetDef.defaultProps,
      schemaKey: target,
    }
    const suggestions = suggestConnections(source, [targetComponent]).slice(0, 10)
    return {
      content: [
        {
          type: "text" as const,
          text: json({
            source: def.type,
            sourceLabel: def.label,
            target: targetDef.type,
            targetLabel: targetDef.label,
            count: suggestions.length,
            suggestions,
            note: suggestions.length === 0 ? "No type-compatible ports between these components." : undefined,
          }),
        },
      ],
    }
  },
)

server.tool(
  "find_safe_connections",
  "Find type-safe connection candidates for a given source component. Use suggest_connection for a single target pair (cheaper).",
  {
    component: z.string().describe("Component type, e.g. 'form' or 'apiCall'"),
    limit: z.number().int().nonnegative().optional().describe("Max candidates to return (default 25)"),
  },
  async ({ component, limit = 25 }) => {
    const def = nodeRegistry[component]
    if (!def) {
      return errorResult(`Unknown component: ${component}. Call list_components to see available types.`)
    }
    const safe = findSafeConnections(component)
    return {
      content: [
        {
          type: "text" as const,
          text: arrayJson(safe, "safeConnections", {
            limit,
            extra: { component: def.type, label: def.label, category: def.category, limit },
          }),
        },
      ],
    }
  },
)

server.tool(
  "validate_connection",
  "Validate a proposed component connection. Checks that both components exist, that the ports exist, and that the data types are compatible.",
  {
    source: z.string().describe("Source component type"),
    sourcePort: z.string().describe("Source port key, e.g. 'value' or 'submitted'"),
    target: z.string().describe("Target component type"),
    targetPort: z.string().describe("Target port key, e.g. 'payload'"),
  },
  async ({ source, sourcePort, target, targetPort }) => {
    const { ok, errors, suggestions, score } = validateConnection(source, sourcePort, target, targetPort)
    return {
      content: [
        {
          type: "text" as const,
          text: json({ ok, errors, suggestions: suggestions.slice(0, 5), score }),
        },
      ],
    }
  },
)

server.tool(
  "suggest_form",
  "Generate a build_graph plan for a form from field names. Returns components (form + fields) and no edges: form collects values through props.fields.",
  { fields: z.string().describe("Comma-separated field names, e.g. 'name,email,password'") },
  async ({ fields }) => {
    const fieldList = fields
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean)

    if (fieldList.length === 0) {
      return errorResult("No fields provided. Please supply comma-separated field names.")
    }

    const plan = suggestFormWiring(fieldList)

    return {
      content: [
        {
          type: "text" as const,
          text: json({
            ok: true,
            fields: fieldList,
            ...plan,
            note: "Pass components to build_graph. The form reads values from its fields prop; add edges only between field outputs and other components' inputs.",
          }),
        },
      ],
    }
  },
)

// ============================================================================
// MCP Tool: create_component
// Streams a component to the website canvas via the HTTP bridge
// ============================================================================

server.tool(
  "create_component",
  "Create a component on the website canvas via the HTTP bridge. The component appears live on the website.",
  {
    componentType: z.string().describe("Component type, e.g. 'button', 'input', 'form'"),
    props: z.record(z.string(), z.any()).optional().describe("Optional props to override defaults"),
  },
  async ({ componentType, props = {} }) => {
    try {
      const { response, data } = await bridge("/nodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ componentType, props }),
      })
      if (!response.ok) {
        return errorResult(data.error ?? `HTTP ${response.status}`)
      }
      return {
        content: [{ type: "text" as const, text: json({ ok: true, id: data.nodeId, componentType }) }],
      }
    } catch (err) {
      return errorResult(String(err))
    }
  },
)

// ============================================================================
// MCP Tool: create_connection
// Creates a data connection between two components. Source output flows to target input.
// ============================================================================
server.tool(
  "create_connection",
  "Create a data connection between two components. Source output flows to target input. Validates type compatibility before creating the edge.",
  {
    source: z.string().describe("Source component type"),
    sourcePort: z.string().describe("Source port key"),
    target: z.string().describe("Target component type"),
    targetPort: z.string().describe("Target port key"),
    transform: z.string().optional().describe("Transform to apply to the value (e.g. 'invert')"),
  },
  async ({ source, sourcePort, target, targetPort, transform }) => {
    try {
      const { response, data } = await bridge("/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, sourcePort, target, targetPort, transform }),
      })
      if (!response.ok) {
        return errorResult(data.error ?? `HTTP ${response.status}`)
      }
      return {
        content: [{ type: "text" as const, text: json({ ok: true, id: data.connection.id }) }],
      }
    } catch (err) {
      return errorResult(String(err))
    }
  },
)

// ============================================================================
// MCP Tool: build_graph
// Declarative batch: create components and connections in one call.
// Reduces an 11-call sequence to a single call.
// ============================================================================
server.tool(
  "build_graph",
  "Create components and connections in one declarative call. Accepts { components: [{type, props}], connections: [{source, sourcePort, target, targetPort, transform, sourceRef?, targetRef?}] }. sourceRef/targetRef are indexes into components to target a specific duplicate instance.",
  {
    components: z.array(
      z.object({
        type: z.string().describe("Component type, e.g. 'button', 'form'"),
        props: z.record(z.string(), z.any()).optional().describe("Optional props to override defaults"),
      }),
    ).describe("Components to create on the canvas"),
    connections: z.array(
      z.object({
        source: z.string().describe("Source component type"),
        sourcePort: z.string().describe("Source port key"),
        target: z.string().describe("Target component type"),
        targetPort: z.string().describe("Target port key"),
        transform: z.string().optional().describe("Transform to apply to the value (e.g. 'invert')"),
        sourceRef: z.number().optional().describe("Index into components for the source instance"),
        targetRef: z.number().optional().describe("Index into components for the target instance"),
      }),
    ).describe("Connections to create (source output → target input)"),
  },
  async ({ components = [], connections = [] }) => {
    try {
      const { response, data } = await bridge("/batch-nodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ components, connections }),
      })
      if (!response.ok) {
        const detail = Array.isArray(data.errors) ? data.errors.join("; ") : (data.error ?? `HTTP ${response.status}`)
        return errorResult(detail)
      }
      return {
        content: [
          {
            type: "text" as const,
            text: json({
              ok: true,
              nodes: data.nodes,
              connectionIds: (data.connections ?? []).map((connection: { id: string }) => connection.id),
            }),
          },
        ],
      }
    } catch (err) {
      return errorResult(String(err))
    }
  },
)

// ============================================================================
// MCP Tool: get_guide
// Read-only workflow guide (~200 tokens). Use as the recommended entrypoint.
// ============================================================================
server.tool(
  "get_guide",
  "Recommended workflow for shadcncanvas agents: discover components, build a form, wire it up.",
  {},
  async () => {
    return {
      content: [
        {
          type: "text" as const,
          text: json([
            { step: 1, tool: "list_components", args: { compact: true, limit: 25 }, note: "Discover component types; paginate with limit when truncated" },
            { step: 2, tool: "get_component_schema", args: { component: "form" }, note: "Read defaultProps and ports before setting props" },
            { step: 3, tool: "build_graph", args: { components: [{ type: "form" }, { type: "input" }], connections: [{ source: "form", sourcePort: "submitted", target: "input", targetPort: "disabled", transform: "invert", sourceRef: 0, targetRef: 1 }] }, note: "Create + wire in one call; use refs for specific instances" },
            { step: 4, tool: "validate_connection", args: { source: "form", sourcePort: "submitted", target: "input", targetPort: "disabled" }, note: "Verify compatibility before building" },
            { step: 5, tool: "suggest_form", args: { fields: "name,email" }, note: "Get a ready build_graph plan for a form" },
          ]),
        },
      ],
    }
  },
)

server.tool(
  "list_connections",
  "List saved component connections (edges) in the graph store.",
  { limit: z.number().int().nonnegative().optional().describe("Max connections to return (default 25)") },
  async ({ limit = 25 }) => {
    try {
      const { response, data } = await bridge("/connections")
      if (!response.ok) {
        return errorResult(data.error ?? `HTTP ${response.status}`)
      }
      return {
        content: [
          {
            type: "text" as const,
            text: arrayJson(data.connections ?? [], "connections", { limit }),
          },
        ],
      }
    } catch (err) {
      return errorResult(String(err))
    }
  },
)

server.tool(
  "delete_connection",
  "Delete a connection (edge) from the graph store.",
  { connectionId: z.string().describe("Connection ID, e.g. 'conn_1234567890'") },
  async ({ connectionId }) => {
    try {
      const { response, data } = await bridge(`/connections/${connectionId}`, { method: "DELETE" })
      if (!response.ok) {
        return errorResult(data.error ?? `HTTP ${response.status}`)
      }
      return {
        content: [{ type: "text" as const, text: json({ ok: true, id: connectionId }) }],
      }
    } catch (err) {
      return errorResult(String(err))
    }
  },
)

// ---------- Transport (entrypoint) ----------

async function main() {
  await server.connect(new StdioServerTransport())
}

main().catch((error) => {
  console.error("MCP server failed to start:", error)
  process.exit(1)
})
