#!/usr/bin/env python3
"""
Render a 4-panel Cross-Video Learning Intelligence Dashboard PNG (`1600x960`)
from `learning-graph.json`:
  1. Movement Score vs Cuts/Min Scatter (Viral Benchmarks vs Our Shorts Trajectory)
  2. Brightness (Mean Luma) vs Color Saturation / Art Style Map
  3. Our Channel Chronological Learning Trajectory (Movement, Brightness, Duration)
  4. Feature Correlations, Winning Combos & Next-Video Blueprint
"""

import argparse
import json
import math
import os
import sys

from PIL import Image, ImageDraw


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def map_x(val, lo, hi, px0, px1):
    t = (val - lo) / max(1e-6, float(hi - lo))
    return int(round(px0 + clamp(t, 0.0, 1.0) * (px1 - px0)))


def map_y(val, lo, hi, py0, py1):
    t = (val - lo) / max(1e-6, float(hi - lo))
    return int(round(py1 - clamp(t, 0.0, 1.0) * (py1 - py0)))


def draw_star(draw, cx, cy, r, fill, outline=(255, 255, 255)):
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * (math.pi / 5)
        rad = r if i % 2 == 0 else r * 0.45
        pts.append((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad))
    draw.polygon(pts, fill=fill, outline=outline)


