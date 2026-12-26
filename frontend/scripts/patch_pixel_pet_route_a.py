#!/usr/bin/env python3
"""
EchoMate Route A (Phase A1) Retro 2x2 Pixel Pet Sprite Patcher & METRIC-A1 QA Tool.

Restores the beloved 08761ee retro 2x2 mochi sprite sheets for cat, dog, and slime, then applies
deterministic, strictly 2x2-grid-aligned surgical frame fixes:
  - cat.png   : preserves 08761ee mochi silhouette & calico markings; adds gentle 2x2 pose life to
                normal_1, happy_0, and special_0 (intact ribbon + smooth curled tail), and slumps
                sad 1 block (top=18 matching resolveFaceYShift=+2, grounded bottom=61).
  - dog.png   : preserves 08761ee wide matcha scarf & round cheeks; redraws dead frame `thinking`
                with -1px-centered head (matching resolveFaceXShift=-1), closed-outline chin paw,
                intact bandana & tucked tail; slumps sad 1 block (top=18 matching yShift=+2); lifts
                action_0 #FFF7EA cheek line (y=32 -> y=30) and lowers scarf 1 block with continuous
                left-arm outline so eyes & pantExtended tongue (+1 row below) stay 100% on #FFF7EA;
                clears 16px #F7A89E ear-pink residue on happy_1; enriches normal_1 and happy_0.
  - slime.png : preserves 08761ee Terraria-style flat specular water gel & coral angry frame;
                removes all #FFE066/#E39A28 static yellow star pixels for 100% pure crystal water
                jelly; draws smooth convex right-sloshing special_0 (top=32 flush under crown-slip,
                eliminating 0px dead frame vs normal_1) and buoyant pure-water special_1 (top=30
                flush under crown, lifted wave bottom=59, eliminating near-duplicate vs normal_0);
                widens action_1 teardrop apex shoulder for 0-overhang compact 2x2 crown seating.

Usage:
  python frontend/scripts/patch_pixel_pet_route_a.py
  python frontend/scripts/patch_pixel_pet_route_a.py --verify-only
"""

from __future__ import annotations

import argparse
import io
import subprocess
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Mapping, Sequence, Tuple

from PIL import Image

RGBA = Tuple[int, int, int, int]
CELL = 64
GRID = CELL // 2  # 32x32 logical 2x2 blocks per 64x64 cell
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
TRANSPARENT: RGBA = (0, 0, 0, 0)

REPO_ROOT = Path(__file__).resolve().parents[2]
ASSETS_DIR = REPO_ROOT / "frontend" / "src" / "renderer" / "src" / "assets" / "pixel-pets"
DEFAULT_BASE_COMMIT = "08761ee"


def hex_rgba(hex_color: str, alpha: int = 255) -> RGBA:
    cleaned = hex_color.lstrip("#")
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16), alpha)


class BlockGrid:
    """Strictly 2x2-aligned 32x32 logical pixel grid for one 64x64 sprite frame."""

    def __init__(self, blocks: List[List[RGBA]]) -> None:
        if len(blocks) != GRID or any(len(row) != GRID for row in blocks):
            raise ValueError(f"Expected {GRID}x{GRID} block grid")
        self.blocks = blocks

    @classmethod
    def from_sheet_cell(cls, sheet: Image.Image, frame_index: int) -> "BlockGrid":
        px = sheet.load()
        ox = frame_index * CELL
        blocks: List[List[RGBA]] = []
        for by in range(GRID):
            row: List[RGBA] = []
            for bx in range(GRID):
                c00 = px[ox + bx * 2, by * 2]
                for dy in range(2):
                    for dx in range(2):
                        if px[ox + bx * 2 + dx, by * 2 + dy] != c00:
                            raise ValueError(
                                f"Source cell {frame_index} block ({bx},{by}) is not 2x2 uniform"
                            )
                row.append(c00)
            blocks.append(row)
        return cls(blocks)

    def copy(self) -> "BlockGrid":
        return BlockGrid([row[:] for row in self.blocks])

    def get(self, bx: int, by: int) -> RGBA:
        if 0 <= bx < GRID and 0 <= by < GRID:
            return self.blocks[by][bx]
        return TRANSPARENT

    def set(self, bx: int, by: int, color: RGBA) -> None:
        if not (0 <= bx < GRID and 0 <= by < GRID):
            raise ValueError(f"Block coordinate ({bx}, {by}) out of 0..{GRID - 1} bounds")
        self.blocks[by][bx] = color

    def set_many(self, coords: Iterable[Tuple[int, int]], color: RGBA) -> None:
        for bx, by in coords:
            self.set(bx, by, color)

    def write_row(self, by: int, pattern: str, palette: Mapping[str, RGBA]) -> None:
        if len(pattern) != GRID:
            raise ValueError(f"Row pattern for by={by} has length {len(pattern)}, expected {GRID}")
        for bx, ch in enumerate(pattern):
            if ch not in palette:
                raise KeyError(f"Unknown palette token {ch!r} at ({bx}, {by})")
            self.blocks[by][bx] = palette[ch]

    def write_rows(
        self,
        start_by: int,
        rows: Sequence[str],
        palette: Mapping[str, RGBA],
        clear_outside: bool = False,
    ) -> None:
        if clear_outside:
            for by in range(GRID):
                for bx in range(GRID):
                    self.blocks[by][bx] = TRANSPARENT
        for offset, pattern in enumerate(rows):
            self.write_row(start_by + offset, pattern, palette)

    def blit_to_sheet(self, sheet: Image.Image, frame_index: int) -> None:
        px = sheet.load()
        ox = frame_index * CELL
        for by in range(GRID):
            for bx in range(GRID):
                color = self.blocks[by][bx]
                for dy in range(2):
                    for dx in range(2):
                        px[ox + bx * 2 + dx, by * 2 + dy] = color


