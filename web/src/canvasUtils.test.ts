import { describe, expect, test } from "bun:test";
import {
  computeCanvasBounds,
  computeCanvasEdgeGeometry,
  computeFitViewport,
  parseJsonCanvas,
  resolveCanvasColor,
} from "./canvasUtils";

describe("canvasUtils", () => {
  test("parses valid JSON Canvas nodes and edges with defaults", () => {
    const raw = JSON.stringify({
      nodes: [
        { id: "g1", type: "group", x: -100, y: -50, width: 600, height: 300, label: "Core" },
        { id: "n1", type: "text", x: 0, y: 0, width: 220, height: 100, text: "# Hello", color: "4" },
        { id: "n2", type: "file", x: 320, y: 20, width: 200, height: 80, file: "README.md" },
      ],
      edges: [
        { id: "e1", fromNode: "n1", toNode: "n2", label: "references" },
      ],
    });
    const parsed = parseJsonCanvas(raw);
    expect(parsed.error).toBeUndefined();
    expect(parsed.nodes).toHaveLength(3);
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.edges[0].toEnd).toBe("arrow");
    expect(parsed.edges[0].fromEnd).toBe("none");
  });

  test("handles malformed JSON gracefully", () => {
    const parsed = parseJsonCanvas("{broken");
    expect(parsed.nodes).toHaveLength(0);
    expect(parsed.error).toBeTruthy();
  });

  test("resolves Obsidian preset palette numbers and hex strings only", () => {
    expect(resolveCanvasColor("1")).toBe("#f87171");
    expect(resolveCanvasColor("6")).toBe("#c084fc");
    expect(resolveCanvasColor("#7dd3fc")).toBe("#7dd3fc");
    expect(resolveCanvasColor("javascript:alert(1)")).toBeNull();
  });

  test("computes canvas bounds, fit viewport, and cubic Bezier edge geometry", () => {
    const a = { id: "a", type: "text" as const, x: 0, y: 0, width: 200, height: 100 };
    const b = { id: "b", type: "text" as const, x: 400, y: 0, width: 200, height: 100 };
    const bounds = computeCanvasBounds([a, b]);
    expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 600, maxY: 100, width: 600, height: 100 });

    const fit = computeFitViewport(bounds, 800, 600, 50);
    expect(fit.scale).toBeGreaterThan(0.5);
    expect(fit.scale).toBeLessThanOrEqual(1.15);

    const geom = computeCanvasEdgeGeometry(
      { id: "e", fromNode: "a", toNode: "b", toEnd: "arrow" },
      a,
      b,
    );
    expect(geom.x1).toBe(200);
    expect(geom.y1).toBe(50);
    expect(geom.x2).toBe(400);
    expect(geom.y2).toBe(50);
    expect(geom.midX).toBe(300);
    expect(geom.path.startsWith("M 200 50 C ")).toBe(true);
  });
});
