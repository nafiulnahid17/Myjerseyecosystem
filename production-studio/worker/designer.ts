import type { VectorFootprint, VectorPaint } from "./eps";

type PartLabeler = (shape: VectorFootprint, index: number) => string | undefined;
type ArtworkGroup = { label: string; shapes: VectorPaint[] };
export type DisplaySwatch = [number, number, number, number, number, number, number];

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

function designGroups(shapes: VectorPaint[], labelPart?: PartLabeler) {
  const identify = inferredParts(shapes);
  const parts: string[] = [];
  const groups: ArtworkGroup[] = [];
  const last = new Map<string, number>();
  const columns = 32;
  const rows = 48;
  const cells = new Int32Array(columns * rows).fill(-1);
  const cell = (n: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(n * count)));
  shapes.forEach((shape, index) => {
    const label = index === 0 ? "Background and shading" : labelPart?.(shape, index) ?? identify(shape);
    if (!/^[A-Za-z0-9 &()/_-]{1,64}$/.test(label)) throw new Error("Invalid Illustrator part name.");
    if (!parts.includes(label)) parts.push(label);
    let group = last.get(label) ?? -1;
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
      groups.push({ label, shapes: [] });
      last.set(label, group);
    }
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) cells[y * columns + x] = group;
    }
    groups[group].shapes.push(shape);
  });
  return { parts, groups };
}

export function writeIllustratorEPS(file: string, shapes: VectorPaint[], printTrim: boolean, labelPart?: PartLabeler) {
  return writePanel(file, shapes, printTrim, labelPart);
}

export function writeDesignerExports(file: string, shapes: VectorPaint[], printTrim: boolean, swatches?: DisplaySwatch[]) {
  return writePanel(file, shapes, printTrim, undefined, swatches ?? []);
}

function writePanel(file: string, shapes: VectorPaint[], printTrim: boolean, labelPart?: PartLabeler, swatches?: DisplaySwatch[]) {
  if (!/^[A-Z0-9_]+\.eps$/.test(file) || !shapes.length) throw new Error("An editable EPS needs audited artwork and a valid file name.");
  const wholeDesignParts = shapes.some(shape => shape.part !== undefined);
  const { parts, groups } = wholeDesignParts ? mappedGroups(shapes) : designGroups(shapes, labelPart);
  // These are the published Illustrator 7 layer and path operators. The local
  // PostScript definitions let ordinary Level 2 printer interpreters paint them.
  const body = [`%!PS-Adobe-3.0 EPSF-3.0
%%Title: ${file}
%%Creator: My Jersey Production Studio
%%BoundingBox: 0 0 1584 2232
%%HiResBoundingBox: 0 0 1584.000000 2232.000000
%%LanguageLevel: 2
%%DocumentData: Clean7Bit
%%DocumentProcessColors: Cyan Magenta Yellow Black
%%Pages: 1
%AI5_FileFormat 3.0
%AI3_ColorUsage: Color
%AI5_ArtSize: 2232 1584
%AI5_RulerUnits: 0
%AI5_NumLayers: ${groups.length}
%%EndComments
%%BeginProlog
save 24 dict begin
/m /moveto load def
/L /lineto load def
/C /curveto load def
/k /setcmykcolor load def
/A /pop load def
/u /gsave load def
/U /grestore load def
/Lb { 10 { pop } repeat } bind def
/Ln /pop load def
/LB {} bind def
/compound false def
/odd false def
/paint { odd { eofill } { fill } ifelse } bind def
/XR { 1 eq /odd exch def } bind def
/f { closepath compound not { paint } if } bind def
/*u { newpath /compound true def } bind def
/*U { /compound false def paint } bind def
%%EndProlog
%%BeginSetup
${printTrim ? "0 0 1584 2232 rectclip\n" : ""}%%EndSetup
%%Page: 1 1
0 A\n`];
  const counts = new Map<string, number>();
  const exportedGroups: ArtworkGroup[] = [];
  for (const { label, shapes: paths } of groups) {
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    const name = count > 1 ? `${label} (${count})` : label;
    exportedGroups.push({ label: name, shapes: paths });
    const escaped = name.replace(/[()\\]/g, "\\$&");
    body.push(`%AI5_BeginLayer\n1 1 1 1 0 0 11 40 145 128 Lb\n(${escaped}) Ln\nu\n0 A\n`);
    let previousInk = "";
    let previousRule: boolean | undefined;
    for (const path of paths) {
      if (previousInk !== path.ink) { body.push(path.ink + " k\n"); previousInk = path.ink; }
      if (previousRule !== path.evenOdd) { body.push((path.evenOdd ? "1" : "0") + " XR\n"); previousRule = path.evenOdd; }
      if (path.rings > 1) body.push("*u\n");
      body.push(path.outline, "\n");
      if (path.rings > 1) body.push("*U\n");
    }
    body.push("U\nLB\n%AI5_EndLayer--\n");
  }
  body.push("%%PageTrailer\n%%Trailer\nend restore\nshowpage\n%%EOF\n");
  const full = body.join("");
  let document = full;
  let coordinateDigits = 5;
  // The normal export retains the traced points exactly. On a dense panel,
  // shorten only the coordinate records to keep the downloadable EPS compact.
  for (const digits of [3, 2]) {
    if (document.length < 10_000_000) break;
    document = full.replace(/^[-+\d. ]+ [mLC]$/gm, line => roundCoordinates(line, digits));
    coordinateDigits = digits;
  }
  if (document.length >= 10_000_000) throw new Error("The layered EPS exceeded the 10 MB production limit.");
  const svg = swatches && writeGroupedSVG(exportedGroups, coordinateDigits, swatches);
  return { bytes: new TextEncoder().encode(document), designParts: parts.length, groups: groups.length,
    coordinateDigits, wholeDesignParts, svg };
}