# =============================================================================
# Species Palettes (exact 08761ee RGBA values)
# =============================================================================

CAT_PAL: Dict[str, RGBA] = {
    ".": TRANSPARENT,
    "#": hex_rgba("#3B2830"),
    "C": hex_rgba("#FFF9F0"),
    "s": hex_rgba("#ECDBC9"),
    "O": hex_rgba("#F6AC63"),
    "o": hex_rgba("#DF8540"),
    "b": hex_rgba("#C2A394"),
    "B": hex_rgba("#9B6E60"),
    "D": hex_rgba("#7A5348"),
    "R": hex_rgba("#EB5B70"),
    "r": hex_rgba("#FF8A9B"),
    "d": hex_rgba("#C43D54"),
    "Y": hex_rgba("#FFD45C"),
    "y": hex_rgba("#DA9B2A"),
    "W": hex_rgba("#FFFFFF"),
    "p": hex_rgba("#F07F9B"),
    "P": hex_rgba("#FFA5BB"),
}

DOG_PAL: Dict[str, RGBA] = {
    ".": TRANSPARENT,
    "#": hex_rgba("#3D261C"),
    "C": hex_rgba("#FFF7EA"),
    "O": hex_rgba("#F4A950"),
    "s": hex_rgba("#ECDBC4"),
    "G": hex_rgba("#43B398"),
    "L": hex_rgba("#FFD180"),
    "g": hex_rgba("#2B8973"),
    "m": hex_rgba("#75D8BF"),
    "o": hex_rgba("#DA7F35"),
    "a": hex_rgba("#F29446"),
    "b": hex_rgba("#BA8250"),
    "H": hex_rgba("#FFC070"),
}

SLIME_PAL: Dict[str, RGBA] = {
    ".": TRANSPARENT,
    "#": hex_rgba("#163973", 255),
    "B": hex_rgba("#57D0FF", 234),
    "m": hex_rgba("#2FA3F7", 240),
    "d": hex_rgba("#1E6BC9", 248),
    "h": hex_rgba("#A8F0FF", 236),
    "W": hex_rgba("#FFFFFF", 255),
    "b": hex_rgba("#1B59AD", 236),
}


# =============================================================================
# 1. CAT (Calico Mochi Cat) Surgical 2x2 Patches
# =============================================================================


