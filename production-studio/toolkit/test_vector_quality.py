"""Run with python -m unittest test_vector_quality in the Studio toolkit."""
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

import production
from geometry import trace_local
from partition import limit


class VectorQuality(unittest.TestCase):
    def test_thin_stripe_off_sampling_grid(self):
        image = Image.new("RGB", (48, 48), "black")
        image.paste((255, 20, 60), (7, 0, 8, 48))
        with patch.object(production, "WIDTH", 48), patch.object(production, "HEIGHT", 48):
            labels, _, _, ink = production.prepare_colors(image, 104)
        self.assertEqual(len(np.unique(labels)), 2)
        self.assertIn([255, 20, 60], ink.tolist())

    def test_curved_highlight(self):
        y, x = np.mgrid[:160, :320]
        band = np.abs(y - (80 + 38 * np.sin(x / 65))) < 6
        shapes = trace_local(band, 1, .92, .14, 0)
        self.assertTrue(any(op[0] == "C" for shape in shapes for ring in shape for op in ring))

    def test_partition_keeps_uncut_cubics_and_holes(self):
        outer = [("M", 0, 0), ("L", 1000, 0), ("L", 1000, 500), ("L", 0, 500), ("Z",)]
        holes = []
        for i in range(360):
            x, y = 10 + i % 40 * 25, 20 + i // 40 * 50
            holes.append([("M", x, y), ("C", x, y+8, x+8, y+8, x+8, y),
                          ("L", x+4, y-3), ("Z",)])
        pieces = limit([outer, *holes])
        self.assertGreater(len(pieces), 1)
        self.assertTrue(all(sum(map(len, part)) <= 1380 for part in pieces))
        self.assertEqual(sum(len(part)-1 for part in pieces), len(holes))
        self.assertEqual(sum(op[0] == "C" for part in pieces for ring in part for op in ring), 360)

    def test_reject_degraded_overflow_and_nonfinite(self):
        production.verify_fidelity({"ssim": .99}, True)
        for score, reduced in [(.91, True), (.72, False), (float("nan"), False)]:
            with self.assertRaises(ValueError):
                production.verify_fidelity({"ssim": score}, reduced)
