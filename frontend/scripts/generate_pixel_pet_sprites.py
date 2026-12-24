#!/usr/bin/env python3
"""
EchoMate Phase 1 Native 1x1 (64x64) Pixel Pet Sprite Sheet Generator.

Generates crisp, Hue-Shifted, Sel-Out 1x1 pixel art sprite sheets (832x64, 13 cells x 64x64)
for:
  - frontend/src/renderer/src/assets/pixel-pets/cat.png
  - frontend/src/renderer/src/assets/pixel-pets/dog.png
  - frontend/src/renderer/src/assets/pixel-pets/slime.png

All sprites use modular head-attachment design: dynamic ears (cat/dog), bean brows & nose (dog),
crown & internal core (slime), and facial expressions (eyes/cheeks/brows/mouth) are rendered at
runtime by pixelPetExpressionPrimitives.ts in native 1x1 grid coordinates.
"""

from __future__ import annotations

import math
import os
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

from PIL import Image

RGBA = Tuple[int, int, int, int]
CELL = 64
FRAMES: Tuple[str, ...] = (
    "normal_0",
    "normal_1",
    "happy_0",
    "happy_1",
    "sad",
    "angry",
    "disappointed",
    "thinking",
    "special_0",
    "special_1",
    "sleep",
    "action_0",
    "action_1",
)


def hex_rgba(h: str, alpha: int = 255) -> RGBA:
    s = h.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), alpha)


class PixelCanvas:
    """Integer-exact 64x64 RGBA pixel buffer with crisp pixel-art primitives."""

    def __init__(self, width: int = CELL, height: int = CELL) -> None:
        self.w = width
        self.h = height
        self.px: List[List[RGBA]] = [[(0, 0, 0, 0) for _ in range(width)] for _ in range(height)]

    def in_bounds(self, x: int, y: int) -> bool:
        return 0 <= x < self.w and 0 <= y < self.h

    def get(self, x: int, y: int) -> RGBA:
        if not self.in_bounds(x, y):
            return (0, 0, 0, 0)
        return self.px[y][x]

    def set(self, x: int, y: int, color: RGBA) -> None:
        if self.in_bounds(x, y):
            self.px[y][x] = color

    def rect(self, x: int, y: int, w: int, h: int, color: RGBA) -> None:
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                self.set(xx, yy, color)

    def superellipse(
        self,
        cx: float,
        cy: float,
        rx: float,
        ry: float,
        color: RGBA,
        power: float = 2.0,
        predicate: Optional[Callable[[int, int], bool]] = None,
    ) -> None:
        x0 = max(0, int(math.floor(cx - rx - 1)))
        x1 = min(self.w - 1, int(math.ceil(cx + rx + 1)))
        y0 = max(0, int(math.floor(cy - ry - 1)))
        y1 = min(self.h - 1, int(math.ceil(cy + ry + 1)))
        for y in range(y0, y1 + 1):
            dy = abs((y + 0.5 - cy) / ry)
            for x in range(x0, x1 + 1):
                dx = abs((x + 0.5 - cx) / rx)
                if dx**power + dy**power <= 1.0:
                    if predicate is None or predicate(x, y):
                        self.set(x, y, color)

    def capsule(
        self,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        radius: float,
        color: RGBA,
    ) -> None:
        min_x = max(0, int(math.floor(min(x0, x1) - radius - 1)))
        max_x = min(self.w - 1, int(math.ceil(max(x0, x1) + radius + 1)))
        min_y = max(0, int(math.floor(min(y0, y1) - radius - 1)))
        max_y = min(self.h - 1, int(math.ceil(max(y0, y1) + radius + 1)))
        vx = x1 - x0
        vy = y1 - y0
        len_sq = vx * vx + vy * vy
        for y in range(min_y, max_y + 1):
            py = y + 0.5
            for x in range(min_x, max_x + 1):
                px = x + 0.5
                if len_sq <= 1e-6:
                    dist_sq = (px - x0) ** 2 + (py - y0) ** 2
                else:
                    t = max(0.0, min(1.0, ((px - x0) * vx + (py - y0) * vy) / len_sq))
                    proj_x = x0 + t * vx
                    proj_y = y0 + t * vy
                    dist_sq = (px - proj_x) ** 2 + (py - proj_y) ** 2
                if dist_sq <= radius * radius:
                    self.set(x, y, color)

    def poly_tube(
        self,
        points: Sequence[Tuple[float, float, float]],
        color: RGBA,
    ) -> None:
        """Draws a smooth variable-radius pixel ribbon through (x, y, r) control nodes."""
        if len(points) == 1:
            x, y, r = points[0]
            self.superellipse(x, y, r, r, color)
            return
        for i in range(len(points) - 1):
            x0, y0, r0 = points[i]
            x1, y1, r1 = points[i + 1]
            steps = max(4, int(math.hypot(x1 - x0, y1 - y0) * 3))
            for s in range(steps + 1):
                t = s / steps
                x = x0 + (x1 - x0) * t
                y = y0 + (y1 - y0) * t
                r = r0 + (r1 - r0) * t
                self.superellipse(x, y, r, r, color)

    def mask(self) -> List[List[bool]]:
        return [[self.px[y][x][3] > 0 for x in range(self.w)] for y in range(self.h)]

    def apply_sel_out(
        self,
        deep_outline: RGBA,
        mid_outline: RGBA,
        color_resolver: Optional[Callable[[int, int, RGBA, bool, bool], RGBA]] = None,
    ) -> None:
        """
        Adds a crisp 1px 4-connected Selective Outline around all non-transparent pixels.
        Upper/left lit borders receive mid_outline; lower/right borders receive deep_outline.
        """
        m = self.mask()
        border_pixels: List[Tuple[int, int, RGBA]] = []
        for y in range(self.h):
            for x in range(self.w):
                if m[y][x]:
                    continue
                neighbors: List[Tuple[int, int, RGBA]] = []
                for dx, dy in ((0, -1), (0, 1), (-1, 0), (1, 0)):
                    nx, ny = x + dx, y + dy
                    if self.in_bounds(nx, ny) and m[ny][nx]:
                        neighbors.append((dx, dy, self.px[ny][nx]))
                if not neighbors:
                    continue
                has_below = any(dy == 1 for _, dy, _ in neighbors)
                has_above = any(dy == -1 for _, dy, _ in neighbors)
                has_right = any(dx == 1 for dx, _, _ in neighbors)
                is_lit = (has_below and not has_above) or (has_right and not has_above)
                sample_color = neighbors[0][2]
                if color_resolver is not None:
                    col = color_resolver(x, y, sample_color, is_lit, has_above)
                else:
                    col = mid_outline if is_lit else deep_outline
                border_pixels.append((x, y, col))

        for x, y, col in border_pixels:
            self.set(x, y, col)

    def to_image(self) -> Image.Image:
        img = Image.new("RGBA", (self.w, self.h), (0, 0, 0, 0))
        data = img.load()
        for y in range(self.h):
            for x in range(self.w):
                data[x, y] = self.px[y][x]
        return img


# =============================================================================
# 1. PIXEL CAT (Calico Mochi Cat with Red Ribbon & Golden Bell)
# =============================================================================

CAT_PAL = {
    "out_deep": hex_rgba("#35212B"),
    "out_mid": hex_rgba("#593944"),
    "out_orange": hex_rgba("#7C3F27"),
    "out_red": hex_rgba("#781D34"),
    "cream_hi": hex_rgba("#FFFDF9"),
    "cream": hex_rgba("#FFF7EC"),
    "cream_sh": hex_rgba("#F1DEC9"),
    "cream_dp": hex_rgba("#DEC2B2"),
    "angry_hi": hex_rgba("#FFF8FA"),
    "angry_base": hex_rgba("#FFF0F4"),
    "angry_sh": hex_rgba("#F4CBD6"),
    "angry_dp": hex_rgba("#E0AAB9"),
    "orange_hi": hex_rgba("#FFC178"),
    "orange": hex_rgba("#F5A252"),
    "orange_sh": hex_rgba("#D67736"),
    "brown_hi": hex_rgba("#A67565"),
    "brown": hex_rgba("#7D5247"),
    "brown_sh": hex_rgba("#5B3833"),
    "rib_hi": hex_rgba("#FF9FB1"),
    "rib": hex_rgba("#EE5B75"),
    "rib_sh": hex_rgba("#BF344F"),
    "rib_dp": hex_rgba("#8C1E36"),
    "bell_hi": hex_rgba("#FFF7BA"),
    "bell": hex_rgba("#FFD24C"),
    "bell_sh": hex_rgba("#D89322"),
    "bell_slit": hex_rgba("#784517"),
    "nose": hex_rgba("#F389A4"),
    "nose_hi": hex_rgba("#FFC8D7"),
    "paw_pink": hex_rgba("#FFA3BA"),
    "paw_line": hex_rgba("#B58E86"),
}