def patch_cat_sheet(sheet: Image.Image) -> None:
    cells = {name: BlockGrid.from_sheet_cell(sheet, idx) for idx, name in enumerate(FRAMES)}

    # --- normal_1: gentle exhale chest fluff + golden bell subtle right sway ---
    n1 = cells["normal_1"]
    # Bell sways gently 1 logical cell right in sync with tail sway
    n1.set(15, 21, CAT_PAL["R"])
    n1.set(16, 21, CAT_PAL["Y"])
    n1.set(17, 21, CAT_PAL["W"])
    n1.set(15, 22, CAT_PAL["C"])
    n1.set(16, 22, CAT_PAL["Y"])
    n1.set(17, 22, CAT_PAL["y"])
    # Subtle ribbon highlight breath
    n1.set(10, 20, CAT_PAL["R"])
    n1.set(21, 20, CAT_PAL["R"])
    # Calico tummy orange oval settles cleanly 1 block lower on exhale (preserves smooth 2-wide oval)
    n1.set(20, 23, CAT_PAL["C"])
    n1.set(21, 23, CAT_PAL["C"])
    n1.set(20, 24, CAT_PAL["o"])
    n1.set(21, 24, CAT_PAL["O"])
    n1.set(20, 25, CAT_PAL["O"])
    n1.set(21, 25, CAT_PAL["O"])
    n1.set(20, 26, CAT_PAL["O"])
    # Continuous soft exhale collar & lower-flank shading (strictly adjacent to outline/shade, 0 speckles)
    n1.set_many(
        [(10, 22), (21, 22), (8, 25), (9, 26), (21, 26)],
        CAT_PAL["s"],
    )
    n1.blit_to_sheet(sheet, FRAMES.index("normal_1"))

    # --- happy_0: joyful bell bounce + bright perked chest + coiled springy front paws ---
    h0 = cells["happy_0"]
    # Bell bounces up 1 block onto the red ribbon
    h0.set(15, 20, CAT_PAL["Y"])
    h0.set(16, 20, CAT_PAL["W"])
    h0.set(15, 21, CAT_PAL["Y"])
    h0.set(16, 21, CAT_PAL["y"])
    h0.set(15, 22, CAT_PAL["C"])
    h0.set(16, 22, CAT_PAL["C"])
    # Bright cheerful ribbon sheen & lifted cream shoulders (no floating mid-belly marks!)
    h0.set(10, 21, CAT_PAL["r"])
    h0.set(21, 21, CAT_PAL["r"])
    h0.set(9, 22, CAT_PAL["C"])
    h0.set(22, 22, CAT_PAL["C"])
    h0.set(8, 23, CAT_PAL["C"])
    # Springy coiled seated front paws at bottom (poised to hop cleanly into happy_1)
    h0.set(14, 27, CAT_PAL["C"])
    h0.set(15, 27, CAT_PAL["s"])
    h0.set(16, 27, CAT_PAL["s"])
    h0.set(17, 27, CAT_PAL["C"])
    h0.set(13, 28, CAT_PAL["b"])
    h0.set(14, 28, CAT_PAL["s"])
    h0.set(15, 28, CAT_PAL["C"])
    h0.set(16, 28, CAT_PAL["C"])
    h0.set(17, 28, CAT_PAL["s"])
    h0.set(18, 28, CAT_PAL["b"])
    h0.blit_to_sheet(sheet, FRAMES.index("happy_0"))

    # --- sad: true 1-block slumped head/shoulders (top=18 matches resolveFaceYShift=+2, feet stay grounded at 61) ---
    sad0 = cells["sad"]
    sad = BlockGrid([[TRANSPARENT for _ in range(GRID)] for _ in range(GRID)])
    # Slump head + ribbon cleanly down 1 block (by=8..21 -> by=9..22), aligning ears & face 1:1 with yShift=+2
    for by in range(8, 22):
        for bx in range(GRID):
            sad.set(bx, by + 1, sad0.get(bx, by))
    # Dull drooped bell (no white glint) hanging softly beneath slumped ribbon
    sad.set(15, 22, CAT_PAL["R"])
    sad.set(16, 22, CAT_PAL["R"])
    sad.set(15, 23, CAT_PAL["Y"])
    sad.set(16, 23, CAT_PAL["Y"])
    sad.set(15, 24, CAT_PAL["y"])
    sad.set(16, 24, CAT_PAL["y"])
    # Compacted cozy slumped torso + grounded feet at by=30 (bottom=61, distinct from disappointed bottom=63)
    # Preserves 08761ee drooped tail and zero isolated belly speckles
    sad.write_rows(
        23,
        [
            "........#ssCCCCYYCCCCss#........",
            ".......#sCCCCCCyyCCoOCs###......",
            ".......#sCCCCCCCCCCOOCCsCs#.....",
            ".......#sCCCCCCCCCCOCCssCCs#....",
            ".......#sCCCCbsssbCCCCCssOOC#...",
            ".......#sCCCCbsssbCCCCCs#COOC#..",
            "........#ssCCbssssbCCss#.#ss#...",
            ".........##############...##....",
        ],
        CAT_PAL,
    )
    sad.blit_to_sheet(sheet, FRAMES.index("sad"))

    # --- special_0: cute cheek-brushing paw (intact ribbon!) + leftward bell + smooth curled tail ---
    sp0 = cells["special_0"]
    # Bell sways gently 1 block LEFT (distinct from normal_0 center and normal_1 right)
    sp0.set(14, 21, CAT_PAL["Y"])
    sp0.set(15, 21, CAT_PAL["W"])
    sp0.set(16, 21, CAT_PAL["R"])
    sp0.set(14, 22, CAT_PAL["Y"])
    sp0.set(15, 22, CAT_PAL["y"])
    sp0.set(16, 22, CAT_PAL["C"])
    # Keep 08761ee's cute pink cheek-brushing paw at by=18..20 cleanly above intact red ribbon (by=21 untouched!)
    sp0.set(20, 18, CAT_PAL["s"])
    sp0.set(21, 18, CAT_PAL["C"])
    sp0.set(22, 18, CAT_PAL["P"])
    sp0.set(23, 18, CAT_PAL["P"])
    sp0.set(20, 19, CAT_PAL["s"])
    sp0.set(21, 19, CAT_PAL["C"])
    sp0.set(22, 19, CAT_PAL["C"])
    sp0.set(23, 19, CAT_PAL["s"])
    sp0.set(20, 20, CAT_PAL["b"])
    sp0.set(21, 20, CAT_PAL["C"])
    sp0.set(22, 20, CAT_PAL["s"])
    # Restore crisp continuous right face/neck outline at by=16..20 (clears normal_1-duplicate upright tail)
    sp0.set(25, 16, CAT_PAL["#"])
    sp0.set(26, 16, TRANSPARENT)
    sp0.set(25, 17, CAT_PAL["#"])
    sp0.set_many([(26, 17), (27, 17)], TRANSPARENT)
    sp0.set(24, 18, CAT_PAL["#"])
    sp0.set_many([(25, 18), (26, 18), (27, 18), (28, 18)], TRANSPARENT)
    sp0.set(24, 19, CAT_PAL["#"])
    sp0.set_many([(25, 19), (26, 19), (27, 19), (28, 19)], TRANSPARENT)
    sp0.set(23, 20, CAT_PAL["#"])
    sp0.set_many([(24, 20), (25, 20), (26, 20), (27, 20), (28, 20)], TRANSPARENT)
    # Draw smooth graceful low-swept playful tail arc at by=21..26 (max x=59, watertight outline)
    sp0.set(23, 21, CAT_PAL["#"])
    sp0.set(24, 21, TRANSPARENT)
    sp0.set(25, 21, TRANSPARENT)
    sp0.set_many([(26, 21), (27, 21), (28, 21)], CAT_PAL["#"])
    sp0.set(29, 21, TRANSPARENT)
    sp0.set(23, 22, CAT_PAL["#"])
    sp0.set(24, 22, TRANSPARENT)
    sp0.set(25, 22, CAT_PAL["#"])
    sp0.set(26, 22, CAT_PAL["O"])
    sp0.set(27, 22, CAT_PAL["O"])
    sp0.set(28, 22, CAT_PAL["C"])
    sp0.set(29, 22, CAT_PAL["#"])
    sp0.set(24, 23, CAT_PAL["#"])
    sp0.set(25, 23, CAT_PAL["C"])
    sp0.set(26, 23, CAT_PAL["o"])
    sp0.set(27, 23, CAT_PAL["C"])
    sp0.set(28, 23, CAT_PAL["s"])
    sp0.set(29, 23, CAT_PAL["#"])
    sp0.set(24, 24, CAT_PAL["C"])
    sp0.set(25, 24, CAT_PAL["C"])
    sp0.set(26, 24, CAT_PAL["C"])
    sp0.set(27, 24, CAT_PAL["s"])
    sp0.set(28, 24, CAT_PAL["#"])
    sp0.set(29, 24, TRANSPARENT)
    sp0.set(24, 25, CAT_PAL["C"])
    sp0.set(25, 25, CAT_PAL["s"])
    sp0.set(26, 25, CAT_PAL["#"])
    sp0.set(27, 25, CAT_PAL["#"])
    sp0.set(28, 25, TRANSPARENT)
    sp0.set(23, 26, CAT_PAL["s"])
    sp0.set(24, 26, CAT_PAL["#"])
    sp0.set(25, 26, CAT_PAL["#"])
    sp0.set(26, 26, TRANSPARENT)
    sp0.blit_to_sheet(sheet, FRAMES.index("special_0"))