const roundCoordinates = (outline: string, digits: number) => digits === 5 ? outline :
  outline.replace(/-?\d+\.\d+/g, value => String(Number(Number(value).toFixed(digits))));

const hex = (channels: number[]) => "#" + channels.map(v => v.toString(16).padStart(2, "0")).join("");

function writeGroupedSVG(groups: ArtworkGroup[], digits: number, swatches: DisplaySwatch[]) {
  const colors = new Map(swatches.map(swatch => [swatch.slice(0, 4).join(" "), hex(swatch.slice(4))]));
  const body = ['<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
    'width="22in" height="31in" viewBox="0 0 1584 2232" overflow="hidden">\n'];
  groups.forEach(({ label, shapes }, index) => {
    const name = label.replace(/&/g, "&amp;");
    body.push(`<g id="layer-${index + 1}" inkscape:groupmode="layer" inkscape:label="${name}">\n` +
      `<g id="part-${index + 1}" inkscape:label="${name}" transform="matrix(1 0 0 -1 0 2232)">\n`);
    for (const shape of shapes) {
      let color = colors.get(shape.ink);
      if (!color) {
        if (swatches.length) throw new Error("The editing palette does not cover a process ink.");
        // Older jobs can finish using a display approximation. Their EPS
        // still contains the exact process inks measured for the job.
        const [c, m, y, k] = shape.ink.split(" ").map(Number);
        color = hex([c, m, y].map(ink => Math.round(255 * (1 - ink) * (1 - k))));
        colors.set(shape.ink, color);
      }
      const outline = roundCoordinates(shape.outline, digits)
        .replace(/^([-+\d. ]+) ([mLC])$/gm, (_, coordinates: string, command: string) => command.toUpperCase() + coordinates)
        .replace(/^f$/gm, "Z").replaceAll("\n", "");
      body.push(`<path fill="${color}"${shape.evenOdd ? ' fill-rule="evenodd"' : ''} d="${outline}"/>\n`);
    }
    body.push("</g>\n</g>\n");
  });
  body.push("</svg>\n");
  const bytes = new TextEncoder().encode(body.join(""));
  if (bytes.byteLength >= 20_000_000) throw new Error("The layered editing file exceeded the 20 MB limit.");
  return bytes;
}

function mappedGroups(shapes: VectorPaint[]) {
  const groups: ArtworkGroup[] = [];
  const used = new Set<string>();
  for (const shape of shapes) {
    const label = shape.part;
    if (!label || !/^[A-Za-z0-9][A-Za-z0-9 &/_-]{0,47}$/.test(label)) {
      throw new Error("An editable path is missing its design part.");
    }
    let group = groups.at(-1);
    if (group?.label !== label) {
      const key = label.toLowerCase();
      if (used.has(key)) {
        throw new Error("A design part spans separate paint sections.");
      }
      used.add(key);
      group = { label, shapes: [] };
      groups.push(group);
    }
    group.shapes.push(shape);
  }
  return { groups, parts: groups.map(group => group.label) };
}