def draw_cat_tail(
    c: PixelCanvas,
    pts: Sequence[Tuple[float, float, float]],
    base_col: RGBA,
    shade_col: RGBA,
    orange_tip: bool = True,
    spiky: bool = False,
) -> None:
    tail_buf = PixelCanvas()
    tail_buf.poly_tube(pts, base_col)
    if spiky:
        # Organic puffed bottle-brush tail tufts
        for idx, (tx, ty, tr) in enumerate(pts[1:]):
            ix, iy = int(round(tx)), int(round(ty))
            if idx == 0:
                tail_buf.capsule(ix, iy, ix + 4, iy + 1, 1.1, base_col)
            elif idx == 1:
                tail_buf.capsule(ix, iy, ix + 4, iy - 1, 1.2, base_col)
                tail_buf.capsule(ix, iy, ix - 3, iy - 2, 1.1, base_col)
            else:
                tail_buf.capsule(ix, iy, ix + 3, iy - 2, 1.1, base_col)

    tip_x, tip_y, _ = pts[-1]
    for y in range(CELL):
        for x in range(CELL):
            if tail_buf.get(x, y)[3] == 0:
                continue
            below_empty = tail_buf.get(x, y + 1)[3] == 0
            right_empty = tail_buf.get(x + 1, y)[3] == 0
            if orange_tip and math.hypot(x - tip_x, y - tip_y) <= 4.3:
                col = CAT_PAL["orange_sh"] if below_empty else CAT_PAL["orange"]
                if math.hypot(x - (tip_x - 1), y - (tip_y - 1)) <= 1.8:
                    col = CAT_PAL["orange_hi"]
                tail_buf.set(x, y, col)
            elif below_empty or right_empty:
                tail_buf.set(x, y, shade_col)

    def tail_sel_out(x: int, y: int, sample: RGBA, is_lit: bool, has_above: bool) -> RGBA:
        if sample in (CAT_PAL["orange"], CAT_PAL["orange_hi"], CAT_PAL["orange_sh"]) and is_lit:
            return CAT_PAL["out_orange"]
        return CAT_PAL["out_mid"] if is_lit else CAT_PAL["out_deep"]

    tail_buf.apply_sel_out(CAT_PAL["out_deep"], CAT_PAL["out_mid"], tail_sel_out)
    for y in range(CELL):
        for x in range(CELL):
            col = tail_buf.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)


def draw_cat_bell(c: PixelCanvas, cx: int, cy: int) -> None:
    """Draws a crisp 1x1 5x5 golden bell with metallic shine and dark sound slit."""
    out = CAT_PAL["out_deep"]
    for dx in (-2, -1, 0, 1, 2):
        for dy in (-2, -1, 0, 1, 2):
            if abs(dx) == 2 and abs(dy) == 2:
                continue
            if abs(dx) == 2 or abs(dy) == 2:
                c.set(cx + dx, cy + dy, out)
            else:
                c.set(cx + dx, cy + dy, CAT_PAL["bell"])
    c.set(cx - 1, cy - 1, CAT_PAL["bell_hi"])
    c.set(cx, cy - 1, CAT_PAL["bell_hi"])
    c.set(cx + 1, cy + 1, CAT_PAL["bell_sh"])
    c.set(cx - 1, cy + 1, CAT_PAL["bell_sh"])
    c.set(cx, cy + 1, CAT_PAL["bell_slit"])
    c.set(cx, cy, CAT_PAL["bell_slit"])


def draw_cat_frame(frame: str) -> PixelCanvas:
    if frame == "action_0":
        return draw_cat_back_frame()
    if frame == "sleep":
        return draw_cat_sleep_loaf()
    if frame == "action_1":
        return draw_cat_crouch_frame()

    c = PixelCanvas()
    is_angry = frame == "angry"
    base_hi = CAT_PAL["angry_hi"] if is_angry else CAT_PAL["cream_hi"]
    base = CAT_PAL["angry_base"] if is_angry else CAT_PAL["cream"]
    base_sh = CAT_PAL["angry_sh"] if is_angry else CAT_PAL["cream_sh"]
    base_dp = CAT_PAL["angry_dp"] if is_angry else CAT_PAL["cream_dp"]

    x_shift = 2 if frame == "thinking" else 0
    y_shift = (
        -2
        if frame in ("happy_1", "special_1")
        else 2
        if frame in ("disappointed", "sad")
        else 0
    )
    cx = 32 + x_shift
    head_top = 16 + y_shift
    bottom_y = 60 + (2 if frame == "disappointed" else (-2 if frame in ("happy_1", "special_1") else 0))

    # 1. Tail behind torso
    tail_map: Dict[str, Tuple[List[Tuple[float, float, float]], bool]] = {
        "normal_0": ([(44, 52, 2.5), (50, 48, 2.5), (53, 42, 2.6), (54, 36, 2.8)], False),
        "normal_1": ([(44, 52, 2.5), (51, 47, 2.5), (55, 40, 2.6), (56, 33, 2.7)], False),
        "happy_0": ([(44, 51, 2.5), (51, 44, 2.6), (54, 35, 2.7), (52, 28, 2.7)], False),
        "happy_1": ([(44, 49, 2.4), (51, 42, 2.5), (55, 34, 2.6), (54, 27, 2.6)], False),
        "sad": ([(43, 55, 2.4), (49, 57, 2.4), (54, 58, 2.3)], False),
        "angry": ([(45, 51, 2.9), (51, 43, 3.2), (53, 34, 3.3), (52, 26, 3.1)], True),
        "disappointed": ([(43, 57, 2.4), (49, 59, 2.4), (55, 60, 2.2)], False),
        "thinking": ([(45, 52, 2.4), (51, 47, 2.5), (53, 39, 2.5), (50, 34, 2.4)], False),
        "special_0": ([(44, 53, 2.5), (50, 52, 2.5), (54, 46, 2.5), (55, 40, 2.5)], False),
        "special_1": ([(45, 48, 2.4), (52, 43, 2.5), (56, 36, 2.5), (57, 30, 2.4)], False),
    }
    t_pts, t_spiky = tail_map[frame]
    draw_cat_tail(c, t_pts, base, base_sh, orange_tip=True, spiky=t_spiky)

    # 2. Body + head silhouette
    body = PixelCanvas()
    torso_rx = 14.5
    torso_ry = 11.5
    torso_cy = bottom_y - 10.5
    torso_cx = float(cx)

    if frame == "normal_1":
        torso_rx = 15.2
        torso_ry = 11.8
        torso_cy = bottom_y - 10.8
    elif frame == "happy_0":
        torso_rx = 14.2
        torso_ry = 12.2
        torso_cy = bottom_y - 11.4
    elif frame == "sad":
        torso_rx = 13.0
        torso_ry = 10.0
        torso_cy = bottom_y - 9.2
    elif frame == "angry":
        torso_rx = 16.4
        torso_ry = 12.0
        torso_cy = bottom_y - 11.0
    elif frame == "disappointed":
        torso_rx = 15.8
        torso_ry = 9.8
        torso_cy = bottom_y - 9.0
    elif frame == "special_0":
        torso_cx = cx - 0.8
        torso_rx = 14.6
        torso_ry = 11.4
    elif frame == "special_1":
        torso_rx = 14.0
        torso_ry = 11.8
        torso_cy = bottom_y - 10.8

    body.superellipse(
        torso_cx,
        torso_cy,
        torso_rx,
        torso_ry,
        base,
        power=2.6,
        predicate=lambda x, y: y <= bottom_y,
    )
    if frame in ("happy_1", "special_1"):
        body.superellipse(cx - 8, bottom_y - 1, 4.0, 2.8, base)
        body.superellipse(cx + 8, bottom_y - 1, 4.0, 2.8, base)
    else:
        haunch_w = int(round(torso_rx - 1))
        body.rect(int(round(torso_cx)) - haunch_w, bottom_y - 4, haunch_w * 2, 5, base)

    # Organic bristled fur tufts on angry frame (angled fluffy spikes on cheeks & shoulders)
    if is_angry:
        # Left & right puffed cheek tufts
        body.capsule(cx - 16, 30, cx - 20, 29, 1.3, base)
        body.capsule(cx - 16, 34, cx - 19, 35, 1.2, base)
        body.capsule(cx + 16, 30, cx + 20, 29, 1.3, base)
        body.capsule(cx + 16, 34, cx + 19, 35, 1.2, base)
        # Arched bristled shoulder fur
        body.capsule(cx - 14, 46, cx - 18, 45, 1.3, base)
        body.capsule(cx + 14, 46, cx + 18, 45, 1.3, base)

    # Soft plump mochi round head (smooth 1px curve, zero boxy cheek nub!)
    head_rx = 17.0 if not is_angry else 17.5
    head_ry = 12.0 if frame != "sad" else 11.6
    head_cy = head_top + 12.6
    if frame == "happy_0":
        head_rx = 17.4
    body.superellipse(float(cx), head_cy, head_rx, head_ry, base, power=2.35)

    # Hue-Shifted soft volume shading
    body_mask = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not body_mask[y][x]:
                continue
            if y in (head_top + 2, head_top + 3) and cx - 10 <= x <= cx + 6:
                body.set(x, y, base_hi)
            elif int(round(head_cy + head_ry - 3)) <= y <= int(round(head_cy + head_ry)):
                body.set(x, y, base_sh)
            elif y >= head_top + 24 and x >= cx + int(round(torso_rx)) - 4:
                body.set(x, y, base_sh)
            elif y >= bottom_y - 2:
                body.set(x, y, base_dp if y == bottom_y else base_sh)

    # Fluffy chest highlight on normal_1 / happy_0
    if frame in ("normal_1", "happy_0"):
        chest_y = head_top + 30
        body.superellipse(cx, chest_y + 1, 6.2, 4.0, base_hi)
        body.set(cx - 2, chest_y + 4, base_sh)
        body.set(cx + 2, chest_y + 4, base_sh)
        body.set(cx, chest_y + 5, base_sh)

    # Calico markings (strictly clear of eyes at lx=22..25, rx=38..41, ey=28..31 + yShift!)
    eye_y0 = 28 + y_shift
    rx0 = 38 + x_shift
    lx0 = 22 + x_shift

    for y in range(CELL):
        for x in range(CELL):
            if not body_mask[y][x]:
                continue
            dx_o = (x - (cx + 12.0)) / 9.5
            dy_o = (y - (head_top + 4.5)) / 10.5
            if dx_o * dx_o + dy_o * dy_o <= 1.0 and y <= head_top + 16:
                if not (rx0 - 1 <= x <= rx0 + 4 and eye_y0 - 1 <= y <= eye_y0 + 5):
                    col = CAT_PAL["orange"]
                    if y <= head_top + 4:
                        col = CAT_PAL["orange_hi"]
                    elif x >= cx + 14 or y >= head_top + 13:
                        col = CAT_PAL["orange_sh"]
                    body.set(x, y, col)

            dx_b = (x - (cx - 14.5)) / 5.5
            dy_b = (y - (head_top + 4.5)) / 7.2
            if dx_b * dx_b + dy_b * dy_b <= 1.0 and y <= head_top + 11:
                if not (lx0 - 1 <= x <= lx0 + 4 and eye_y0 - 1 <= y <= eye_y0 + 5):
                    col = CAT_PAL["brown_hi"] if y <= head_top + 4 else CAT_PAL["brown"]
                    if x <= cx - 15:
                        col = CAT_PAL["brown_sh"]
                    body.set(x, y, col)

            dx_f = (x - (cx + 9.5)) / 4.2
            dy_f = (y - (bottom_y - 8.0)) / 4.8
            if dx_f * dx_f + dy_f * dy_f <= 1.0 and y >= head_top + 28:
                body.set(x, y, CAT_PAL["orange_sh"] if x >= cx + 11 else CAT_PAL["orange"])

    # Tiny 1x1 pink nose
    nose_y = 33 + y_shift
    body.rect(cx - 1, nose_y, 3, 2, CAT_PAL["nose"])
    body.set(cx - 1, nose_y, CAT_PAL["nose_hi"])
    body.set(cx, nose_y + 1, CAT_PAL["nose"])

    # Red ribbon collar
    collar_y = head_top + 25 + (1 if frame == "sad" else 0)
    for x in range(cx - 13, cx + 14):
        if not body.in_bounds(x, collar_y) or not body_mask[collar_y][x]:
            continue
        curve = 1 if abs(x - cx) <= 6 else 0
        body.set(x, collar_y + curve - 1, CAT_PAL["rib_hi"])
        body.set(x, collar_y + curve, CAT_PAL["rib"])
        body.set(x, collar_y + curve + 1, CAT_PAL["rib_sh"])
        if body_mask[min(CELL - 1, collar_y + curve + 2)][x]:
            body.set(x, collar_y + curve + 2, CAT_PAL["rib_dp"] if abs(x - cx) <= 4 else base_sh)

    def body_sel_out(x: int, y: int, sample: RGBA, is_lit: bool, has_above: bool) -> RGBA:
        if sample in (CAT_PAL["orange"], CAT_PAL["orange_hi"], CAT_PAL["orange_sh"]) and is_lit:
            return CAT_PAL["out_orange"]
        if sample in (CAT_PAL["rib"], CAT_PAL["rib_hi"], CAT_PAL["rib_sh"]):
            return CAT_PAL["out_red"]
        return CAT_PAL["out_mid"] if is_lit else CAT_PAL["out_deep"]

    body.apply_sel_out(CAT_PAL["out_deep"], CAT_PAL["out_mid"], body_sel_out)
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    bell_x = cx + (1 if frame == "normal_1" else 0)
    bell_y = collar_y + (2 if frame != "happy_0" else 1)
    draw_cat_bell(c, bell_x, bell_y)

    draw_cat_front_paws(c, frame, cx, bottom_y, collar_y, base, base_sh, base_hi)
    return c


