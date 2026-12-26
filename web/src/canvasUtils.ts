export type JsonCanvasSide = "top" | "right" | "bottom" | "left";
export type JsonCanvasEnd = "none" | "arrow";

export interface JsonCanvasNode {
  id: string;
  type: "text" | "file" | "link" | "group";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
}

export interface JsonCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: JsonCanvasSide;
  fromEnd?: JsonCanvasEnd;
  toNode: string;
  toSide?: JsonCanvasSide;
  toEnd?: JsonCanvasEnd;
  color?: string;
  label?: string;
}

export interface ParsedJsonCanvas {
  nodes: JsonCanvasNode[];
  edges: JsonCanvasEdge[];
  error?: string;
}

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface CanvasViewportFit {
  scale: number;
  tx: number;
  ty: number;
}

const PRESET_COLORS: Record<string, string> = {
  "1": "#f87171", // Red
  "2": "#fb923c", // Orange
  "3": "#facc15", // Yellow
  "4": "#34d399", // Green
  "5": "#22d3ee", // Cyan
  "6": "#c084fc", // Purple
};

const HEX_COLOR_RE = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;

export function resolveCanvasColor(raw?: string): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (PRESET_COLORS[s]) return PRESET_COLORS[s];
  if (HEX_COLOR_RE.test(s)) return s;
  return null;
}

function asFiniteNumber(val: unknown, fallback = 0): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function asSide(val: unknown): JsonCanvasSide | undefined {
  return val === "top" || val === "right" || val === "bottom" || val === "left" ? val : undefined;
}

function asEnd(val: unknown): JsonCanvasEnd | undefined {
  return val === "none" || val === "arrow" ? val : undefined;
}

export function parseJsonCanvas(raw: string): ParsedJsonCanvas {
  if (!raw || !raw.trim()) return { nodes: [], edges: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      nodes: [],
      edges: [],
      error: err instanceof Error ? err.message : "Invalid JSON Canvas",
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return { nodes: [], edges: [], error: "Canvas root must be a JSON object" };
  }
  const obj = parsed as { nodes?: unknown; edges?: unknown };
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];

  const nodes: JsonCanvasNode[] = [];
  for (let i = 0; i < rawNodes.length; i++) {
    const n = rawNodes[i] as Record<string, unknown> | null;
    if (!n || typeof n !== "object") continue;
    const id = typeof n.id === "string" && n.id.trim() ? n.id : `node-${i}`;
    const rawType = typeof n.type === "string" ? n.type : "text";
    const type: JsonCanvasNode["type"] =
      rawType === "file" || rawType === "link" || rawType === "group" ? rawType : "text";
    nodes.push({
      id,
      type,
      x: asFiniteNumber(n.x, 0),
      y: asFiniteNumber(n.y, 0),
      width: Math.max(80, asFiniteNumber(n.width, 240)),
      height: Math.max(44, asFiniteNumber(n.height, 120)),
      color: typeof n.color === "string" ? n.color : undefined,
      text: typeof n.text === "string" ? n.text : undefined,
      file: typeof n.file === "string" ? n.file : undefined,
      subpath: typeof n.subpath === "string" ? n.subpath : undefined,
      url: typeof n.url === "string" ? n.url : undefined,
      label: typeof n.label === "string" ? n.label : undefined,
    });
  }

  const edges: JsonCanvasEdge[] = [];
  for (let i = 0; i < rawEdges.length; i++) {
    const e = rawEdges[i] as Record<string, unknown> | null;
    if (!e || typeof e !== "object") continue;
    const fromNode = typeof e.fromNode === "string" ? e.fromNode : "";
    const toNode = typeof e.toNode === "string" ? e.toNode : "";
    if (!fromNode || !toNode) continue;
    edges.push({
      id: typeof e.id === "string" && e.id.trim() ? e.id : `edge-${i}`,
      fromNode,
      fromSide: asSide(e.fromSide),
      fromEnd: asEnd(e.fromEnd) ?? "none",
      toNode,
      toSide: asSide(e.toSide),
      toEnd: asEnd(e.toEnd) ?? "arrow",
      color: typeof e.color === "string" ? e.color : undefined,
      label: typeof e.label === "string" ? e.label : undefined,
    });
  }

  return { nodes, edges };
}

export function computeCanvasBounds(nodes: readonly JsonCanvasNode[]): CanvasBounds | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function computeFitViewport(
  bounds: CanvasBounds | null,
  viewportW: number,
  viewportH: number,
  padding = 48,
): CanvasViewportFit {
  if (!bounds || viewportW <= 0 || viewportH <= 0) {
    return { scale: 1, tx: 0, ty: 0 };
  }
  const availW = Math.max(100, viewportW - padding * 2);
  const availH = Math.max(100, viewportH - padding * 2);
  const rawScale = Math.min(availW / bounds.width, availH / bounds.height, 1.15);
  const scale = Math.max(0.15, Math.min(2, Math.round(rawScale * 1000) / 1000));
  const cx = bounds.minX + bounds.width / 2;
  const cy = bounds.minY + bounds.height / 2;
  return {
    scale,
    tx: Math.round(viewportW / 2 - cx * scale),
    ty: Math.round(viewportH / 2 - cy * scale),
  };
}

function inferSides(a: JsonCanvasNode, b: JsonCanvasNode): [JsonCanvasSide, JsonCanvasSide] {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? ["right", "left"] : ["left", "right"];
  }
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

function anchorPoint(node: JsonCanvasNode, side: JsonCanvasSide): { x: number; y: number; nx: number; ny: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y, nx: 0, ny: -1 };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2, nx: 1, ny: 0 };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height, nx: 0, ny: 1 };
    case "left":
      return { x: node.x, y: node.y + node.height / 2, nx: -1, ny: 0 };
  }
}

export interface ComputedCanvasEdgeGeometry {
  path: string;
  midX: number;
  midY: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function computeCanvasEdgeGeometry(
  edge: JsonCanvasEdge,
  fromNode: JsonCanvasNode,
  toNode: JsonCanvasNode,
): ComputedCanvasEdgeGeometry {
  const [autoFrom, autoTo] = inferSides(fromNode, toNode);
  const p1 = anchorPoint(fromNode, edge.fromSide ?? autoFrom);
  const p2 = anchorPoint(toNode, edge.toSide ?? autoTo);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const handle = Math.max(36, Math.min(180, dist * 0.36));
  const c1x = p1.x + p1.nx * handle;
  const c1y = p1.y + p1.ny * handle;
  const c2x = p2.x + p2.nx * handle;
  const c2y = p2.y + p2.ny * handle;
  // Cubic Bezier midpoint at t = 0.5
  const midX = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const midY = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;
  return {
    path: `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`,
    midX,
    midY,
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
  };
}
