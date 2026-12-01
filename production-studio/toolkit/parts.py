"""Convert a visual part map into ownership masks on the trace sampling grid."""
import json
import re

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

from geometry import PAD, SAMPLES

BACKGROUND = "Background and shared pattern"
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 &/_-]{0,47}\Z")


def ring(points, width, height):
    if not isinstance(points, list) or not 3 <= len(points) <= 96:
        raise ValueError("A design outline needs 3 to 96 points")
    result = []
    for point in points:
        if not isinstance(point, list) or len(point) != 2 or not all(
            type(v) in (int, float) and 0 <= v <= 1000 for v in point
        ):
            raise ValueError("A design point is outside the artwork")
        result.append((round(point[0] * (width - 1) / 1000), round(point[1] * (height - 1) / 1000)))
    if len(set(result)) < 3:
        raise ValueError("A design outline was degenerate")
    return result


def load_parts(path):
    if path.stat().st_size > 78_000:
        raise ValueError("The design part map is too large")
    plan = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(plan, dict) or set(plan) != {"front", "back"}:
        raise ValueError("The design part map needs both body panels")
    for panel in plan.values():
        if not isinstance(panel, list) or len(panel) > 12:
            raise ValueError("The design part map exceeds 12 parts per panel")
        names = {BACKGROUND.casefold()}
        for item in panel:
            if not isinstance(item, dict) or set(item) != {"name", "shapes"}:
                raise ValueError("A design part requires a name and silhouettes")
            name = item["name"]
            if not isinstance(name, str) or not NAME.fullmatch(name) or name.casefold() in names:
                raise ValueError("Design part names must be valid and unique")
            names.add(name.casefold())
            shapes = item["shapes"]
            if not isinstance(shapes, list) or not 1 <= len(shapes) <= 20:
                raise ValueError("A design part needs 1 to 20 silhouettes")
            for shape in shapes:
                if not isinstance(shape, dict) or set(shape) != {"outline", "holes"}:
                    raise ValueError("A silhouette requires an outline and its holes")
                holes = shape["holes"]
                if not isinstance(holes, list) or len(holes) > 12:
                    raise ValueError("A design outline exceeds 12 holes")
                ring(shape["outline"], 1001, 1001)
                for cutout in holes:
                    ring(cutout, 1001, 1001)
    return plan


def refine_mask(mask, rgb):
    """Adjust a narrow boundary band using the original colors on both sides."""
    inside = ndi.distance_transform_edt(mask)
    depth = max(2., min(7., float(inside.max()) * .33))
    outside = ndi.distance_transform_edt(~mask)
    uncertain = (inside <= depth) & (outside <= depth)
    ys, xs = np.nonzero(uncertain)
    if not len(ys) or not np.any(inside > depth) or not np.any(outside > depth):
        return mask
    observations = rgb[ys, xs]
    scores = []
    for dist in (inside, outside):
        nearest = ndi.distance_transform_edt(dist <= depth, return_distances=False, return_indices=True)
        samples = rgb[nearest[0, ys, xs], nearest[1, ys, xs]]
        scores.append(np.mean((observations - samples) ** 2, axis=1))
    # A weak or ambiguous edge keeps its original position. Strong local
    # color boundaries can move the contour within the permitted band.
    score = (scores[1] - scores[0]) + 25 * (inside[ys, xs] - outside[ys, xs]) / depth
    field = np.where(mask, 32, -32).astype(np.float32)
    field[ys, xs] = np.clip(score, -32, 32)
    result = ndi.gaussian_filter(field, .65) >= 0
    return np.where(uncertain, result, mask)


def ownership_map(master, plan):
    w, h = master.size
    rgb = ndi.gaussian_filter(np.asarray(master, dtype=np.float32), (.85, .85, 0))
    occupied = np.zeros((h, w), dtype=np.uint8)
    names = [BACKGROUND]
    for part in plan:
        selection = np.zeros_like(occupied, dtype=bool)
        for shape in part["shapes"]:
            border = ring(shape["outline"], w, h)
            x0 = max(0, min(x for x, _ in border) - 10)
            x1 = min(w, max(x for x, _ in border) + 11)
            y0 = max(0, min(y for _, y in border) - 10)
            y1 = min(h, max(y for _, y in border) + 11)
            region = Image.new("1", (x1-x0, y1-y0))
            draw = ImageDraw.Draw(region)
            draw.polygon([(x-x0, y-y0) for x, y in border], fill=1)
            for hole in shape["holes"]:
                draw.polygon([(x-x0, y-y0) for x, y in ring(hole, w, h)], fill=0)
            mask = np.asarray(region, dtype=bool)
            selection[y0:y1, x0:x1] |= refine_mask(mask, rgb[y0:y1, x0:x1])
        available = selection & (occupied == 0)
        if np.count_nonzero(available) < max(24, np.count_nonzero(selection) * .15):
            raise ValueError(f"The {part['name']} group did not have enough distinct artwork")
        occupied[available] = len(names)
        names.append(part["name"])
    if np.count_nonzero(occupied == 0) < w*h*.02:
        raise ValueError("The mapped parts left no reference area for the background")
    return names, occupied


def trace_ownership(ownership):
    expanded = np.repeat(np.repeat(ownership, SAMPLES, axis=0), SAMPLES, axis=1)
    return np.pad(expanded, ((0, 0), (PAD*SAMPLES, PAD*SAMPLES)), mode="edge")


def backdrop(master, ownership, labels, palette):
    """Extend the neighboring background colors beneath movable graphics."""
    if not np.any(ownership):
        return labels
    h, w = ownership.shape
    # Fit low-frequency color only in concealed areas. Observed labels remain
    # exact outside the visible graphic outlines.
    known = (ownership == 0).astype(np.float32)
    coarse_size = max(4, w//10), max(4, h//10)

    def reduce(channel):
        return np.asarray(Image.fromarray(channel).resize(coarse_size, Image.Resampling.BOX))

    confidence = reduce(known)
    visible = confidence > .45
    weight = np.maximum(confidence, .002)
    anchors = np.stack([reduce(np.asarray(master, dtype=np.float32)[..., i] * known) / weight
                        for i in range(3)], axis=-1)
    _, nearest = ndi.distance_transform_edt(~visible, return_indices=True)
    field = anchors[tuple(nearest)]
    for _ in range(200):
        field = np.where(visible[..., None], anchors, ndi.uniform_filter(field, (3, 3, 1), mode="nearest"))
    rgb = np.stack([np.asarray(Image.fromarray(channel).resize((w, h), Image.Resampling.BILINEAR))
                    for channel in np.moveaxis(field, -1, 0)], axis=-1)
    concealed = ownership > 0
    fill = np.zeros_like(ownership, dtype=labels.dtype)
    fill[concealed] = cKDTree(palette).query(rgb[concealed], workers=2)[1]
    masked = trace_ownership(ownership) > 0
    return np.where(masked, trace_ownership(fill), labels)
