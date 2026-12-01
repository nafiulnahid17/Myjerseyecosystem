#target illustrator

(function () {
    var panels = /* PRODUCTION_PANELS */;
    var prefix = "My Jersey design part: ";
    var width = 1584, height = 2232;

    function signature(source) {
        var hash = 2166136261;
        for (var i = 0; i < source.length; i++) {
            hash ^= source.charCodeAt(i);
            hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
        }
        return hash >>> 0;
    }

    function loadEPS() {
        var file = File.openDialog("Choose a Front or Back EPS from this Master ZIP");
        if (!file) return null;
        if (file.length <= 0 || file.length >= 10000000) throw new Error("Choose an EPS from this production package.");
        file.encoding = "BINARY";
        if (!file.open("r")) throw new Error("The EPS could not be opened.");
        var source;
        try { source = file.read(); } finally { file.close(); }
        var digest = signature(source);
        for (var i = 0; i < panels.length; i++) {
            if (panels[i].bytes === source.length && panels[i].signature === digest) {
                return { source: source, plan: panels[i] };
            }
        }
        throw new Error("This EPS belongs to a different job. Choose an EPS supplied with this handoff.");
    }

    function drawRing(parent, points, color, evenodd) {
        var first = points[0], last = points[points.length - 1];
        if (points.length > 2 && first[0] === last[0] && first[1] === last[1]) {
            first[2] = last[2]; first[3] = last[3];
            points.pop();
        }
        var path = parent.pathItems.add(), anchors = [], i;
        for (i = 0; i < points.length; i++) anchors.push([points[i][0], points[i][1]]);
        path.setEntirePath(anchors);
        for (i = 0; i < points.length; i++) {
            var p = points[i], point = path.pathPoints[i];
            if (p[2] !== p[0] || p[3] !== p[1]) point.leftDirection = [p[2], p[3]];
            if (p[4] !== p[0] || p[5] !== p[1]) point.rightDirection = [p[4], p[5]];
        }
        path.closed = true;
        path.stroked = false;
        path.filled = true;
        path.evenodd = evenodd;
        path.fillColor = color;
        return path;
    }

    function drawFill(group, rings, ink, evenodd) {
        var color = new CMYKColor();
        color.cyan = ink[0] * 100; color.magenta = ink[1] * 100;
        color.yellow = ink[2] * 100; color.black = ink[3] * 100;
        if (rings.length === 1) {
            drawRing(group, rings[0], color, evenodd).zOrder(ZOrderMethod.BRINGTOFRONT);
        } else {
            var compound = group.compoundPathItems.add();
            for (var i = 0; i < rings.length; i++) drawRing(compound, rings[i], color, evenodd);
            compound.zOrder(ZOrderMethod.BRINGTOFRONT);
        }
    }

    function isArtboard(rings, left, bottom) {
        if (rings.length !== 1 || rings[0].length !== 4) return false;
        var seen = {}, points = rings[0];
        for (var i = 0; i < points.length; i++) {
            var p = points[i], next = points[(i + 1) % points.length];
            var x = p[0] - left, y = p[1] - bottom;
            if ((x !== 0 && x !== width) || (y !== 0 && y !== height) ||
                    p[2] !== p[0] || p[3] !== p[1] || p[4] !== p[0] || p[5] !== p[1] ||
                    (p[0] !== next[0] && p[1] !== next[1])) return false;
            seen[x + "," + y] = true;
        }
        return seen["0,0"] && seen[width + ",0"] && seen["0," + height] && seen[width + "," + height];
    }

    function importPanel(input) {
        var doc = app.documents.add(DocumentColorSpace.CMYK, width, height);
        try {
            var artboard = doc.artboards[0].artboardRect, left = artboard[0], bottom = artboard[3];
            var layer = doc.layers[0];
            layer.name = "My Jersey body artwork";
            var plan = input.plan, containers = [], counts = [], i;
            for (i = 0; i < plan.groups.length; i++) {
                var part = plan.groups[i], group = layer.groupItems.add();
                counts[part] = (counts[part] || 0) + 1;
                group.name = plan.parts[part] + (counts[part] > 1 ? " (" + counts[part] + ")" : "");
                group.note = prefix + plan.parts[part];
                group.zOrder(ZOrderMethod.BRINGTOFRONT);
                containers.push(group);
            }
            var lines = input.source.split(/\r?\n/), sx = 1, sy = 1, tx = left, ty = bottom;
            var states = [], rings = [], ring, ink, filled = 0;
            for (i = 0; i < lines.length; i++) {
                var line = lines[i].replace(/^\s+|\s+$/g, "");
                if (!line || line.charAt(0) === "%") continue;
                var terms = line.split(/\s+/), op = terms.pop();
                switch (op) {
                case "save": case "gsave": states.push([sx, sy, tx, ty, ink]); break;
                case "restore": case "grestore":
                    var state = states.pop();
                    sx = state[0]; sy = state[1]; tx = state[2]; ty = state[3]; ink = state[4];
                    break;
                case "translate": tx += Number(terms[0]) * sx; ty += Number(terms[1]) * sy; break;
                case "scale": sx *= Number(terms[0]); sy *= Number(terms[1]); break;
                case "newpath": rings = []; break;
                case "setcmykcolor": ink = [Number(terms[0]), Number(terms[1]), Number(terms[2]), Number(terms[3])]; break;
                case "moveto": case "lineto": case "curveto":
                    var index = terms.length - 2;
                    var x = Number(terms[index]) * sx + tx, y = Number(terms[index + 1]) * sy + ty;
                    var node = [x, y, x, y, x, y];
                    if (op === "moveto") { ring = []; rings.push(ring); }
                    if (op === "curveto") {
                        var previous = ring[ring.length - 1];
                        previous[4] = Number(terms[0]) * sx + tx; previous[5] = Number(terms[1]) * sy + ty;
                        node[2] = Number(terms[2]) * sx + tx; node[3] = Number(terms[3]) * sy + ty;
                    }
                    ring.push(node);
                    break;
                case "closepath": case "showpage": break;
                case "clip":
                    if (!isArtboard(rings, left, bottom)) throw new Error("The selected EPS contains an unsupported clipping path.");
                    rings = [];
                    break;
                case "fill": case "eofill":
                    if (filled >= plan.assignments.length) throw new Error("The design part data does not match the EPS.");
                    drawFill(containers[plan.assignments[filled++]], rings, ink, op === "eofill");
                    rings = [];
                    break;
                default: throw new Error("An unsupported EPS drawing command was found.");
                }
            }
            if (filled !== plan.assignments.length) throw new Error("The design part data does not match the EPS.");
            return doc;
        } catch (error) {
            doc.close(SaveOptions.DONOTSAVECHANGES);
            throw error;
        }
    }

    function selectPart(doc) {
        var groups = doc.groupItems, items = {}, names = [], index;
        for (index = 0; index < groups.length; index++) {
            var group = groups[index], note = group.note;
            if (!note || note.indexOf(prefix) !== 0) continue;
            var label = note.substring(prefix.length);
            if (!items["_" + label]) { names.push(label); items["_" + label] = []; }
            items["_" + label].push(group);
        }
        if (!names.length) return "open";
        names.sort();
        var dialog = new Window("dialog", "My Jersey design parts");
        dialog.add("statictext", undefined, "Select every group belonging to one design part.");
        var menu = dialog.add("dropdownlist", undefined, names);
        menu.selection = 0;
        var buttons = dialog.add("group");
        buttons.add("button", undefined, "Select", { name: "ok" });
        buttons.add("button", undefined, "Close", { name: "cancel" });
        buttons.add("button", undefined, "Open another EPS").onClick = function () { dialog.close(3); };
        var action = dialog.show();
        if (action === 3) return "open";
        if (action === 1) {
            var active = items["_" + menu.selection.text];
            doc.selection = null;
            for (index = 0; index < active.length; index++) active[index].selected = true;
        }
        return "done";
    }

    var coordinates = app.coordinateSystem;
    try {
        if (app.documents.length && selectPart(app.activeDocument) !== "open") return;
        var panel = loadEPS();
        if (!panel) return;
        app.coordinateSystem = CoordinateSystem.DOCUMENTCOORDINATESYSTEM;
        var imported = importPanel(panel);
        app.redraw();
        selectPart(imported);
    } catch (error) {
        alert("My Jersey Illustrator handoff\n\n" + error.message);
    } finally {
        app.coordinateSystem = coordinates;
    }
}());
