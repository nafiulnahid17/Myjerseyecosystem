import type { VectorFootprint } from "./eps";

export interface IllustratorPanel {
  file: string;
  signature: number;
  bytes: number;
  parts: string[];
  groups: number[];
  assignments: number[];
}

export type PartLabeler = (shape: VectorFootprint) => string | undefined;

const area = (shape: VectorFootprint) => (shape.right - shape.left) * (shape.bottom - shape.top);

function overlap(a: VectorFootprint, b: VectorFootprint) {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

const background = (shape: VectorFootprint) => area(shape) > .43 ||
  (shape.right - shape.left > .91 && shape.bottom - shape.top > .04);

function inferredParts(shapes: VectorFootprint[]): (shape: VectorFootprint) => string {
  const candidates = shapes.filter(shape => !background(shape) && shape.rings <= 8 && area(shape) > .013 &&
    shape.right - shape.left > .055 && shape.bottom - shape.top > .035).sort((a, b) => area(b) - area(a));
  const anchors: VectorFootprint[] = [];
  for (const shape of candidates) {
    if (anchors.every(anchor => overlap(shape, anchor) < area(shape) * .57)) anchors.push(shape);
    if (anchors.length === 8) break;
  }
  anchors.sort((a, b) => a.top - b.top || a.left - b.left);
  return shape => {
    if (background(shape)) return "Background and shading";
    const size = area(shape);
    const anchor = anchors.findIndex(candidate => size > 0 && overlap(shape, candidate) >= size * .86);
    if (anchor >= 0) return `Graphic ${anchor + 1}`;
    if (shape.rings > 3 || size < .00012) return "Pattern and fine detail";
    return "Other shapes and accents";
  };
}

export function makeIllustratorPanel(
  bytes: Uint8Array, file: string, shapes: VectorFootprint[], labelPart?: PartLabeler,
): IllustratorPanel {
  const identify = inferredParts(shapes);
  const parts: string[] = [];
  const groups: number[] = [];
  const last = new Map<number, number>();
  const columns = 32;
  const rows = 48;
  const cells = new Int32Array(columns * rows).fill(-1);
  const cell = (n: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(n * count)));
  const assignments = shapes.map((shape, index) => {
    const label = index === 0 ? "Background and shading" : labelPart?.(shape) ?? identify(shape);
    if (!/^[A-Za-z0-9 &()/_-]{1,64}$/.test(label)) throw new Error("Invalid Illustrator part name.");
    let part = parts.indexOf(label);
    if (part < 0) { part = parts.length; parts.push(label); }
    let group = last.get(part) ?? -1;
    const left = cell(shape.left, columns), right = cell(shape.right, columns);
    const top = cell(shape.top, rows), bottom = cell(shape.bottom, rows);
    // Move a path into an earlier group only if it cannot intersect anything
    // in later groups. Art and stacking order remain intact across the edit.
    let latest = -1;
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) latest = Math.max(latest, cells[y * columns + x]);
    }
    if (group < 0 || group < latest) {
      group = groups.length;
      groups.push(part);
      last.set(part, group);
    }
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) cells[y * columns + x] = group;
    }
    return group;
  });
  let signature = 2166136261;
  for (const byte of bytes) signature = Math.imul(signature ^ byte, 16777619);
  return { file, signature: signature >>> 0, bytes: bytes.byteLength, parts, groups, assignments };
}

export function illustratorHandoff(template: string, panels: IllustratorPanel[]) {
  const marker = "/* PRODUCTION_PANELS */";
  if (!template.includes(marker) || panels.length !== 2) throw new Error("An Illustrator handoff needs both production panels.");
  return template.replace(marker, JSON.stringify(panels));
}