# =============================================================================
# 2. DOG (Genki Bean-Shiba with Matcha Bandana) Surgical 2x2 Patches
# =============================================================================


def patch_dog_sheet(sheet: Image.Image) -> None:
    cells = {name: BlockGrid.from_sheet_cell(sheet, idx) for idx, name in enumerate(FRAMES)}

    # --- happy_1: remove 16px #F7A89E ear-pink residue -> warm Shiba paw pad #BA8250 ---
    h1 = cells["happy_1"]
    h1.set_many([(10, 24), (11, 24), (20, 24), (21, 24)], DOG_PAL["b"])
    h1.blit_to_sheet(sheet, FRAMES.index("happy_1"))

    # --- action_0: lift #FFF7EA cheek line (y=32 -> y=30) & lower bandana 1 block for pantExtended ---
    a0 = cells["action_0"]
    # Lift cream cheek upper line so both 4x4 eyes (x=19..22 & 37..40, y=30..33) sit 100% on #FFF7EA
    for bx in range(9, 21):
        a0.set(bx, 15, DOG_PAL["C"])
    for bx in range(7, 23):
        a0.set(bx, 16, DOG_PAL["C"])
    # Extend fluffy cream chin through y=44..45 (by=22) and shift wide matcha bandana down 1 block
    # Note continuous left-foreleg outline stepping smoothly bx=6 (by=24) -> bx=4,5 (by=25) -> bx=3 (by=26)
    a0.write_rows(
        21,
        [
            "......#ssCCCCCCCCCCCCss#OOOOO#..",
            ".......##sCCCCCCCCCCs##OOOOOO#..",
            ".......#gmmmmmmmmmmg#oOOOOOOO#..",
            "......#gGGGGGmmGGGGGgoOOOOOOo#..",
            "....##oCCgGGGggGGGgCCOCCOOOoO#..",
            "...#oOCCCCgggGGgggCCCCCCCooOO#..",
        ],
        DOG_PAL,
    )
    a0.blit_to_sheet(sheet, FRAMES.index("action_0"))

    # --- thinking: redraw dead frame with -1px-centered head (matches resolveFaceXShift=-1),
    #     closed-outline lifted chin paw, intact wide matcha bandana, and snug tucked Shiba tail ---
    th = BlockGrid([[TRANSPARENT for _ in range(GRID)] for _ in range(GRID)])
    th.write_rows(
        8,
        [
            ".........#############..........",
            ".......##OOOLLLLLLLOOO##........",
            "......#OOOOOLLLLLLLOOOOO#.......",
            ".....#OOOOOOOOOOOOOOOOOOO#......",
            ".....#OOOOOOOOOOOOOOOOOOO#......",
            ".....#OOOOOOOOOOOOOOOOOOO#......",
            ".....#OOOCCCCCCCCCCCCCOOO#......",
            ".....#OOCCCCCCCCCCCCCCCCO#......",
            ".....#OCCCCCCCCCCCCCCCCCO#......",
            ".....#sCCCCCCCCCCCCCCCCCs#......",
            "......#sCCCCCCCCCCCCCCCs#.......",
            ".......#s###CCCCCCCCCCs##.......",
            "........#CCC#mmmmmmmmg####......",
            "........#CbC#GGGmmGGGGg#OO##....",
            ".......#oOOC#GGggGGGgCCoOCOO#...",
            ".......#OO##gggGGgggCCCOOCbO#...",
            ".......#OCCCCCCCCCCCCCCoOCCO#...",
            ".......#oOCCCCCCCCCCCCOoOOo#....",
            ".......#oOCCCCCCCCCCCCOoO##.....",
            ".......#oCCCCCCssbCCCCCo#.......",
            ".......#sCCCCCCssbCCCCCs#.......",
            "........#ssCCCssssbCCss#........",
            ".........##############.........",
        ],
        DOG_PAL,
    )
    th.blit_to_sheet(sheet, FRAMES.index("thinking"))

    # --- normal_1: gentle breathing flank curve + matcha bandana highlight sway ---
    dn1 = cells["normal_1"]
    dn1.set(15, 21, DOG_PAL["G"])
    dn1.set(17, 21, DOG_PAL["m"])
    dn1.set(15, 22, DOG_PAL["G"])
    dn1.set(17, 22, DOG_PAL["g"])
    dn1.set(15, 23, DOG_PAL["g"])
    dn1.set(17, 23, DOG_PAL["G"])
    # Continuous soft lower flank contour (zero floating speckles)
    dn1.set_many([(9, 25), (9, 26), (10, 26), (21, 26), (22, 25), (22, 26)], DOG_PAL["s"])
    dn1.blit_to_sheet(sheet, FRAMES.index("normal_1"))

    # --- happy_0: perky bouncy matcha bandana sheen + clean fluffy belly + coiled springy paws ---
    dh0 = cells["happy_0"]
    # Lifted cheerful bandana sheen & perked center V-knot (no floating mid-belly dashes!)
    dh0.set_many([(13, 21), (14, 21), (15, 21), (16, 21), (17, 21), (18, 21)], DOG_PAL["m"])
    dh0.set(14, 22, DOG_PAL["G"])
    dh0.set(15, 22, DOG_PAL["m"])
    dh0.set(16, 22, DOG_PAL["m"])
    dh0.set(17, 22, DOG_PAL["G"])
    dh0.set(12, 23, DOG_PAL["C"])
    dh0.set(13, 23, DOG_PAL["g"])
    dh0.set(14, 23, DOG_PAL["G"])
    dh0.set(15, 23, DOG_PAL["G"])
    dh0.set(16, 23, DOG_PAL["G"])
    dh0.set(17, 23, DOG_PAL["G"])
    dh0.set(18, 23, DOG_PAL["g"])
    dh0.set(19, 23, DOG_PAL["C"])
    # Springy coiled bottom paws ready to bounce into happy_1 (clean white chest above!)
    dh0.set(14, 27, DOG_PAL["C"])
    dh0.set(15, 27, DOG_PAL["s"])
    dh0.set(16, 27, DOG_PAL["s"])
    dh0.set(17, 27, DOG_PAL["C"])
    dh0.set(13, 28, DOG_PAL["b"])
    dh0.set(14, 28, DOG_PAL["s"])
    dh0.set(15, 28, DOG_PAL["C"])
    dh0.set(16, 28, DOG_PAL["C"])
    dh0.set(17, 28, DOG_PAL["s"])
    dh0.set(18, 28, DOG_PAL["b"])
    dh0.blit_to_sheet(sheet, FRAMES.index("happy_0"))

    # --- sad: true 1-block slumped head/bandana (top=18 matches resolveFaceYShift=+2, feet stay grounded at 61) ---
    dsad0 = cells["sad"]
    dsad = BlockGrid([[TRANSPARENT for _ in range(GRID)] for _ in range(GRID)])
    # Slump head cleanly down 1 block (by=8..19 -> by=9..20), aligning drooped ears & face 1:1 with yShift=+2
    for by in range(8, 20):
        for bx in range(GRID):
            dsad.set(bx, by + 1, dsad0.get(bx, by))
    # Slumped dimmer wide matcha bandana + compacted cozy torso + grounded feet at by=30 (bottom=61)
    # Preserves 08761ee drooped tail and zero isolated belly speckles
    dsad.write_rows(
        21,
        [
            ".........#gGGGGGGGGGGg#.........",
            "........#gGGGGggggGGGGg#........",
            ".......#oCCgGGGggGGGgCCo##......",
            ".......#oCCCgggGGgggCCCOOO#.....",
            ".......#oOCCCCCCCCCCCCOoOO#.....",
            ".......#oOCCCCCCCCCCCCOooCO#....",
            ".......#oCCCCbsssbCCCCCo#CC#....",
            ".......#sCCCCbsssbCCCCCs###.....",
            "........#ssCCbssssbCCss#........",
            ".........##############.........",
        ],
        DOG_PAL,
    )
    dsad.blit_to_sheet(sheet, FRAMES.index("sad"))


