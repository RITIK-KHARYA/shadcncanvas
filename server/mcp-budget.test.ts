import { describe, expect, it } from "vitest";

import { arrayJson, json, MAX_CHARS } from "./mcp-budget";

describe("json", () => {
  it("returns compact valid JSON", () => {
    const text = json({ ok: true, items: [1, 2, 3] });
    expect(text).toBe('{"ok":true,"items":[1,2,3]}');
    expect(() => JSON.parse(text)).not.toThrow();
  });

  it("never returns truncated, unparseable text", () => {
    const huge = { rows: Array.from({ length: 5000 }, (_, index) => ({ index, value: "x".repeat(20) })) };
    const text = json(huge);
    const parsed = JSON.parse(text);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe("response_too_large");
    expect(parsed.limit).toBe(MAX_CHARS);
    expect(text.length).toBeLessThan(MAX_CHARS);
  });
});

describe("arrayJson", () => {
  it("fits oversized arrays by trimming items and reports totals", () => {
    const items = Array.from({ length: 200 }, (_, index) => ({
      type: `component-${index}`,
      label: "A fairly wordy component label",
      inputs: [{ key: "disabled", label: "Disabled", type: "boolean" }],
      outputs: [{ key: "value", label: "Value", type: "string" }],
    }));

    const text = arrayJson(items, "components");
    const parsed = JSON.parse(text);

    expect(text.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(parsed.total).toBe(200);
    expect(parsed.truncated).toBe(true);
    expect(parsed.components.length).toBeGreaterThan(0);
    expect(parsed.components.length).toBeLessThan(200);
  });

  it("honors a zero limit", () => {
    expect(JSON.parse(arrayJson([1, 2], "items", { limit: 0 }))).toEqual({
      items: [], total: 2, truncated: true,
    });
  });

  it("honors limit while still reporting the true total", () => {
    const items = Array.from({ length: 60 }, (_, index) => ({ type: `c${index}` }));
    const parsed = JSON.parse(arrayJson(items, "components", { limit: 5 }));

    expect(parsed.components.length).toBe(5);
    expect(parsed.total).toBe(60);
    expect(parsed.truncated).toBe(true);
  });

  it("does not mark small results as truncated", () => {
    const parsed = JSON.parse(arrayJson([{ type: "form" }], "components", { extra: { category: "form" } }));
    expect(parsed.components).toEqual([{ type: "form" }]);
    expect(parsed.total).toBe(1);
    expect(parsed.truncated).toBe(false);
    expect(parsed.category).toBe("form");
  });
});
