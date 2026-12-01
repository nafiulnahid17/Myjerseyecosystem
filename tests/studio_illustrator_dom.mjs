import { runInNewContext } from "node:vm";

function place(item, owner) {
  item.zOrder = () => owner.push(...owner.splice(owner.indexOf(item), 1));
  owner.unshift(item);
  return item;
}

function drawingContainer() {
  const items = [];
  return {
    items,
    pathItems: { add: () => place({ setEntirePath(anchors) {
      this.pathPoints = anchors.map(anchor => ({ anchor, leftDirection: anchor, rightDirection: anchor }));
    } }, items) },
    compoundPathItems: { add: () => place(drawingContainer(), items) },
    groupItems: { add: () => place(drawingContainer(), items) },
  };
}

export function runIllustratorScript(script, source, selectedPart) {
  const documents = [], alerts = [];
  const app = { documents, coordinateSystem: "artboard", redraw() {}, get activeDocument() { return documents.at(-1); } };
  documents.add = (colorMode, width, height) => {
    const layer = drawingContainer();
    const doc = { colorMode, layers: [layer], groupItems: layer.items, closed: false,
      artboards: [{ artboardRect: [-12, height + 24, width - 12, 24] }],
      close() { this.closed = true; },
    };
    documents.push(doc);
    return doc;
  };
  const file = { length: source.length, open: () => true, close() {}, read: () => source };
  function Window() {
    this.show = () => selectedPart ? 1 : 2;
    this.add = (type, _, names) => {
      if (type === "group") return { add: () => ({}) };
      if (type === "dropdownlist") return { get selection() {
        return { text: names.find(name => name === selectedPart) ?? names[0] };
      }, set selection(_) {} };
      return {};
    };
  }
  runInNewContext(script.replace(/^#target illustrator\n/, ""), {
    app, File: { openDialog: () => file }, Window, alert: value => alerts.push(value), CMYKColor: function () {},
    CoordinateSystem: { DOCUMENTCOORDINATESYSTEM: "document" }, DocumentColorSpace: { CMYK: "CMYK" },
    ZOrderMethod: { BRINGTOFRONT: "front" }, SaveOptions: { DONOTSAVECHANGES: "discard" },
  });
  return { documents, alerts, coordinates: app.coordinateSystem };
}
