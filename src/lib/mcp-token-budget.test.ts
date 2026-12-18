import { describe, expect, it } from "vitest";

import {
  findSafeConnections,
  listComponents,
  suggestConnections,
  suggestFormWiring,
  validateConnection,
} from "@/lib/connection-engine";
import { MAX_CHARS, json } from "../../server/mcp-budget";

describe("MCP token budget", () => {
  it("keeps a suggest_connection payload valid JSON and under budget", () => {
    const target = listComponents().find((component) => component.id === "input");
    expect(target).toBeDefined();

    const suggestions = suggestConnections("form", [target!]).slice(0, 10);
    const text = json({ source: "form", target: "input", suggestions });

    expect(text.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(() => JSON.parse(text)).not.toThrow();
    expect(suggestions.length).toBeLessThanOrEqual(10);
  });

  it("find_safe_connections only returns compatible suggestions", () => {
    const safe = findSafeConnections("form");
    expect(safe.length).toBeGreaterThan(0);
    for (const suggestion of safe) {
      expect(suggestion.match).toBe(true);
      expect(suggestion.score).toBeGreaterThan(0);
      expect(suggestion).not.toHaveProperty("defaultProps");
    }
  });

  it("rejects the old field → form.payload edge the tool used to recommend", () => {
    const result = validateConnection("input", "value", "form", "payload");
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('has no port "payload"');
  });

  it("suggest_form emits props-based components, not invalid port edges", () => {
    const plan = suggestFormWiring(["name", "email", "password"]);
    expect(plan.connections).toEqual([]);
    expect(plan.components[0].type).toBe("form");
    expect((plan.components[0].props.fields as unknown[]).length).toBe(3);
    expect(plan.components.map((component) => component.type)).toEqual([
      "form",
      "input",
      "input",
      "input",
    ]);
  });
});