# =============================================================================
# 3. SLIME (100% Pure Crystal Water Jelly) Surgical 2x2 Patches
# =============================================================================


def patch_slime_sheet(sheet: Image.Image) -> None:
    cells = {name: BlockGrid.from_sheet_cell(sheet, idx) for idx, name in enumerate(FRAMES)}

    # --- special_0: replace 0px dead frame (vs normal_1) with smooth convex right-sloshing water ripple ---
    # Top outline sits cleanly at by=16 (y=32 = resolveSlimeCrownY('special_0') + 10) for flush crown-slip!
    sp0 = cells["special_0"]
    sp0.write_rows(
        16,
        [
            ".........################.......",
            "........#hhhhBBBBBBBBBBhh#......",
            ".......#hhWWhBBBBBBBBBBBBm#.....",
            "......#hhWWBBBBBBBBBBBBBBmm#....",
            "......#hWBBBBBBBBBBBBBBBhmm#....",
            ".....#hhBBBBBBBBBBBBBBBBbmmm#...",
            ".....#hWBBBBBBBBBBBBBBBBmmmm#...",
            "....#hhBBBBBBBBBBBBBBBBBBmmmd#..",
            "....#hBBBBBBBBBBBBBBBBBBBmmmd#..",
            "....#mBBBBBBBBBBBBBBBBBBmmBmd#..",
            "....#mmBBBBBBBBBBBBBBBBBmBBmd#..",
            ".....#dmmBBBBmmBBBBmmBBBmmdd#...",
            "......#ddmmmmBBmmmmBBmmmmdd#....",
            ".......#dddddddddddddddddd#.....",
            "........##################......",
        ],
        SLIME_PAL,
        clear_outside=True,
    )
    sp0.blit_to_sheet(sheet, FRAMES.index("special_0"))

    # --- special_1: 100% pure crystal water jelly (0 yellow star px!), top=y30 (exact flush crown seat!),
    #     buoyant floating base lifted 1 block (bottom=59), graceful gumdrop taper (w=12..22 matching
    #     happy_0) with symmetric 1-step-per-row smooth lower curve (22->20->18->16, zero boxy vertical
    #     wall or pinch notch), unbroken top-left crescent glint, and luminous centered water caustic ---
    sp1 = cells["special_1"]
    sp1.write_rows(
        15,
        [
            "..........############..........",
            ".........#hhhBBBBBBhhh#.........",
            "........#hhWWhBBBBBBBBm#........",
            ".......#hhWWBBBBBBBBBBmm#.......",
            ".......#hWBBBBBBBBBBBhmm#.......",
            "......#hhBBBBBBBBBBBBBbmm#......",
            "......#hWBBBBBBBBBBBBBBmm#......",
            ".....#hhBBBBBBBBBBBBBBBmmd#.....",
            ".....#hBBBBBBBBBBBBBBBBmmd#.....",
            ".....#mBBBBBBBBBBBBBBBmBmd#.....",
            ".....#mmBBBBBBBBBBBBBmBBmd#.....",
            ".....#dmmBBBBBBBBBBBmmBmdd#.....",
            "......#ddmmmmBBBBBBmmmmdd#......",
            ".......#dddddddddddddddd#.......",
            "........################........",
        ],
        SLIME_PAL,
        clear_outside=True,
    )
    sp1.blit_to_sheet(sheet, FRAMES.index("special_1"))

    # --- action_1: widen teardrop top shoulder by 1 block each side for 0-overhang 2x2 crown seat ---
    a1 = cells["action_1"]
    a1.set(11, 12, SLIME_PAL["#"])
    a1.set(20, 12, SLIME_PAL["#"])
    a1.set(11, 13, SLIME_PAL["h"])
    a1.set(20, 13, SLIME_PAL["h"])
    a1.blit_to_sheet(sheet, FRAMES.index("action_1"))