def render_dashboard(graph, out_path):
    w, h = 1600, 960
    img = Image.new("RGB", (w, h), (9, 13, 24))
    draw = ImageDraw.Draw(img)

    summary = graph.get("summary") or {}
    nodes = graph.get("nodes") or []
    corrs = graph.get("correlations") or []
    combos = graph.get("winningCombos") or []
    progress = graph.get("ourProgress") or []
    bp = graph.get("nextVideoBlueprint") or {}

    bench_nodes = [n for n in nodes if n.get("type") == "video_benchmark"]
    own_nodes = [n for n in nodes if n.get("type") == "video_own"]

    # Header
    draw.text(
        (28, 18),
        "POCKET CLOUD VIDEO STUDIO — CROSS-VIDEO LEARNING INTELLIGENCE GRAPH",
        fill=(248, 250, 252),
    )
    draw.text(
        (28, 42),
        f"Graphed: {summary.get('benchmarkVideoCount', len(bench_nodes))} Viral Benchmarks + {summary.get('ownVideoCount', len(own_nodes))} Channel Shorts  |  Nodes: {summary.get('nodeCount', len(nodes))}  Edges: {summary.get('edgeCount', len(graph.get('edges') or []))}  |  Generated: {str(graph.get('generatedAt', ''))[:19]}",
        fill=(148, 163, 184),
    )

    panels = [
        (24, 74, 788, 504),    # Panel 1: Movement vs Cuts/min
        (812, 74, 1576, 504),  # Panel 2: Brightness (Luma) vs Saturation
        (24, 524, 788, 936),   # Panel 3: Chronological Channel Progress
        (812, 524, 1576, 936), # Panel 4: Correlations + Winning Combos + Next Blueprint
    ]
    for x0, y0, x1, y1 in panels:
        draw.rectangle([x0, y0, x1, y1], fill=(16, 22, 38), outline=(41, 55, 84), width=2)

    # ---------------- Panel 1: Movement Score vs Cuts/min ----------------
    px0, py0, px1, py1 = 92, 128, 756, 464
    draw.text((40, 88), "1. MOVEMENT SCORE vs CUT CADENCE (Cyan = Viral, Amber Star = Ours)", fill=(56, 189, 248))
    draw.line([px0, py1, px1, py1], fill=(71, 85, 105), width=2)
    draw.line([px0, py0, px0, py1], fill=(71, 85, 105), width=2)

    for mv in (20, 40, 60, 80, 100):
        gx = map_x(mv, 0, 100, px0, px1)
        draw.line([gx, py0, gx, py1], fill=(30, 41, 64), width=1)
        draw.text((gx - 8, py1 + 6), str(mv), fill=(148, 163, 184))
    for ct in (0, 20, 40, 60, 80):
        gy = map_y(ct, 0, 90, py0, py1)
        draw.line([px0, gy, px1, gy], fill=(30, 41, 64), width=1)
        draw.text((px0 - 34, gy - 6), f"{ct}/m", fill=(148, 163, 184))

    # Target zone highlight (>= minMovementScore, >= 20 cuts/m)
    tx = map_x(bp.get("minMovementScore") or 65, 0, 100, px0, px1)
    ty = map_y(bp.get("targetCutsPerMin") or 20, 0, 90, py0, py1)
    draw.rectangle([tx, py0, px1, ty], outline=(34, 197, 94), width=1)
    draw.text((tx + 6, py0 + 6), "VIRAL TARGET ZONE", fill=(74, 222, 128))

    for bn in bench_nodes:
        a = bn.get("attrs") or {}
        mv = a.get("movementScore")
        ct = a.get("cutsPerMin")
        if mv is None or ct is None:
            continue
        cx = map_x(float(mv), 0, 100, px0, px1)
        cy = map_y(min(90.0, float(ct)), 0, 90, py0, py1)
        views = max(1, int(a.get("views") or 1))
        rad = int(clamp(math.log10(views) * 2.1, 6, 16))
        draw.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=(56, 189, 248), outline=(224, 242, 254), width=1)
        draw.text((cx + rad + 4, cy - 6), str(bn.get("label") or "")[:18], fill=(186, 230, 253))

    own_pts = []
    for on in own_nodes:
        a = on.get("attrs") or {}
        mv = a.get("movementScore")
        if mv is None:
            continue
        ct = float(a.get("cutsPerMin") or 0)
        cx = map_x(float(mv), 0, 100, px0, px1)
        cy = map_y(min(90.0, ct), 0, 90, py0, py1)
        own_pts.append((cx, cy, a.get("projectId") or on.get("label") or ""))
    for i in range(1, len(own_pts)):
        draw.line([own_pts[i - 1][0], own_pts[i - 1][1], own_pts[i][0], own_pts[i][1]], fill=(245, 158, 11), width=2)
    for cx, cy, lbl in own_pts:
        draw_star(draw, cx, cy, 10, fill=(245, 158, 11), outline=(255, 251, 235))
        draw.text((cx + 12, cy - 6), str(lbl)[:18], fill=(253, 230, 138))

    # ---------------- Panel 2: Brightness (Luma) vs Saturation ----------------
    bx0, by0, bx1, by1 = 880, 128, 1544, 464
    draw.text((828, 88), "2. ART STYLE & BRIGHTNESS DNA (Mean Luma vs Color Saturation)", fill=(56, 189, 248))
    draw.line([bx0, by1, bx1, by1], fill=(71, 85, 105), width=2)
    draw.line([bx0, by0, bx0, by1], fill=(71, 85, 105), width=2)

    for lum in (30, 60, 90, 120, 150, 180):
        gx = map_x(lum, 20, 190, bx0, bx1)
        draw.line([gx, by0, gx, by1], fill=(30, 41, 64), width=1)
        draw.text((gx - 8, by1 + 6), str(lum), fill=(148, 163, 184))
    for sat_i in (20, 40, 60, 80):
        sat = sat_i / 100.0
        gy = map_y(sat, 0.1, 0.9, by0, by1)
        draw.line([bx0, gy, bx1, gy], fill=(30, 41, 64), width=1)
        draw.text((bx0 - 36, gy - 6), f"{sat:.1f}", fill=(148, 163, 184))

    lr = bp.get("targetLumaRange") or [70, 110]
    lx0 = map_x(lr[0], 20, 190, bx0, bx1)
    lx1 = map_x(lr[1], 20, 190, bx0, bx1)
    sy0 = map_y(0.65, 0.1, 0.9, by0, by1)
    sy1 = map_y(0.40, 0.1, 0.9, by0, by1)
    draw.rectangle([lx0, sy0, lx1, sy1], outline=(34, 197, 94), width=1)
    draw.text((lx0 + 4, sy0 + 4), "LUMA SWEET SPOT", fill=(74, 222, 128))

    for bn in bench_nodes:
        a = bn.get("attrs") or {}
        lum = a.get("meanLuma")
        sat = a.get("meanSaturation")
        if lum is None or sat is None:
            continue
        cx = map_x(float(lum), 20, 190, bx0, bx1)
        cy = map_y(float(sat), 0.1, 0.9, by0, by1)
        draw.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=(56, 189, 248), outline=(224, 242, 254), width=1)
        draw.text((cx + 10, cy - 6), f"{a.get('artStyleClass','')[:10]}", fill=(186, 230, 253))

    for on in own_nodes:
        a = on.get("attrs") or {}
        lum = a.get("meanLuma")
        sat = a.get("meanSaturation")
        if lum is None or sat is None:
            continue
        cx = map_x(float(lum), 20, 190, bx0, bx1)
        cy = map_y(float(sat), 0.1, 0.9, by0, by1)
        draw_star(draw, cx, cy, 9, fill=(245, 158, 11), outline=(255, 251, 235))
        draw.text((cx + 11, cy - 6), str(a.get("projectId") or "")[:16], fill=(253, 230, 138))

    # ---------------- Panel 3: Chronological Learning Trajectory ----------------
    draw.text((40, 538), "3. OUR CHANNEL CHRONOLOGICAL LEARNING TRAJECTORY (MoveScore + Duration)", fill=(245, 158, 11))
    shown_prog = [p for p in progress if p.get("movementScore") is not None or (p.get("durationSec") or 0) > 10][-6:]
    if not shown_prog:
        draw.text((46, 620), "No rendered channel Shorts recorded yet.", fill=(148, 163, 184))
    else:
        col_w = max(86, min(115, 700 // max(1, len(shown_prog))))
        base_y = 875
        max_bar_h = 260
        draw.line([52, base_y, 760, base_y], fill=(71, 85, 105), width=2)
        target_y = base_y - int((float(bp.get("minMovementScore") or 70) / 100.0) * max_bar_h)
        draw.line([52, target_y, 760, target_y], fill=(34, 197, 94), width=1)
        draw.text((620, target_y - 14), f"Target >= {bp.get('minMovementScore', 70)}", fill=(74, 222, 128))

        for idx, rec in enumerate(shown_prog):
            x_left = 68 + idx * col_w
            mv = float(rec.get("movementScore") or 0)
            dur = float(rec.get("durationSec") or 0)
            bar_h = int(clamp(mv / 100.0, 0.02, 1.0) * max_bar_h)
            fill_c = (34, 197, 94) if rec.get("lifeRulesEnforced") else (245, 158, 11)
            draw.rectangle([x_left, base_y - bar_h, x_left + 36, base_y], fill=fill_c, outline=(248, 250, 252), width=1)
            draw.text((x_left + 2, base_y - bar_h - 15), f"{int(round(mv))}", fill=(248, 250, 252))
            draw.text((x_left, base_y + 8), str(rec.get("projectId") or "")[:11], fill=(203, 213, 225))
            draw.text((x_left, base_y + 24), f"{dur:.0f}s | L:{rec.get('meanLuma') or '-'}", fill=(148, 163, 184))

    # ---------------- Panel 4: Correlations, Combos & Next Blueprint ----------------
    draw.text((828, 538), "4. FEATURE CORRELATIONS & NEXT-VIDEO LEARNED BLUEPRINT", fill=(56, 189, 248))
    ry = 568
    draw.text((828, ry), "Top View Correlations (Pearson r):", fill=(248, 250, 252))
    ry += 22
    for c in corrs[:4]:
        line = f"  * {c.get('label')}: r={c.get('pearsonR')} (top50%={c.get('topHalfMedian')} vs bot50%={c.get('bottomHalfMedian')})"
        draw.text((828, ry), line[:92], fill=(186, 230, 253))
        ry += 20

    ry += 10
    draw.text((828, ry), "Top Winning Combos:", fill=(248, 250, 252))
    ry += 22
    for cb in combos[:3]:
        line = f"  * {cb.get('topicCluster')} + {cb.get('artStyleClass')} + {cb.get('narrativeArchetype')} (views={int(cb.get('medianViews') or 0):,}, move={cb.get('medianMovementScore')})"
        draw.text((828, ry), line[:94], fill=(167, 243, 208))
        ry += 20

    ry += 12
    draw.text((828, ry), "NEXT-VIDEO DATA-TRAINED BLUEPRINT:", fill=(245, 158, 11))
    ry += 22
    for d in (bp.get("recommendedDirectives") or [])[:5]:
        draw.text((828, ry), f"  -> {str(d)[:90]}", fill=(253, 230, 138))
        ry += 20

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    img.save(out_path, "PNG")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Render Cross-Video Learning Intelligence Dashboard PNG.")
    parser.add_argument("--input", required=True, help="Path to learning-graph.json")
    parser.add_argument("--out", required=True, help="Output PNG dashboard path")
    args = parser.parse_args(argv if argv is not None else sys.argv[1:])

    with open(args.input, "r", encoding="utf-8") as fh:
        graph = json.load(fh)
    render_dashboard(graph, args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
