import assert from "node:assert/strict";
import { test } from "node:test";
import { writeDesignerExports, writeIllustratorEPS } from "../production-studio/worker/designer.ts";
import { auditEPS } from "../production-studio/worker/eps.ts";

const rect = "0 0 moveto\n1408 0 lineto\n1408 1984 lineto\n0 1984 lineto\nclosepath\n";
const legacy = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 1584 2232
%%HiResBoundingBox: 0 0 1584.000000 2232.000000
%%LanguageLevel: 2
%%DocumentProcessColors: Cyan Magenta Yellow Black
%%Pages: 1
save
gsave
0 2232 translate
1.125 -1.125 scale
newpath
${rect}clip
0 0 0 0 setcmykcolor
newpath
${rect}fill
0.7 0.1 0.2 0.3 setcmykcolor
newpath
100 100 moveto
160 100 180 100 200 200 curveto
100 200 lineto
closepath
120 140 moveto
130 150 lineto
120 160 lineto
closepath
eofill
0 0.5 0.9 0 setcmykcolor
newpath
700 600 moveto
800 650 lineto
750 660 lineto
closepath
fill
grestore
restore
showpage
%%EOF
`;
const bytes = new TextEncoder().encode(legacy);
const shapes = [];
const audit = auditEPS(bytes.buffer, shape => shapes.push(shape));
const output = writeIllustratorEPS("FRONT_BODY.eps", shapes, audit.clips === 1, shape => shape.rings === 2 ? "Airplane" : "Stripes");
const eps = new TextDecoder().decode(output.bytes);

test("the EPS contains unlocked, named layers with native vector groups", () => {
  assert.equal(audit.paths, 3);
  assert.equal(output.designParts, 3);
  assert.equal(output.groups, 3);
  assert.match(eps, /^%!PS-Adobe-3\.0 EPSF-3\.0\n/);
  const layers = [...eps.matchAll(/^%AI5_BeginLayer\n1 1 1 1 0 0 \d+ \d+ \d+ \d+ Lb\n\(([^\n]*)\) Ln\nu\n0 A\n([\s\S]*?)\nU\nLB\n%AI5_EndLayer--$/gm)];
  assert.deepEqual(layers.map(([, label]) => label), ["Background and shading", "Airplane", "Stripes"]);
  const airplane = layers[1][2];
  assert.match(airplane, /^0\.7 0\.1 0\.2 0\.3 k\n1 XR\n\*u\n112\.5 2119\.5 m\n180 2119\.5 202\.5 2119\.5 225 2007 C\n/);
  assert.equal(airplane.split("\n").filter(line => line === "f").length, 2);
  assert.match(airplane, /\nf\n\*U$/);
  assert.match(eps, /%%BeginSetup\n0 0 1584 2232 rectclip\n%%EndSetup/);
  assert.doesNotMatch(eps.slice(eps.indexOf("%%EndSetup")), /(?:[\s]|^)\b(?:clip|rectclip|image|colorimage|imagemask)\b/);
});

test("an arbitrary artwork mask cannot be silently converted to an artboard trim", () => {
  const invalid = new TextEncoder().encode(legacy.replace("1408 0 lineto", "1000 0 lineto"));
  assert.throws(() => auditEPS(invalid.buffer, () => {}), /rectangular print trim/);
});

test("each mapped multi-color feature exports as a single named group", () => {
  const mapped = legacy
    .replace("clip\n", "clip\n%%DesignPart: Background and shared pattern\n")
    .replace("0.7 0.1 0.2 0.3 setcmykcolor", "%%DesignPart: Flight artwork\n0.7 0.1 0.2 0.3 setcmykcolor");
  const data = new TextEncoder().encode(mapped);
  const strokes = [];
  const audit = auditEPS(data.buffer, shape => strokes.push(shape));
  assert.deepEqual(audit.partNames, ["Background and shared pattern", "Flight artwork"]);
  assert.deepEqual(strokes.map(shape => shape.part), ["Background and shared pattern", "Flight artwork", "Flight artwork"]);
  const panel = writeIllustratorEPS("FRONT_BODY.eps", strokes, true, () => {
    throw new Error("Mapped artwork must bypass the inferred groups");
  });
  assert.equal(panel.designParts, 2);
  assert.equal(panel.groups, 2);
  assert.equal(panel.wholeDesignParts, true);
  const result = new TextDecoder().decode(panel.bytes);
  const group = result.split("(Flight artwork) Ln\n")[1].split("\nU\n")[0];
  assert.match(group, /0\.7 0\.1 0\.2 0\.3 k[\s\S]*0 0\.5 0\.9 0 k/);

  const repeated = new TextEncoder().encode(mapped.replace("0 0.5 0.9 0 setcmykcolor",
    "%%DesignPart: flight artwork\n0 0.5 0.9 0 setcmykcolor"));
  assert.throws(() => auditEPS(repeated.buffer), /repeated design part/);
});

test("the editing SVG carries the same native paths, paint order and named groups as the EPS", () => {
  const mapped = legacy
    .replace("clip\n", "clip\n%%DesignPart: Background and shared pattern\n")
    .replace("0.7 0.1 0.2 0.3 setcmykcolor", "%%DesignPart: Graphite & accents\n0.7 0.1 0.2 0.3 setcmykcolor");
  const paths = [];
  auditEPS(new TextEncoder().encode(mapped).buffer, path => paths.push(path));
  const swatches = [[0, 0, 0, 0, 255, 255, 255], [0.7, 0.1, 0.2, 0.3, 77, 113, 144],
    [0, 0.5, 0.9, 0, 246, 142, 54]];
  const released = writeDesignerExports("FRONT_BODY.eps", paths, true, swatches);
  assert.deepEqual(released.bytes, writeIllustratorEPS("FRONT_BODY.eps", paths, true).bytes);
  const svg = new TextDecoder().decode(released.svg);
  assert.match(svg, /width="22in" height="31in" viewBox="0 0 1584 2232"/);
  assert.deepEqual([...svg.matchAll(/inkscape:groupmode="layer" inkscape:label="([^"]+)"/g)].map(match => match[1]),
    ["Background and shared pattern", "Graphite &amp; accents"]);
  assert.equal((svg.match(/<path /g) ?? []).length, 3);
  assert.match(svg, /<g id="part-2"[^>]+transform="matrix\(1 0 0 -1 0 2232\)">/);
  assert.match(svg, /fill="#4d7190" fill-rule="evenodd" d="M112\.5 2119\.5C180 2119\.5 202\.5 2119\.5 225 2007/);
  assert.match(svg, /fill="#4d7190"[\s\S]*fill="#f68e36"/);
  assert.doesNotMatch(svg, /<(?:image|script|clipPath)\b/);
  assert.throws(() => writeDesignerExports("FRONT_BODY.eps", paths, true, swatches.slice(0, 2)), /does not cover/);
});