# =============================================================================
# Loading, Saving, and METRIC-A1 Automated QA Verification
# =============================================================================


def load_base_sheet_from_git(species: str, base_commit: str) -> Image.Image:
    rel_path = f"frontend/src/renderer/src/assets/pixel-pets/{species}.png"
    raw = subprocess.check_output(
        ["git", "show", f"{base_commit}:{rel_path}"],
        cwd=str(REPO_ROOT),
    )
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def load_sheet_from_disk(species: str) -> Image.Image:
    return Image.open(ASSETS_DIR / f"{species}.png").convert("RGBA")


def compute_raw_bbox(sheet: Image.Image, frame_index: int) -> Tuple[int, int, int, int]:
    px = sheet.load()
    ox = frame_index * CELL
    min_x, min_y, max_x, max_y = CELL, CELL, -1, -1
    for y in range(CELL):
        for x in range(CELL):
            if px[ox + x, y][3] > 0:
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
    return (min_x, min_y, max_x, max_y)


def cell_diff_px(
    sheet: Image.Image,
    idx_a: int,
    idx_b: int,
    x_min: int = 0,
    x_max: int = CELL - 1,
) -> int:
    px = sheet.load()
    oa, ob = idx_a * CELL, idx_b * CELL
    diff = 0
    for y in range(CELL):
        for x in range(x_min, x_max + 1):
            if px[oa + x, y] != px[ob + x, y]:
                diff += 1
    return diff