def draw_cat_front_paws(
    c: PixelCanvas,
    frame: str,
    cx: int,
    bottom_y: int,
    collar_y: int,
    base: RGBA,
    base_sh: RGBA,
    base_hi: RGBA,
) -> None:
    out = CAT_PAL["out_deep"]
    line = CAT_PAL["paw_line"]
    pink = CAT_PAL["paw_pink"]

    def draw_sitting_paw(px: int, py: int, w: int = 5, h: int = 7, lifted: bool = False) -> None:
        for yy in range(py, py + h):
            c.set(px - 1, yy, line if yy < py + h - 2 else out)
            c.set(px + w, yy, line if yy < py + h - 2 else out)
            for xx in range(px, px + w):
                c.set(xx, yy, base_sh if yy == py + h - 1 else base)
        c.set(px + w // 2, py + h - 2, line)
        c.set(px + w // 2, py + h - 1, line)
        if lifted:
            c.rect(px + 1, py + h - 3, 3, 2, pink)
            c.rect(px, py + h, w, 1, out)

    def draw_curled_paw_badge(px: int, py: int) -> None:
        pb = PixelCanvas()
        pb.superellipse(px + 2.5, py + 2.5, 3.0, 2.8, base_hi)
        pb.rect(px + 1, py + 2, 3, 2, pink)
        pb.set(px + 2, py + 1, pink)
        pb.apply_sel_out(out, line)
        for y in range(CELL):
            for x in range(CELL):
                col = pb.get(x, y)
                if col[3] > 0:
                    c.set(x, y, col)

    if frame == "normal_0":
        draw_sitting_paw(cx - 8, bottom_y - 7, 5, 7)
        draw_sitting_paw(cx + 3, bottom_y - 7, 5, 7)
    elif frame == "normal_1":
        draw_sitting_paw(cx - 8, bottom_y - 7, 5, 7)
        draw_sitting_paw(cx + 4, bottom_y - 9, 5, 7, lifted=True)
    elif frame == "happy_0":
        # Cute curled "lucky cat" front paws lifted happily near chest!
        draw_curled_paw_badge(cx - 9, collar_y + 5)
        draw_curled_paw_badge(cx + 4, collar_y + 5)
    elif frame == "happy_1":
        # Joyful raised airborne paws
        draw_curled_paw_badge(cx - 11, collar_y + 3)
        draw_curled_paw_badge(cx + 6, collar_y + 3)
    elif frame == "sad":
        draw_sitting_paw(cx - 5, bottom_y - 6, 4, 6)
        draw_sitting_paw(cx + 1, bottom_y - 6, 4, 6)
    elif frame == "angry":
        draw_sitting_paw(cx - 12, bottom_y - 8, 5, 8)
        draw_sitting_paw(cx + 7, bottom_y - 8, 5, 8)
    elif frame == "disappointed":
        draw_sitting_paw(cx - 10, bottom_y - 5, 6, 5)
        draw_sitting_paw(cx + 4, bottom_y - 5, 6, 5)
    elif frame == "thinking":
        # Left paw raised gracefully to chin/collar with smooth shoulder curve
        paw_buf = PixelCanvas()
        paw_buf.capsule(cx - 10, bottom_y - 7, cx - 7, collar_y + 2, 2.7, base)
        paw_buf.superellipse(cx - 6, collar_y + 1, 3.1, 2.8, base_hi)
        paw_buf.rect(cx - 7, collar_y + 1, 2, 2, pink)
        paw_buf.apply_sel_out(out, CAT_PAL["out_mid"])
        for y in range(CELL):
            for x in range(CELL):
                col = paw_buf.get(x, y)
                if col[3] > 0:
                    c.set(x, y, col)
        draw_sitting_paw(cx + 3, bottom_y - 7, 5, 7)
    elif frame == "special_0":
        # Grooming pose (OPT-CAT-P1): right paw lifted smoothly up next to cheek/mouth!
        paw_buf = PixelCanvas()
        paw_buf.capsule(cx + 10, bottom_y - 7, cx + 6, collar_y - 2, 2.8, base)
        paw_buf.superellipse(cx + 5, collar_y - 3, 3.4, 3.0, base_hi)
        paw_buf.rect(cx + 3, collar_y - 4, 3, 2, pink)
        paw_buf.set(cx + 4, collar_y - 2, pink)
        paw_buf.apply_sel_out(out, CAT_PAL["out_mid"])
        for y in range(CELL):
            for x in range(CELL):
                col = paw_buf.get(x, y)
                if col[3] > 0:
                    c.set(x, y, col)
        draw_sitting_paw(cx - 9, bottom_y - 8, 5, 8)
    elif frame == "special_1":
        # Mid-pounce pose: BOTH front paws reaching forward & outward ready to catch butterfly!
        paw_buf = PixelCanvas()
        paw_buf.capsule(cx - 10, collar_y + 7, cx - 17, collar_y + 2, 2.6, base)
        paw_buf.capsule(cx + 10, collar_y + 7, cx + 17, collar_y + 1, 2.6, base)
        paw_buf.superellipse(cx - 17, collar_y + 2, 2.8, 2.6, base_hi)
        paw_buf.superellipse(cx + 17, collar_y + 1, 2.8, 2.6, base_hi)
        paw_buf.rect(cx - 18, collar_y + 1, 2, 2, pink)
        paw_buf.rect(cx + 16, collar_y, 2, 2, pink)
        paw_buf.apply_sel_out(out, CAT_PAL["out_mid"])
        for y in range(CELL):
            for x in range(CELL):
                col = paw_buf.get(x, y)
                if col[3] > 0:
                    c.set(x, y, col)


def draw_cat_sleep_loaf() -> PixelCanvas:
    """Cell 10: Compact tucked-paw bread loaf sleep pose (yShift = +4, head_top = 20)."""
    c = PixelCanvas()
    base = CAT_PAL["cream"]
    base_hi = CAT_PAL["cream_hi"]
    base_sh = CAT_PAL["cream_sh"]
    base_dp = CAT_PAL["cream_dp"]

    draw_cat_tail(
        c,
        [(46, 56, 2.5), (53, 56, 2.6), (56, 51, 2.4), (54, 48, 2.2)],
        base,
        base_sh,
        orange_tip=True,
    )

    body = PixelCanvas()
    body.superellipse(32.0, 51.0, 19.5, 9.6, base, power=2.8, predicate=lambda x, y: y <= 60)
    body.superellipse(32.0, 32.5, 16.6, 11.6, base, power=2.35)

    bm = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y in (22, 23) and 22 <= x <= 38:
                body.set(x, y, base_hi)
            elif y >= 58:
                body.set(x, y, base_dp if y == 60 else base_sh)
            elif y >= 43 and x >= 44:
                body.set(x, y, base_sh)
            dx_o = (x - 43.0) / 9.0
            dy_o = (y - 24.5) / 9.5
            if dx_o * dx_o + dy_o * dy_o <= 1.0 and y <= 34:
                if not (37 <= x <= 42 and 31 <= y <= 36):
                    body.set(x, y, CAT_PAL["orange_hi"] if y <= 24 else CAT_PAL["orange"])
            dx_b = (x - 18.0) / 5.2
            dy_b = (y - 24.5) / 6.5
            if dx_b * dx_b + dy_b * dy_b <= 1.0 and y <= 31:
                if not (21 <= x <= 26 and 31 <= y <= 36):
                    body.set(x, y, CAT_PAL["brown"])
            dx_f = (x - 43.5) / 4.2
            dy_f = (y - 52.0) / 4.2
            if dx_f * dx_f + dy_f * dy_f <= 1.0 and y >= 46:
                body.set(x, y, CAT_PAL["orange"])

    body.rect(31, 37, 3, 2, CAT_PAL["nose"])
    body.set(31, 37, CAT_PAL["nose_hi"])

    for x in range(18, 46):
        if bm[44][x]:
            body.set(x, 43, CAT_PAL["rib_hi"])
            body.set(x, 44, CAT_PAL["rib"])
            body.set(x, 45, CAT_PAL["rib_sh"])

    for x in range(24, 40):
        if x in (24, 25, 38, 39):
            body.set(x, 57, base_dp)
        elif 26 <= x <= 37:
            body.set(x, 58, base_dp)

    body.apply_sel_out(CAT_PAL["out_deep"], CAT_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    draw_cat_bell(c, 32, 46)
    return c


def draw_cat_back_frame() -> PixelCanvas:
    """Cell 11: Back-turned aloof cat with mirrored calico patches & red ribbon bow (yShift=+2)."""
    c = PixelCanvas()
    base = CAT_PAL["cream"]
    base_hi = CAT_PAL["cream_hi"]
    base_sh = CAT_PAL["cream_sh"]
    base_dp = CAT_PAL["cream_dp"]

    draw_cat_tail(
        c,
        [(18, 53, 2.5), (11, 47, 2.5), (7, 40, 2.6), (6, 33, 2.7)],
        base,
        base_sh,
        orange_tip=True,
    )

    body = PixelCanvas()
    body.superellipse(32.0, 50.0, 14.8, 10.8, base, power=2.6, predicate=lambda x, y: y <= 60)
    body.rect(18, 56, 28, 5, base)
    body.superellipse(32.0, 30.5, 16.6, 11.6, base, power=2.35)

    bm = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y in (20, 21) and 23 <= x <= 40:
                body.set(x, y, base_hi)
            elif y >= 58:
                body.set(x, y, base_dp if y == 60 else base_sh)
            elif x <= 20 and y >= 43:
                body.set(x, y, base_sh)
            dx_o = (x - 21.0) / 9.2
            dy_o = (y - 23.0) / 10.2
            if dx_o * dx_o + dy_o * dy_o <= 1.0 and y <= 35:
                body.set(x, y, CAT_PAL["orange_hi"] if y <= 22 else CAT_PAL["orange"])
            dx_b = (x - 45.0) / 5.5
            dy_b = (y - 24.0) / 7.5
            if dx_b * dx_b + dy_b * dy_b <= 1.0 and y <= 33:
                body.set(x, y, CAT_PAL["brown"])
            if math.hypot((x - 22.0) / 4.0, (y - 51.0) / 4.8) <= 1.0:
                body.set(x, y, CAT_PAL["orange"])
            if math.hypot((x - 42.5) / 3.4, (y - 52.0) / 4.6) <= 1.0:
                body.set(x, y, CAT_PAL["brown"])

    for x in range(19, 45):
        if bm[43][x]:
            body.set(x, 42, CAT_PAL["rib_hi"])
            body.set(x, 43, CAT_PAL["rib"])
            body.set(x, 44, CAT_PAL["rib_sh"])

    body.apply_sel_out(CAT_PAL["out_deep"], CAT_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    bow = PixelCanvas()
    bow.superellipse(26.5, 44.0, 4.2, 2.8, CAT_PAL["rib"])
    bow.superellipse(37.5, 44.0, 4.2, 2.8, CAT_PAL["rib"])
    bow.rect(25, 43, 3, 1, CAT_PAL["rib_hi"])
    bow.rect(36, 43, 3, 1, CAT_PAL["rib_hi"])
    bow.rect(25, 45, 3, 1, CAT_PAL["rib_sh"])
    bow.rect(36, 45, 3, 1, CAT_PAL["rib_sh"])
    bow.capsule(30, 45, 27, 49, 1.3, CAT_PAL["rib_sh"])
    bow.capsule(34, 45, 37, 49, 1.3, CAT_PAL["rib_sh"])
    bow.rect(30, 42, 4, 4, CAT_PAL["rib"])
    bow.rect(31, 42, 2, 1, CAT_PAL["rib_hi"])
    bow.rect(30, 45, 4, 1, CAT_PAL["rib_dp"])
    bow.apply_sel_out(CAT_PAL["out_deep"], CAT_PAL["out_red"])
    for y in range(CELL):
        for x in range(CELL):
            col = bow.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    return c


def draw_cat_crouch_frame() -> PixelCanvas:
    """
    Cell 12: Low athletic 4-paw crouch / stalking / air-righting stance (yShift = +4, head_top = 20).
    Strictly kept inside x=9..56 so catHardClamped.offsetX preserves +1 counter-brace!
    """
    c = PixelCanvas()
    base = CAT_PAL["cream"]
    base_hi = CAT_PAL["cream_hi"]
    base_sh = CAT_PAL["cream_sh"]
    base_dp = CAT_PAL["cream_dp"]

    draw_cat_tail(
        c,
        [(46, 54, 2.4), (51, 51, 2.4), (53, 45, 2.4), (54, 40, 2.3)],
        base,
        base_sh,
        orange_tip=True,
    )

    body = PixelCanvas()
    body.superellipse(32.0, 52.0, 17.0, 8.8, base, power=2.5, predicate=lambda x, y: y <= 60)
    body.capsule(22, 54, 13, 58, 3.0, base)
    body.capsule(42, 54, 50, 58, 3.0, base)
    body.rect(11, 57, 41, 4, base)
    body.superellipse(32.0, 32.5, 16.6, 11.4, base, power=2.35)

    bm = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y in (22, 23) and 22 <= x <= 38:
                body.set(x, y, base_hi)
            elif y >= 58:
                body.set(x, y, base_dp if y == 60 else base_sh)
            dx_o = (x - 43.0) / 9.0
            dy_o = (y - 24.5) / 9.5
            if dx_o * dx_o + dy_o * dy_o <= 1.0 and y <= 34:
                if not (37 <= x <= 42 and 31 <= y <= 36):
                    body.set(x, y, CAT_PAL["orange_hi"] if y <= 24 else CAT_PAL["orange"])
            dx_b = (x - 18.0) / 5.2
            dy_b = (y - 24.5) / 6.5
            if dx_b * dx_b + dy_b * dy_b <= 1.0 and y <= 31:
                if not (21 <= x <= 26 and 31 <= y <= 36):
                    body.set(x, y, CAT_PAL["brown"])
            if math.hypot((x - 45.0) / 3.8, (y - 51.0) / 3.8) <= 1.0 and y >= 46:
                body.set(x, y, CAT_PAL["orange"])

    body.rect(31, 37, 3, 2, CAT_PAL["nose"])
    body.set(31, 37, CAT_PAL["nose_hi"])

    for x in range(18, 46):
        if bm[44][x]:
            body.set(x, 43, CAT_PAL["rib_hi"])
            body.set(x, 44, CAT_PAL["rib"])
            body.set(x, 45, CAT_PAL["rib_sh"])

    for y in range(51, 60):
        body.set(20, y, CAT_PAL["paw_line"])
        body.set(44, y, CAT_PAL["paw_line"])
    for tx in (14, 17, 47, 50):
        body.set(tx, 58, CAT_PAL["paw_line"])
        body.set(tx, 59, CAT_PAL["paw_line"])
    body.set(12, 58, CAT_PAL["paw_pink"])
    body.set(51, 58, CAT_PAL["paw_pink"])

    body.apply_sel_out(CAT_PAL["out_deep"], CAT_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    draw_cat_bell(c, 32, 46)
    return c


# =============================================================================
# 2. PIXEL DOG (Shiba Inu with Matcha Bandana & Cream Urajiro)
# =============================================================================

DOG_PAL = {
    "out_deep": hex_rgba("#382016"),
    "out_mid": hex_rgba("#6E3E24"),
    "out_bandana": hex_rgba("#194B40"),
    "fur_hi": hex_rgba("#FFD58B"),
    "fur_lt": hex_rgba("#FFB963"),
    "fur": hex_rgba("#F3A248"),
    "fur_sh": hex_rgba("#D87B2F"),
    "fur_dp": hex_rgba("#B55C21"),
    "angry_fur": hex_rgba("#F5893D"),
    "angry_sh": hex_rgba("#CE6223"),
    "cream_hi": hex_rgba("#FFFCF6"),
    "cream": hex_rgba("#FFF5E6"),
    "cream_sh": hex_rgba("#ECD6BC"),
    "cream_dp": hex_rgba("#D6BA9B"),
    "mat_hi": hex_rgba("#8AE2CA"),
    "mat_weave": hex_rgba("#64CBAE"),
    "mat": hex_rgba("#44B699"),
    "mat_sh": hex_rgba("#2B8A73"),
    "mat_dp": hex_rgba("#1E6555"),
    "paw_pad": hex_rgba("#AD714E"),
    "paw_line": hex_rgba("#B8845A"),
}


def draw_dog_tail(
    c: PixelCanvas,
    pts: Sequence[Tuple[float, float, float]],
    fur: RGBA,
    fur_sh: RGBA,
    curled_center: Optional[Tuple[int, int]] = None,
) -> None:
    tb = PixelCanvas()
    tb.poly_tube(pts, fur)
    if curled_center is not None:
        # Plump cinnamon-roll Shiba curly tail fluff
        ccx, ccy = curled_center
        tb.superellipse(ccx + 0.5, ccy, 4.6, 4.4, fur)
        tb.superellipse(ccx - 0.5, ccy - 0.8, 2.8, 2.4, DOG_PAL["cream"])
        tb.set(ccx, ccy + 1, DOG_PAL["out_mid"])
        tb.set(ccx + 1, ccy + 1, fur_sh)
        tb.set(ccx - 1, ccy, fur_sh)
    else:
        tx, ty, _ = pts[-1]
        for y in range(CELL):
            for x in range(CELL):
                if tb.get(x, y)[3] == 0:
                    continue
                below_empty = tb.get(x, y + 1)[3] == 0
                if math.hypot(x - tx, y - ty) <= 3.5 and not below_empty:
                    tb.set(x, y, DOG_PAL["cream"])
                elif below_empty:
                    tb.set(x, y, fur_sh)

    # Bottom shading on curly tail
    for y in range(CELL):
        for x in range(CELL):
            if tb.get(x, y) == fur and tb.get(x, y + 1)[3] == 0:
                tb.set(x, y, fur_sh)

    tb.apply_sel_out(DOG_PAL["out_deep"], DOG_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = tb.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)


def draw_dog_bandana(
    c: PixelCanvas,
    cx: int,
    top_y: int,
    half_w: int = 12,
    drop_h: int = 8,
    tilt: int = 0,
    flutter: int = 0,
) -> None:
    """Draws a crisp 1x1 triangular matcha cloth bandana with woven texture & folds."""
    bd = PixelCanvas()
    for dy in range(drop_h):
        ratio = dy / max(1, drop_h - 1)
        row_half = max(1, int(round(half_w * (1.0 - ratio * 0.88))))
        row_cx = cx + int(round(tilt * ratio))
        for dx in range(-row_half, row_half + 1):
            x = row_cx + dx
            y = top_y + dy
            if dy == 0:
                col = DOG_PAL["mat_hi"]
            elif dy == 1:
                col = DOG_PAL["mat_weave"] if (x + y) % 2 == 0 else DOG_PAL["mat"]
            elif dy >= drop_h - 2 or abs(dx) >= row_half - 1:
                col = DOG_PAL["mat_sh"]
            else:
                if abs(dx - 2) <= 1 and dy in (3, 4):
                    col = DOG_PAL["mat_sh"]
                elif (x + y) % 3 == 0:
                    col = DOG_PAL["mat_weave"]
                else:
                    col = DOG_PAL["mat"]
            bd.set(x, y, col)

    if flutter != 0:
        kx = cx + (half_w - 1 if flutter > 0 else -half_w + 1)
        bd.rect(kx, top_y + 1, 2, 2, DOG_PAL["mat_sh"])
        bd.set(kx + (1 if flutter > 0 else -1), top_y + 2, DOG_PAL["mat_hi"])

    bd.set(cx + tilt // 2, top_y + 2, DOG_PAL["mat_dp"])
    bd.set(cx + tilt // 2, top_y + 3, DOG_PAL["mat_sh"])

    bd.apply_sel_out(DOG_PAL["out_deep"], DOG_PAL["out_bandana"])
    for y in range(CELL):
        for x in range(CELL):
            col = bd.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)


def draw_dog_frame(frame: str) -> PixelCanvas:
    if frame == "action_0":
        return draw_dog_play_bow()
    if frame == "action_1":
        return draw_dog_brace_frame()
    if frame == "sleep":
        return draw_dog_sleep_frame()

    c = PixelCanvas()
    is_angry = frame == "angry"
    fur = DOG_PAL["angry_fur"] if is_angry else DOG_PAL["fur"]
    fur_sh = DOG_PAL["angry_sh"] if is_angry else DOG_PAL["fur_sh"]
    cream = DOG_PAL["cream"]
    cream_hi = DOG_PAL["cream_hi"]
    cream_sh = DOG_PAL["cream_sh"]
    cream_dp = DOG_PAL["cream_dp"]

    x_shift = 2 if frame == "special_0" else (-1 if frame == "thinking" else 0)
    y_shift = (
        -2
        if frame in ("happy_1", "special_1")
        else 2
        if frame in ("disappointed", "sad")
        else 0
    )
    cx = 32 + x_shift
    head_top = 16 + y_shift
    bottom_y = 60 + (2 if frame == "disappointed" else (-2 if frame in ("happy_1", "special_1") else 0))

    # 1. Tail behind torso
    tail_defs: Dict[str, Tuple[List[Tuple[float, float, float]], Optional[Tuple[int, int]]]] = {
        "normal_0": ([(45, 50, 2.8), (50, 47, 3.0)], (52, 42)),
        "normal_1": ([(46, 49, 2.8), (52, 45, 3.0)], (55, 40)),
        "happy_0": ([(45, 49, 2.8), (51, 44, 3.0)], (54, 37)),
        "happy_1": ([(45, 46, 2.8), (51, 41, 3.0)], (54, 34)),
        "sad": ([(44, 54, 2.5), (49, 57, 2.5), (52, 59, 2.2)], None),
        "angry": ([(45, 49, 3.1), (52, 42, 3.3), (54, 34, 3.2)], None),
        "disappointed": ([(44, 56, 2.5), (49, 59, 2.4), (53, 60, 2.2)], None),
        "thinking": ([(44, 53, 2.6), (49, 51, 2.6), (52, 47, 2.5)], None),
        "special_0": ([(46, 49, 2.8), (52, 46, 3.0)], (55, 41)),
        "special_1": ([(45, 46, 2.9), (53, 40, 3.1), (57, 33, 3.1)], (56, 32)),
    }
    t_pts, t_curl = tail_defs[frame]
    draw_dog_tail(c, t_pts, fur, fur_sh, t_curl)

    # 2. Head & torso
    body = PixelCanvas()
    torso_rx = 15.0
    torso_ry = 11.4
    torso_cy = bottom_y - 10.5
    torso_cx = float(cx)

    if frame == "normal_1":
        torso_rx = 15.6
        torso_ry = 11.8
    elif frame == "happy_0":
        torso_rx = 14.8
        torso_ry = 12.2
        torso_cy = bottom_y - 11.2
    elif frame == "sad":
        torso_rx = 13.4
        torso_ry = 9.8
        torso_cy = bottom_y - 9.0
    elif frame == "angry":
        torso_rx = 16.2
        torso_ry = 11.8
    elif frame == "disappointed":
        torso_rx = 15.6
        torso_ry = 9.6
        torso_cy = bottom_y - 8.8
    elif frame == "thinking":
        torso_rx = 14.5
        torso_ry = 11.2
    elif frame == "special_1":
        torso_rx = 14.4
        torso_ry = 12.0
        torso_cy = bottom_y - 11.0

    body.superellipse(
        torso_cx,
        torso_cy,
        torso_rx,
        torso_ry,
        fur,
        power=2.6,
        predicate=lambda x, y: y <= bottom_y,
    )
    if frame == "happy_1":
        body.superellipse(cx - 8, bottom_y - 1, 4.0, 2.8, cream)
        body.superellipse(cx + 8, bottom_y - 1, 4.0, 2.8, cream)
    elif frame == "special_1":
        # Distinct wide joyful airborne kick hind legs!
        body.superellipse(cx - 10, bottom_y - 2, 4.2, 2.8, cream)
        body.superellipse(cx + 10, bottom_y - 2, 4.2, 2.8, cream)
    else:
        hw = int(round(torso_rx - 1))
        body.rect(int(round(torso_cx)) - hw, bottom_y - 4, hw * 2, 5, fur)

    belly_rx = torso_rx - 4.2
    body.superellipse(
        torso_cx,
        torso_cy + 1.5,
        belly_rx,
        torso_ry - 0.5,
        cream,
        power=2.4,
        predicate=lambda x, y: y <= bottom_y,
    )
    if frame not in ("happy_1", "special_1"):
        bhw = int(round(belly_rx))
        body.rect(int(round(torso_cx)) - bhw, bottom_y - 4, bhw * 2, 5, cream)

    if is_angry:
        # Organic bristled Shiba cheek-ruff & neck fluff tufts (angled smoothly, no lone shoulder stub!)
        body.capsule(cx - 16, 30, cx - 19, 29, 1.2, fur)
        body.capsule(cx - 16, 34, cx - 19, 35, 1.2, cream)
        body.capsule(cx + 16, 30, cx + 19, 29, 1.2, fur)
        body.capsule(cx + 16, 34, cx + 19, 35, 1.2, cream)

    # Smooth fluffy Shiba head (no stray 1px cheek horn!)
    head_rx = 18.2 if frame != "sad" else 17.0
    head_ry = 12.2 if frame != "sad" else 11.6
    head_cy = head_top + 12.8
    body.superellipse(float(cx), head_cy, head_rx, head_ry, fur, power=2.3)

    bm = body.mask()
    brow_band_bottom = head_top + 8
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y <= head_top + 25:
                if y in (head_top + 2, head_top + 3) and cx - 7 <= x <= cx + 7:
                    body.set(x, y, DOG_PAL["fur_hi"])
                elif y == head_top + 4 and cx - 10 <= x <= cx + 10:
                    body.set(x, y, DOG_PAL["fur_lt"])
                dist_c = abs(x - cx)
                if dist_c <= 3:
                    urajiro_y = brow_band_bottom + 2
                elif dist_c <= 13:
                    urajiro_y = brow_band_bottom + 1
                elif dist_c <= 15:
                    urajiro_y = brow_band_bottom + 2
                else:
                    urajiro_y = brow_band_bottom + 4
                if y >= urajiro_y:
                    body.set(x, y, cream_sh if y >= head_top + 22 else cream)
                elif x >= cx + 13 and y >= head_top + 5:
                    body.set(x, y, fur_sh)
            else:
                cur = body.get(x, y)
                if cur == fur:
                    if x >= cx + int(round(torso_rx)) - 3 or y >= bottom_y - 2:
                        body.set(x, y, fur_sh)
                elif cur == cream:
                    if y >= bottom_y - 1:
                        body.set(x, y, cream_dp)
                    elif y == bottom_y - 2:
                        body.set(x, y, cream_sh)
                    elif frame in ("normal_1", "happy_0", "special_1") and abs(x - cx) <= 6 and y <= bottom_y - 9:
                        body.set(x, y, cream_hi)

    body.apply_sel_out(DOG_PAL["out_deep"], DOG_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    # 3. Matcha bandana
    bandana_y = head_top + 24
    bandana_tilt = 2 if frame == "special_0" else (-1 if frame == "thinking" else (1 if frame == "special_1" else 0))
    bandana_flutter = 1 if frame in ("normal_1", "happy_0", "happy_1", "special_1") else 0
    draw_dog_bandana(
        c,
        cx,
        bandana_y,
        half_w=13 if frame == "special_1" else (11 if frame == "sad" else 12),
        drop_h=7 if frame == "special_1" else (9 if frame == "sad" else 8),
        tilt=bandana_tilt,
        flutter=bandana_flutter,
    )

    # 4. Pose-differentiated front paws
    draw_dog_front_paws(c, frame, cx, bottom_y, bandana_y, fur, cream, cream_sh)
    return c


def draw_dog_front_paws(
    c: PixelCanvas,
    frame: str,
    cx: int,
    bottom_y: int,
    bandana_y: int,
    fur: RGBA,
    cream: RGBA,
    cream_sh: RGBA,
) -> None:
    out = DOG_PAL["out_deep"]
    line = DOG_PAL["paw_line"]
    pad = DOG_PAL["paw_pad"]

    def draw_paw(px: int, py: int, w: int = 5, h: int = 7, lifted: bool = False) -> None:
        for yy in range(py, py + h):
            c.set(px - 1, yy, line if yy < py + h - 2 else out)
            c.set(px + w, yy, line if yy < py + h - 2 else out)
            for xx in range(px, px + w):
                c.set(xx, yy, cream_sh if yy == py + h - 1 else cream)
        c.set(px + w // 2, py + h - 2, line)
        c.set(px + w // 2, py + h - 1, line)
        if lifted:
            c.rect(px + 1, py + h - 3, 3, 2, pad)
            c.rect(px, py + h, w, 1, out)

    if frame == "normal_0":
        draw_paw(cx - 8, bottom_y - 7, 5, 7)
        draw_paw(cx + 3, bottom_y - 7, 5, 7)
    elif frame == "normal_1":
        draw_paw(cx - 9, bottom_y - 9, 5, 7, lifted=True)
        draw_paw(cx + 3, bottom_y - 7, 5, 7)
    elif frame == "happy_0":
        draw_paw(cx - 9, bottom_y - 9, 5, 7, lifted=True)
        draw_paw(cx + 4, bottom_y - 9, 5, 7, lifted=True)
    elif frame == "happy_1":
        # Cute compact tucked-up airborne paws
        for side in (-1, 1):
            pb = PixelCanvas()
            px = cx + side * 8 - 2
            py = bandana_y + 5
            pb.superellipse(px + 2.5, py + 2.5, 3.0, 2.8, cream)
            pb.rect(px + 1, py + 1, 3, 2, pad)
            pb.apply_sel_out(out, line)
            for y in range(CELL):
                for x in range(CELL):
                    col = pb.get(x, y)
                    if col[3] > 0:
                        c.set(x, y, col)
    elif frame == "special_1":
        # Distinct joyful celebratory outreach paws (differentiates strongly from happy_1!)
        pb = PixelCanvas()
        pb.capsule(cx - 10, bandana_y + 8, cx - 16, bandana_y + 2, 2.6, fur)
        pb.capsule(cx + 10, bandana_y + 8, cx + 16, bandana_y + 2, 2.6, fur)
        pb.superellipse(cx - 16, bandana_y + 2, 2.9, 2.6, cream)
        pb.superellipse(cx + 16, bandana_y + 2, 2.9, 2.6, cream)
        pb.rect(cx - 17, bandana_y + 1, 2, 2, pad)
        pb.rect(cx + 15, bandana_y + 1, 2, 2, pad)
        pb.apply_sel_out(out, DOG_PAL["out_mid"])
        for y in range(CELL):
            for x in range(CELL):
                col = pb.get(x, y)
                if col[3] > 0:
                    c.set(x, y, col)
    elif frame == "sad":
        draw_paw(cx - 5, bottom_y - 6, 4, 6)
        draw_paw(cx + 1, bottom_y - 6, 4, 6)
    elif frame == "angry":
        draw_paw(cx - 12, bottom_y - 8, 5, 8)
        draw_paw(cx + 7, bottom_y - 8, 5, 8)
    elif frame == "disappointed":
        draw_paw(cx - 10, bottom_y - 5, 6, 5)
        draw_paw(cx + 4, bottom_y - 5, 6, 5)
    elif frame == "thinking":
        # BRAND NEW pensive Shiba (OPT-DOG-P1): right paw raised smoothly to chin/cheek!
        draw_paw(cx - 8, bottom_y - 7, 5, 7)
        paw_buf = PixelCanvas()
        paw_buf.capsule(cx + 10, bottom_y - 6, cx + 8, bandana_y + 1, 2.8, fur)
        paw_buf.superellipse(cx + 7, bandana_y, 3.2, 2.8, cream)
        paw_buf.rect(cx + 6, bandana_y, 2, 2, pad)
        paw_buf.apply_sel_out(out, DOG_PAL["out_mid"])
        for y in range(CELL):
            for x in range(CELL):
                col = paw_buf.get(x, y)
                if col[3] > 0:
                    c.set(x, y, col)
    elif frame == "special_0":
        draw_paw(cx - 7, bottom_y - 7, 5, 7)
        draw_paw(cx + 4, bottom_y - 8, 5, 7)


def draw_dog_sleep_frame() -> PixelCanvas:
    """Cell 10: Cozy curled-up Shiba Inu nap (yShift = +4, head_top = 20)."""
    c = PixelCanvas()
    fur = DOG_PAL["fur"]
    fur_sh = DOG_PAL["fur_sh"]
    cream = DOG_PAL["cream"]
    cream_sh = DOG_PAL["cream_sh"]
    cream_dp = DOG_PAL["cream_dp"]

    draw_dog_tail(
        c,
        [(44, 56, 2.6), (48, 55, 2.6)],
        fur,
        fur_sh,
        (51, 53),
    )

    body = PixelCanvas()
    body.superellipse(32.0, 52.0, 18.5, 8.8, fur, power=2.7, predicate=lambda x, y: y <= 60)
    body.superellipse(32.0, 54.0, 12.5, 6.8, cream, power=2.4, predicate=lambda x, y: y <= 60)
    body.superellipse(32.0, 32.8, 17.6, 11.8, fur, power=2.3)

    bm = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y <= 45:
                if y in (22, 23) and 25 <= x <= 39:
                    body.set(x, y, DOG_PAL["fur_hi"])
                dist_c = abs(x - 32)
                urajiro_y = 30 if dist_c <= 3 else (29 if dist_c <= 13 else 31)
                if y >= urajiro_y:
                    body.set(x, y, cream_sh if y >= 42 else cream)
            elif y >= 58:
                body.set(x, y, cream_dp if body.get(x, y) == cream else fur_sh)

    body.apply_sel_out(DOG_PAL["out_deep"], DOG_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    draw_dog_bandana(c, 32, 44, half_w=11, drop_h=7)
    for px in (22, 36):
        c.superellipse(px + 2.5, 57.5, 3.5, 2.4, cream)
        c.rect(px + 1, 59, 4, 1, DOG_PAL["out_deep"])
        c.set(px + 3, 57, DOG_PAL["paw_line"])
    return c


def draw_dog_play_bow() -> PixelCanvas:
    """
    Cell 11: Shiba Inu Play-Bow invitation (xShift = -2, yShift = +4 -> cx = 30, head_top = 20).
    CRITICAL OPT-DOG-P3 & METRIC-P6 GUARANTEES:
      - Eyes sit at lx=19..22, rx=37..40, ey=30..33 -> cream cheeks start at y=28 across x=16..44
        so 100% of BOTH eyes sit cleanly inside cream fur (ZERO orange/cream border straddling)!
      - Mouth sits at my=39 -> dog-pant with pantExtended=true reaches y=43 -> matcha bandana
        top outline sits strictly at y=46 (leaving >= 2px clean cream chin gap at y=44..45!).
    """
    c = PixelCanvas()
    fur = DOG_PAL["fur"]
    fur_sh = DOG_PAL["fur_sh"]
    cream = DOG_PAL["cream"]
    cream_sh = DOG_PAL["cream_sh"]
    cx = 30

    draw_dog_tail(
        c,
        [(52, 44, 3.0), (54, 36, 3.1), (53, 28, 3.0), (50, 26, 2.6)],
        fur,
        fur_sh,
        None,
    )

    body = PixelCanvas()
    body.superellipse(46.0, 48.0, 9.2, 11.5, fur, power=2.5, predicate=lambda x, y: y <= 60)
    body.rect(41, 53, 11, 8, fur)
    body.rect(45, 56, 5, 5, cream)
    body.capsule(26, 48, 45, 44, 7.5, fur)
    body.capsule(24, 53, 41, 52, 6.2, cream)
    body.capsule(24, 54, 10, 58, 3.4, cream)
    body.rect(8, 56, 22, 5, cream)
    body.superellipse(float(cx), 32.8, 17.6, 11.8, fur, power=2.3)
    body.superellipse(float(cx), 41.5, 13.0, 4.5, cream)

    bm = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y <= 45 and 12 <= x <= 48:
                if y in (22, 23) and 23 <= x <= 37:
                    body.set(x, y, DOG_PAL["fur_hi"])
                elif y == 24 and 20 <= x <= 40:
                    body.set(x, y, DOG_PAL["fur_lt"])
                dist_c = abs(x - cx)
                urajiro_y = 28 if dist_c <= 14 else 30
                if y >= urajiro_y:
                    body.set(x, y, cream)
            else:
                if y >= 58:
                    body.set(x, y, cream_sh if body.get(x, y) == cream else fur_sh)

    for tx in (11, 15):
        body.set(tx, 58, DOG_PAL["paw_line"])
        body.set(tx, 59, DOG_PAL["paw_line"])
    body.set(27, 56, DOG_PAL["paw_line"])
    body.set(27, 57, DOG_PAL["paw_line"])
    body.set(47, 58, DOG_PAL["paw_line"])
    body.set(47, 59, DOG_PAL["paw_line"])

    body.apply_sel_out(DOG_PAL["out_deep"], DOG_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    # Bandana top_y = 47 -> 1px outline at y = 46 -> y = 44..45 stay clean cream chin!
    draw_dog_bandana(c, cx, 47, half_w=11, drop_h=7, tilt=-1)
    return c


def draw_dog_brace_frame() -> PixelCanvas:
    """Cell 12: Sturdy wide landing brace posture (yShift = +2, head_top = 18)."""
    c = PixelCanvas()
    fur = DOG_PAL["fur"]
    fur_sh = DOG_PAL["fur_sh"]
    cream = DOG_PAL["cream"]
    cream_sh = DOG_PAL["cream_sh"]
    cream_dp = DOG_PAL["cream_dp"]

    draw_dog_tail(
        c,
        [(46, 51, 2.8), (51, 49, 2.8)],
        fur,
        fur_sh,
        (54, 46),
    )

    body = PixelCanvas()
    body.superellipse(32.0, 50.5, 17.5, 10.2, fur, power=2.6, predicate=lambda x, y: y <= 60)
    body.capsule(22, 52, 12, 57, 3.4, fur)
    body.capsule(42, 52, 51, 57, 3.4, fur)
    body.rect(10, 56, 43, 5, cream)
    body.superellipse(32.0, 52.0, 12.8, 8.2, cream, power=2.4, predicate=lambda x, y: y <= 60)
    body.superellipse(32.0, 30.8, 18.0, 12.0, fur, power=2.3)

    bm = body.mask()
    for y in range(CELL):
        for x in range(CELL):
            if not bm[y][x]:
                continue
            if y <= 43:
                if y in (20, 21) and 25 <= x <= 39:
                    body.set(x, y, DOG_PAL["fur_hi"])
                dist_c = abs(x - 32)
                urajiro_y = 28 if dist_c <= 3 else (27 if dist_c <= 13 else 29)
                if y >= urajiro_y:
                    body.set(x, y, cream_sh if y >= 40 else cream)
            elif y >= 58:
                body.set(x, y, cream_dp if body.get(x, y) == cream else fur_sh)

    for tx in (13, 16, 47, 50):
        body.set(tx, 58, DOG_PAL["paw_line"])
        body.set(tx, 59, DOG_PAL["paw_line"])

    body.apply_sel_out(DOG_PAL["out_deep"], DOG_PAL["out_mid"])
    for y in range(CELL):
        for x in range(CELL):
            col = body.get(x, y)
            if col[3] > 0:
                c.set(x, y, col)

    draw_dog_bandana(c, 32, 42, half_w=13, drop_h=8, flutter=1)
    return c


# =============================================================================
# 3. PIXEL SLIME (Smooth Analytic Crystal Water-Droplet Gel — ZERO Dead Frames!)
# =============================================================================

SLIME_THEMES = {
    "normal": {
        "out_dp": hex_rgba("#14336B", 255),
        "out_lt": hex_rgba("#2458A8", 255),
        "spec": hex_rgba("#FFFFFF", 255),
        "glint": hex_rgba("#CBF8FF", 242),
        "rim": hex_rgba("#8CE8FF", 238),
        "base": hex_rgba("#56CFFF", 234),
        "mid": hex_rgba("#32A6F6", 240),
        "caustic": hex_rgba("#7AE5FF", 236),
        "deep": hex_rgba("#1E6BC9", 248),
    },
    "angry": {
        "out_dp": hex_rgba("#591228", 255),
        "out_lt": hex_rgba("#9C2240", 255),
        "spec": hex_rgba("#FFF5F7", 255),
        "glint": hex_rgba("#FFD0D6", 244),
        "rim": hex_rgba("#FF9FA8", 240),
        "base": hex_rgba("#FF737C", 236),
        "mid": hex_rgba("#E63E5B", 242),
        "caustic": hex_rgba("#FF939B", 238),
        "deep": hex_rgba("#B51F42", 248),
    },
    "sad": {
        "out_dp": hex_rgba("#182E5E", 255),
        "out_lt": hex_rgba("#35558E", 255),
        "spec": hex_rgba("#EDF7FF", 255),
        "glint": hex_rgba("#C2E1F8", 240),
        "rim": hex_rgba("#9EC9ED", 236),
        "base": hex_rgba("#76B2E2", 232),
        "mid": hex_rgba("#538BC4", 238),
        "caustic": hex_rgba("#8EC6F0", 234),
        "deep": hex_rgba("#36649E", 246),
    },
    "disappointed": {
        "out_dp": hex_rgba("#22365C", 255),
        "out_lt": hex_rgba("#3E5B8C", 255),
        "spec": hex_rgba("#E6F2FF", 255),
        "glint": hex_rgba("#B5D6F2", 240),
        "rim": hex_rgba("#8EBCE6", 236),
        "base": hex_rgba("#63A7E4", 232),
        "mid": hex_rgba("#447EB8", 238),
        "caustic": hex_rgba("#7DBDF0", 234),
        "deep": hex_rgba("#2D588F", 246),
    },
}


def draw_slime_frame(frame: str) -> PixelCanvas:
    theme_key = (
        "angry"
        if frame == "angry"
        else "sad"
        if frame == "sad"
        else "disappointed"
        if frame == "disappointed"
        else "normal"
    )
    pal = SLIME_THEMES[theme_key]
    c = PixelCanvas()

    # Plump organic crystal-jelly superellipse-droplet parameters:
    # (top_outline, bottom_outline, max_half_w, top_power, top_taper)
    # Produces classic kawaii plump mochi-jelly curves with smooth wide crown seats (zero cones/anvils!)
    specs: Dict[str, Tuple[int, int, float, float, float]] = {
        "normal_0": (30, 61, 22.8, 2.35, 0.14),
        "normal_1": (32, 61, 24.8, 2.45, 0.12),
        "happy_0": (24, 55, 20.8, 2.25, 0.18),  # Buoyant plump airborne jelly drop!
        "happy_1": (34, 61, 24.8, 2.50, 0.11),  # Plump landing cushion squish!
        "sad": (38, 61, 25.8, 2.55, 0.10),
        "angry": (28, 61, 22.8, 2.30, 0.13),
        "disappointed": (36, 61, 24.8, 2.50, 0.11),
        "thinking": (28, 61, 20.8, 2.35, 0.12),
        "special_0": (31, 61, 23.8, 2.38, 0.15),  # Asymmetric tilted swirl charge-up!
        "special_1": (29, 61, 23.2, 2.25, 0.16),  # Pearlescent buoyant swell (NO hardcoded star!)
        "sleep": (40, 61, 26.4, 2.65, 0.08),
        "action_0": (36, 61, 24.5, 2.65, 0.10),  # Elastic impact pancake (left=6, right=57!)
        "action_1": (24, 61, 20.5, 2.15, 0.30),  # Tall smooth teardrop (natural ~16-18px crown seat!)
    }

    top_out, bot_out, half_w, top_p, taper = specs[frame]
    in_top = top_out + 1
    in_bot = bot_out - 1
    height = max(1, in_bot - in_top)

    # Split dome smoothly around plump lower-mid equator (cy at 62% down for grounded, 54% for airborne)
    eq_ratio = 0.54 if frame == "happy_0" else 0.62
    cy = in_top + height * eq_ratio
    ry_top = max(1.0, cy - (in_top - 0.5))
    ry_bot = max(1.0, (in_bot + 0.5) - cy)

    for y in range(in_top, in_bot + 1):
        py = y + 0.5
        t = (y - in_top) / height
        if py <= cy:
            u = min(0.995, (cy - py) / ry_top)
            # Smooth plump rounded dome with subtle organic teardrop taper
            curve = (max(0.0, 1.0 - (u**top_p))) ** (1.0 / top_p)
            span = half_w * curve * (1.0 - taper * (u**1.4))
        else:
            u = min(0.995, (py - cy) / ry_bot)
            bot_p = 2.35 if frame == "happy_0" else 3.4
            curve = (max(0.0, 1.0 - (u**bot_p))) ** (1.0 / bot_p)
            span = half_w * curve

        cx_row = 32.0
        if frame == "special_0":
            # Organic rightward lean & wobble preparing for crown recovery
            cx_row = 32.0 + 2.2 * ((1.0 - t) ** 1.15)
        elif frame == "disappointed":
            cx_row = 32.0 - 0.8 * (1.0 - t)

        x_left = int(round(cx_row - span))
        x_right = int(round(cx_row + span))
        if frame == "action_0":
            x_left = max(7, x_left)
            x_right = min(56, x_right)
        else:
            x_left = max(5, x_left)
            x_right = min(58, x_right)

        for x in range(x_left, x_right + 1):
            c.set(x, y, pal["base"])

    # Layered translucent crystal shading, caustic crescent & juicy specular curve
    m = c.mask()
    for y in range(in_top, in_bot + 1):
        row_xs = [x for x in range(CELL) if m[y][x]]
        if not row_xs:
            continue
        rl, rr = row_xs[0], row_xs[-1]
        row_w = max(1, rr - rl)
        t = (y - in_top) / height
        for x in row_xs:
            depth_rows = 2 if frame == "sleep" else 3
            if y >= in_bot - depth_rows + 1:
                c.set(x, y, pal["deep"])
            elif x >= rr - 3 or (x <= rl + 1 and t >= 0.45):
                c.set(x, y, pal["mid"])
            elif y <= in_top + 2:
                c.set(x, y, pal["rim"])
            else:
                # Curved lower caustic glow following the rounded belly contour!
                nx = (x - (rl + rr) * 0.5) / (row_w * 0.5)
                caustic_band = 0.66 + 0.14 * (nx * nx)
                if caustic_band - 0.08 <= t <= caustic_band + 0.08 and abs(nx) <= 0.78:
                    c.set(x, y, pal["caustic"])

    # Juicy curved 1x1 upper-left specular crescent + pinpoint sparkle
    for dy in range(1, min(10, height - 3)):
        y = in_top + dy
        row_xs = [x for x in range(CELL) if m[y][x]]
        if not row_xs:
            continue
        rl = row_xs[0]
        if dy == 1:
            c.set(rl + 4, y, pal["glint"])
            c.set(rl + 5, y, pal["glint"])
            c.set(rl + 6, y, pal["rim"])
        elif dy == 2:
            c.set(rl + 3, y, pal["spec"])
            c.set(rl + 4, y, pal["spec"])
            c.set(rl + 5, y, pal["glint"])
        elif dy == 3:
            c.set(rl + 2, y, pal["spec"])
            c.set(rl + 3, y, pal["spec"])
            c.set(rl + 4, y, pal["glint"])
        elif dy == 4:
            c.set(rl + 2, y, pal["spec"])
            c.set(rl + 3, y, pal["glint"])
        elif dy == 5:
            c.set(rl + 2, y, pal["glint"])
        elif dy == 7:
            c.set(rl + 2, y, pal["spec"])

    # Frame-specific organic crystal-jelly refraction cues (zero dotted stitches, zero eye/core collisions!)
    if frame == "normal_1":
        # Gentle organic curved subsurface sheen along compressed upper shoulders + twin lower outer micro-beads
        for x in range(18, 46):
            curve_y = in_top + 3 + (1 if abs(x - 32) > 9 else 0)
            if m[curve_y][x] and (x < 23 or x > 40):
                c.set(x, curve_y, pal["rim"])
        for bx, by in ((14, 51), (49, 51)):
            if m[by][bx]:
                c.set(bx, by, pal["glint"])
                c.set(bx + 1, by, pal["caustic"])
    elif frame == "happy_0":
        # Upper-right buoyant sparkle
        row_xs = [x for x in range(CELL) if m[in_top + 3][x]]
        if row_xs and row_xs[-1] >= 40:
            rr = row_xs[-1]
            c.set(rr - 3, in_top + 3, pal["spec"])
            c.set(rr - 4, in_top + 3, pal["glint"])
    elif frame == "happy_1":
        # Soft side squish cushions
        for bx, by in ((12, in_bot - 5), (49, in_bot - 5)):
            if m[by][bx]:
                c.set(bx, by, pal["glint"])
                c.set(bx + 1, by, pal["glint"])
                c.set(bx + 2, by, pal["caustic"])
    elif frame == "angry":
        # Simmering internal bubbles clear of eyes (y=40..43)
        for bx, by in ((16, 36), (47, 35), (14, 49)):
            if m[by][bx]:
                c.set(bx, by, pal["spec"])
                c.set(bx + 1, by, pal["glint"])
                c.set(bx, by + 1, pal["rim"])
    elif frame == "thinking":
        for yy in range(in_top + 4, in_top + 11):
            if m[yy][18]:
                c.set(18, yy, pal["glint"])
    elif frame == "special_0":
        # Smooth organic swirling gel charge-up bubbles & curved lower caustic shimmer (zero dashed lines!)
        for bx, by in ((15, 43), (17, 37), (49, 45), (47, 38)):
            if m[by][bx]:
                c.set(bx, by, pal["spec"])
                c.set(bx + 1, by, pal["glint"])
                c.set(bx, by + 1, pal["rim"])
        for x in range(18, 48):
            nx = (x - 33.0) / 15.0
            wy = int(round(in_bot - 5 - 1.5 * math.sin(nx * math.pi)))
            if m[wy][x]:
                c.set(x, wy, pal["caustic"])
                if abs(nx) <= 0.45 and m[wy - 1][x]:
                    c.set(x, wy - 1, pal["glint"])
    elif frame == "special_1":
        # Clean continuous curved pearlescent inner glow (100% FREE of hardcoded gold star or dashed stitch!)
        for x in range(16, 48):
            nx = (x - 32.0) / 16.0
            glow_y = int(round(in_bot - 5 + 1.5 * (nx * nx)))
            if m[glow_y][x]:
                c.set(x, glow_y, pal["glint"] if abs(nx) <= 0.55 else pal["caustic"])
            if abs(nx) <= 0.42 and m[glow_y - 1][x]:
                c.set(x, glow_y - 1, pal["caustic"])
        # Secondary right-dome glossy refraction crescent (away from eyes y=42..45 & core droplets)
        row_xs = [x for x in range(CELL) if m[in_top + 4][x]]
        if row_xs:
            rr = row_xs[-1]
            c.set(rr - 3, in_top + 4, pal["spec"])
            c.set(rr - 4, in_top + 4, pal["glint"])
            c.set(rr - 3, in_top + 5, pal["glint"])
            c.set(rr - 2, in_top + 6, pal["rim"])
    elif frame == "action_0":
        # Organic curved elastic compression sheen along upper shoulder & side bulge pearls (no flat straight bar!)
        for x in range(15, 49):
            nx = (x - 32.0) / 17.0
            arc_y = int(round(in_top + 2 + 2.2 * (nx * nx)))
            if m[arc_y][x] and abs(nx) >= 0.22:
                c.set(x, arc_y, pal["glint"] if abs(nx) <= 0.65 else pal["rim"])
        for bx, by in ((11, in_bot - 6), (51, in_bot - 6)):
            if m[by][bx]:
                c.set(bx, by, pal["spec"])
                c.set(bx + 1, by, pal["glint"])
        for x in range(15, 49):
            nx = (x - 32.0) / 17.0
            bot_arc_y = int(round(in_bot - 4 + 1.2 * (nx * nx)))
            if m[bot_arc_y][x]:
                c.set(x, bot_arc_y, pal["caustic"])
    elif frame == "action_1":
        for yy in range(in_top + 3, in_top + 15):
            row_xs = [x for x in range(CELL) if m[yy][x]]
            if row_xs:
                c.set(row_xs[0] + 2, yy, pal["glint"] if yy % 2 == 0 else pal["rim"])

    c.apply_sel_out(pal["out_dp"], pal["out_lt"])
    return c


# =============================================================================
# Sheet Assembly & Diagnostics
# =============================================================================


def build_sheet(draw_fn: Callable[[str], PixelCanvas]) -> Tuple[Image.Image, List[PixelCanvas]]:
    sheet = Image.new("RGBA", (CELL * len(FRAMES), CELL), (0, 0, 0, 0))
    cells: List[PixelCanvas] = []
    for idx, frame in enumerate(FRAMES):
        canvas = draw_fn(frame)
        cells.append(canvas)
        sheet.paste(canvas.to_image(), (idx * CELL, 0))
    return sheet, cells


def analyze_sheet(name: str, cells: Sequence[PixelCanvas]) -> None:
    print(f"\n=== {name} ===")
    min_pair_diff = 10**9
    min_pair = ("", "")
    for i in range(len(cells)):
        for j in range(i + 1, len(cells)):
            diff = sum(
                1
                for y in range(CELL)
                for x in range(CELL)
                if cells[i].get(x, y) != cells[j].get(x, y)
            )
            if diff < min_pair_diff:
                min_pair_diff = diff
                min_pair = (FRAMES[i], FRAMES[j])

    base_cell = cells[0]
    for idx, frame in enumerate(FRAMES):
        cell = cells[idx]
        non_empty_2x2 = 0
        non_uniform_2x2 = 0
        for by in range(0, CELL, 2):
            for bx in range(0, CELL, 2):
                quad = (
                    cell.get(bx, by),
                    cell.get(bx + 1, by),
                    cell.get(bx, by + 1),
                    cell.get(bx + 1, by + 1),
                )
                if any(p[3] > 0 for p in quad):
                    non_empty_2x2 += 1
                    if len(set(quad)) > 1:
                        non_uniform_2x2 += 1
        ratio = (non_uniform_2x2 / non_empty_2x2 * 100.0) if non_empty_2x2 else 0.0
        total_diff = sum(
            1
            for y in range(CELL)
            for x in range(CELL)
            if cell.get(x, y) != base_cell.get(x, y)
        )
        torso_diff = sum(
            1
            for y in range(CELL)
            for x in range(10, 47)
            if cell.get(x, y) != base_cell.get(x, y)
        )
        img = cell.to_image()
        bbox = img.getbbox()
        print(
            f"  {idx:2d} {frame:13s}: bbox={str(bbox):20s} "
            f"1x1-detail={ratio:5.1f}%  diff_all={total_diff:4d}  diff_torso={torso_diff:4d}"
        )
    print(f"  Min pairwise diff across all 78 frame pairs: {min_pair_diff} px {min_pair}")


def main() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    out_dir = repo_root / "frontend" / "src" / "renderer" / "src" / "assets" / "pixel-pets"
    out_dir.mkdir(parents=True, exist_ok=True)

    for name, fn in (
        ("cat.png", draw_cat_frame),
        ("dog.png", draw_dog_frame),
        ("slime.png", draw_slime_frame),
    ):
        sheet, cells = build_sheet(fn)
        out_path = out_dir / name
        sheet.save(out_path, format="PNG", optimize=True)
        analyze_sheet(name, cells)
        print(f"  Saved -> {out_path} ({os.path.getsize(out_path)} bytes)")


if __name__ == "__main__":
    main()
