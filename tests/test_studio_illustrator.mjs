import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { makeIllustratorPanel, illustratorHandoff } from "../production-studio/worker/designer.ts";
import { auditEPS } from "../production-studio/worker/eps.ts";
import { runIllustratorScript } from "./studio_illustrator_dom.mjs";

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
const plan = makeIllustratorPanel(bytes, "FRONT_BODY.eps", shapes, shape => shape.rings === 2 ? "Airplane" : "Stripes");
const template = readFileSync(new URL("../production-studio/worker/illustrator.jsx", import.meta.url), "utf8");
const script = illustratorHandoff(template, [plan, { ...plan, file: "BACK_BODY.eps" }]);

test("the handoff builds and selects native CMYK groups from verified EPS paths", () => {
  assert.equal(audit.paths, 3);
  assert.equal(plan.parts.length, 3);
  const { documents, alerts, coordinates } = runIllustratorScript(script, legacy, "Airplane");
  assert.deepEqual(alerts, []);
  assert.equal(coordinates, "artboard");
  const [doc] = documents;
  assert.equal(doc.colorMode, "CMYK");
  const [, airplane] = doc.groupItems;
  assert.deepEqual(doc.groupItems.filter(group => group.selected).map(group => group.name), ["Airplane"]);
  const [compound] = airplane.items;
  assert.equal(compound.items.length, 2);
  const outer = compound.items[1];
  assert.equal(outer.evenodd, true);
  assert.equal(outer.fillColor.cyan, 70);
  assert.deepEqual(Array.from(outer.pathPoints[0].anchor), [100.5, 2143.5]);
  assert.deepEqual(Array.from(outer.pathPoints[1].leftDirection), [190.5, 2143.5]);
});

test("the handoff refuses artwork from another job", () => {
  const { documents, alerts } = runIllustratorScript(script, legacy.replace("0.7 0.1", "0.8 0.1"));
  assert.equal(documents.length, 0);
  assert.match(alerts[0], /different job/);
});