def verify_metric_a1(sheets: Mapping[str, Image.Image]) -> List[str]:
    errors: List[str] = []

    print("\n================ METRIC-A1 AUTOMATED QA REPORT ================")
    for species in ("cat", "dog", "slime"):
        sheet = sheets[species]
        if sheet.size != (CELL * len(FRAMES), CELL):
            errors.append(f"{species}: expected size {(CELL * len(FRAMES), CELL)}, got {sheet.size}")
            continue

        px = sheet.load()

        # 1. Strict 2x2 block uniformity across all 13 frames (nonUniformBlocks === 0)
        total_non_uniform = 0
        for fi, fn in enumerate(FRAMES):
            ox = fi * CELL
            non_uniform = 0
            for by in range(0, CELL, 2):
                for bx in range(0, CELL, 2):
                    colors = {
                        px[ox + bx + dx, by + dy] for dy in range(2) for dx in range(2)
                    }
                    if len(colors) > 1:
                        non_uniform += 1
            if non_uniform > 0:
                errors.append(f"{species}:{fn} has {non_uniform} non-uniform 2x2 blocks")
            total_non_uniform += non_uniform

        # 2. Pairwise frame differences (all 78 pairs > 0, recommended >= 64px; core frames >= 120px)
        pair_diffs: List[Tuple[int, str, str]] = []
        zero_pairs: List[Tuple[str, str]] = []
        sub64_pairs: List[Tuple[str, str, int]] = []
        for i in range(len(FRAMES)):
            for j in range(i + 1, len(FRAMES)):
                d = cell_diff_px(sheet, i, j)
                pair_diffs.append((d, FRAMES[i], FRAMES[j]))
                if d == 0:
                    zero_pairs.append((FRAMES[i], FRAMES[j]))
                elif d < 64:
                    sub64_pairs.append((FRAMES[i], FRAMES[j], d))
        pair_diffs.sort(key=lambda item: item[0])
        min_pair = pair_diffs[0]
        if zero_pairs:
            errors.append(f"{species}: dead 0px frame pairs: {zero_pairs}")
        if sub64_pairs:
            errors.append(f"{species}: frame pairs below 64px: {sub64_pairs}")

        for core in ("thinking", "special_0", "special_1"):
            d_core = cell_diff_px(sheet, 0, FRAMES.index(core))
            if d_core < 120:
                errors.append(f"{species}:{core} diff vs normal_0 is {d_core}px (< 120px)")

        # 2b. Head-top / crown-seat vertical alignment with runtime resolveFaceYShift / resolveSlimeCrownY
        for fi, fn in enumerate(FRAMES):
            bbox = compute_raw_bbox(sheet, fi)
            if species in ("cat", "dog"):
                if fn in ("happy_1", "special_1"):
                    expected_y_shift = -2
                elif fn in ("disappointed", "sad"):
                    expected_y_shift = 2
                elif fn == "action_0":
                    expected_y_shift = 4 if species == "dog" else 2
                elif fn == "action_1":
                    expected_y_shift = 4 if species == "cat" else 2
                elif fn == "sleep":
                    expected_y_shift = 4
                else:
                    expected_y_shift = 0
                expected_top = 16 + expected_y_shift
                if bbox[1] != expected_top:
                    errors.append(
                        f"{species}:{fn} rawBBox.top={bbox[1]} != expected {expected_top} "
                        f"(16 + faceYShift={expected_y_shift})"
                    )
            else:
                if fn in ("happy_0", "action_1"):
                    crown_y = 14
                elif fn in ("angry", "thinking"):
                    crown_y = 18
                elif fn in ("normal_1", "special_0"):
                    crown_y = 22
                elif fn == "happy_1":
                    crown_y = 24
                elif fn in ("disappointed", "action_0"):
                    crown_y = 26
                elif fn == "sad":
                    crown_y = 28
                elif fn == "sleep":
                    crown_y = 30
                else:
                    crown_y = 20
                expected_top = crown_y + 10
                if bbox[1] != expected_top:
                    errors.append(
                        f"{species}:{fn} rawBBox.top={bbox[1]} != expected {expected_top} "
                        f"(crownY={crown_y} + 10 flush seat)"
                    )

        nearest_summary = ", ".join(
            f"{a}<->{b}:{d}px" for d, a, b in pair_diffs[:5]
        )
        print(
            f"\n[{species.upper()}] nonUniformBlocks={total_non_uniform}, "
            f"minPairDiff={min_pair[0]}px ({min_pair[1]} <-> {min_pair[2]})"
        )
        print(f"  nearestPairs: {nearest_summary}")
        for fi, fn in enumerate(FRAMES):
            bbox = compute_raw_bbox(sheet, fi)
            d_n0 = 0 if fi == 0 else cell_diff_px(sheet, 0, fi)
            d_torso = 0 if fi == 0 else cell_diff_px(sheet, 0, fi, 10, 46)
            print(
                f"  {fn:13s} rawBBox={{ left: {bbox[0]:2d}, top: {bbox[1]:2d}, "
                f"right: {bbox[2]:2d}, bottom: {bbox[3]:2d} }}  "
                f"diffN0={d_n0:4d}px  torsoDiff={d_torso:4d}px"
            )

    # 3. Pure water slime check (0 yellow star pixels across all 13 frames)
    slime_px = sheets["slime"].load()
    yellow_hits = 0
    for y in range(CELL):
        for x in range(CELL * len(FRAMES)):
            r, g, b, a = slime_px[x, y]
            if a > 0 and (
                (r, g, b) in ((0xFF, 0xE0, 0x66), (0xE3, 0x9A, 0x28))
                or (r >= 200 and g >= 140 and b <= 120)
            ):
                yellow_hits += 1
    print(f"\n[SLIME] yellowStarPixels={yellow_hits}")
    if yellow_hits != 0:
        errors.append(f"slime.png contains {yellow_hits} yellow star pixels")

    # 4. Slime sleep mouth bright-gel clearance (x=29..34, y=53..56 -> r > 40)
    sleep_ox = FRAMES.index("sleep") * CELL
    for y in range(53, 57):
        for x in range(29, 35):
            r, _, _, a = slime_px[sleep_ox + x, y]
            if a == 0 or r <= 40:
                errors.append(f"slime:sleep mouth pixel ({x},{y}) hits dark shadow/outline (r={r}, a={a})")

    # 5. Slime action_1 teardrop shoulder seat width at y=24..26 (must cover compact crown x=25..38)
    a1_ox = FRAMES.index("action_1") * CELL
    seat_xs = [
        x
        for x in range(CELL)
        if slime_px[a1_ox + x, 25][3] > 0 or slime_px[a1_ox + x, 26][3] > 0
    ]
    if not seat_xs or min(seat_xs) > 25 or max(seat_xs) < 38:
        errors.append(f"slime:action_1 crown seat x-range {min(seat_xs) if seat_xs else None}..{max(seat_xs) if seat_xs else None} too narrow for x=25..38")
    else:
        print(f"[SLIME] action_1 crownSeatX={min(seat_xs)}..{max(seat_xs)} (covers x=25..38)")

    # 5b. Slime special_1 symmetric smooth convex silhouette, unbroken top rim & mouth/cheek bright-gel check
    sp1_ox = FRAMES.index("special_1") * CELL
    sp1_asym_rows: List[Tuple[int, int, int]] = []
    sp1_block_widths: List[Tuple[int, int]] = []
    for by in range(GRID):
        y = by * 2
        xs = [x for x in range(CELL) if slime_px[sp1_ox + x, y][3] > 0]
        if xs:
            if min(xs) + max(xs) != CELL - 1:
                sp1_asym_rows.append((y, min(xs), max(xs)))
            sp1_block_widths.append((by, (max(xs) - min(xs) + 1) // 2))
    if sp1_asym_rows:
        errors.append(f"slime:special_1 has asymmetric silhouette rows: {sp1_asym_rows}")

    # Verify smooth convex profile: widens monotonically to belly, then strictly narrows 1 block/side per row
    peak_w = max(w for _, w in sp1_block_widths)
    peak_indices = [i for i, (_, w) in enumerate(sp1_block_widths) if w == peak_w]
    first_peak, last_peak = peak_indices[0], peak_indices[-1]
    sp1_curve_issues: List[str] = []
    for i in range(1, first_peak + 1):
        if sp1_block_widths[i][1] < sp1_block_widths[i - 1][1]:
            sp1_curve_issues.append(f"upper concavity at by={sp1_block_widths[i][0]}")
    for i in range(first_peak, last_peak + 1):
        if sp1_block_widths[i][1] != peak_w:
            sp1_curve_issues.append(f"belly waist dip at by={sp1_block_widths[i][0]}")
    for i in range(last_peak + 1, len(sp1_block_widths)):
        prev_by, prev_w = sp1_block_widths[i - 1]
        cur_by, cur_w = sp1_block_widths[i]
        if cur_w != prev_w - 2:
            sp1_curve_issues.append(
                f"non-smooth lower tuck at by={cur_by} (width {prev_w}->{cur_w}, expected {prev_w - 2})"
            )
    if sp1_curve_issues:
        errors.append(f"slime:special_1 silhouette curvature issues: {sp1_curve_issues}")

    # Verify top rim (by=16, y=32..33) has zero glaring white WW blocks splitting the left crescent
    sp1_top_white = sum(
        1 for x in range(CELL) if slime_px[sp1_ox + x, 32] == SLIME_PAL["W"]
    )
    if sp1_top_white != 0:
        errors.append(f"slime:special_1 top rim by=16 has {sp1_top_white} white pixels splitting highlight")

    # Verify slime-grin mouth (x=28..35, y=50..53) + clearance row directly below (y=54) stay 100% on bright gel B
    sp1_mouth_off_gel = sum(
        1
        for y in range(50, 55)
        for x in range(28, 36)
        if slime_px[sp1_ox + x, y] != SLIME_PAL["B"]
    )
    if sp1_mouth_off_gel != 0:
        errors.append(f"slime:special_1 slime-grin mouth/clearance has {sp1_mouth_off_gel} pixels off bright gel B")

    if not sp1_asym_rows and not sp1_curve_issues and sp1_top_white == 0 and sp1_mouth_off_gel == 0:
        print(
            "[SLIME] special_1 horizontalSilhouetteSymmetry=100%, smoothLowerTuck=OK, "
            "topRimWhite=0, mouthAndBelowOffGel=0"
        )

    # 6. Dog forbidden #F7A89E residue check across all 13 frames
    dog_px = sheets["dog"].load()
    pink_hits = 0
    for y in range(CELL):
        for x in range(CELL * len(FRAMES)):
            r, g, b, a = dog_px[x, y]
            if a > 0 and (r, g, b) == (0xF7, 0xA8, 0x9E):
                pink_hits += 1
    print(f"[DOG]   residualF7A89EPixels={pink_hits}")
    if pink_hits != 0:
        errors.append(f"dog.png contains {pink_hits} residual #F7A89E pixels")

    # 7. Dog action_0 eyes & pantExtended (+1 row below) 100% on #FFF7EA
    a0_ox = FRAMES.index("action_0") * CELL
    cream_rgb = (0xFF, 0xF7, 0xEA)
    eye_bad = 0
    for ex in (19, 37):
        for y in range(30, 34):
            for x in range(ex, ex + 4):
                if dog_px[a0_ox + x, y][:3] != cream_rgb:
                    eye_bad += 1
    if eye_bad:
        errors.append(f"dog:action_0 has {eye_bad} eye pixels off #FFF7EA")

    # dog-pant rects at mx=29, my=39 with pantExtended=True:
    # (26,39,1,1), (33,39,1,1), (27,39,6,2), (28,40,4,2), (29,42,2,2) + row below y=44 (x=29..30)
    pant_coords = set()
    pant_coords.add((26, 39))
    pant_coords.add((33, 39))
    for y in range(39, 41):
        for x in range(27, 33):
            pant_coords.add((x, y))
    for y in range(40, 42):
        for x in range(28, 32):
            pant_coords.add((x, y))
    for y in range(42, 45):  # y=42..43 extended tongue + y=44 clearance row directly beneath
        for x in range(29, 31):
            pant_coords.add((x, y))
    pant_bad = sum(1 for (x, y) in pant_coords if dog_px[a0_ox + x, y][:3] != cream_rgb)
    if pant_bad:
        errors.append(f"dog:action_0 has {pant_bad} pantExtended/clearance pixels off #FFF7EA")
    print(f"[DOG]   action_0 eyeOffCream={eye_bad}, pantAndBelowOffCream={pant_bad}")

    print("================================================================")
    return errors


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Route A Phase A1 2x2 pixel pet sprite patcher & QA.")
    parser.add_argument(
        "--base-commit",
        default=DEFAULT_BASE_COMMIT,
        help=f"Git commit supplying untouched 2x2 master PNGs (default: {DEFAULT_BASE_COMMIT})",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Do not modify PNGs; only run METRIC-A1 QA checks on current on-disk PNGs.",
    )
    args = parser.parse_args(argv)

    if args.verify_only:
        sheets = {sp: load_sheet_from_disk(sp) for sp in ("cat", "dog", "slime")}
    else:
        sheets = {sp: load_base_sheet_from_git(sp, args.base_commit) for sp in ("cat", "dog", "slime")}
        patch_cat_sheet(sheets["cat"])
        patch_dog_sheet(sheets["dog"])
        patch_slime_sheet(sheets["slime"])
        for species, img in sheets.items():
            out_path = ASSETS_DIR / f"{species}.png"
            img.save(out_path, format="PNG", optimize=True)
            print(f"Wrote {out_path.relative_to(REPO_ROOT)}")

    errors = verify_metric_a1(sheets)
    if errors:
        print("\nMETRIC-A1 FAILED:")
        for err in errors:
            print(f"  - {err}")
        return 1

    print("\nMETRIC-A1 PASSED (all 39 cells verified).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
