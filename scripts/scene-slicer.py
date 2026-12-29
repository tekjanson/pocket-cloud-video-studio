#!/usr/bin/env python3
"""
2.5D Spatial Background Slicer & Scene Map generator (pure Python + Pillow).

Chunks a flat painted backdrop into:
  - <name>-far.jpg         : background shifted/cropped so walkableFloor sits at the ideal vertical band
  - <name>-occluder-fg.png : soft-feathered RGBA foreground rock/coral ledges rendered in front of fighters
  - <name>-map.json        : explicit walkableFloor, physical walls, occluders, and combat anchors
  - <name>-map-qa.png      : visual overlay QA sheet (floor=green, walls=red, occluder=cyan, captions=yellow)

Usage:
  python3 scene-slicer.py --input bg-arena-clash.jpg --spec arena-clash-spec.json --out-dir assets --name arena-clash
"""

import argparse
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFilter


def shift_and_fit(img, target_w, target_h, bg_shift_y_norm=0.0):
    """Resize/crop to target [W, H] with subtle overscale so shifting vertically never exposes stretched edges."""
    sw, sh = img.size
    overscale = 1.0 + abs(bg_shift_y_norm) * 2.1 + 0.02
    scale = max(target_w / float(sw), target_h / float(sh)) * overscale
    nw, nh = int(round(sw * scale)), int(round(sh * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS).convert("RGBA")

    shift_px = int(round(bg_shift_y_norm * target_h))
    canvas = Image.new("RGBA", (target_w, target_h), (8, 12, 22, 255))
    paste_x = (target_w - nw) // 2
    paste_y = (target_h - nh) // 2 + shift_px
    # Clamp cleanly inside source bounds so zero stretched bars ever appear
    paste_y = min(0, max(target_h - nh, paste_y))
    canvas.paste(resized, (paste_x, paste_y))
    return canvas


def build_occluder_layer(far_rgba, occluders):
    w, h = far_rgba.size
    combined_mask = Image.new("L", (w, h), 0)
    for occ in occluders or []:
        pts_norm = occ.get("polygon", [])
        if len(pts_norm) < 3:
            continue
        m = Image.new("L", (w, h), 0)
        pts = [(float(p[0]) * w, float(p[1]) * h) for p in pts_norm]
        ImageDraw.Draw(m).polygon(pts, fill=255)
        feather = float(occ.get("featherPx", 8))
        if feather > 0:
            m = m.filter(ImageFilter.GaussianBlur(radius=feather * 0.5))
        # Pixelwise max combine
        b1 = combined_mask.tobytes()
        b2 = m.tobytes()
        combined_mask = Image.frombytes("L", (w, h), bytes(a if a > b else b for a, b in zip(b1, b2)))
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(far_rgba, (0, 0), combined_mask)
    return out, combined_mask


def eval_surface_y_norm(surface, x_norm):
    """Evaluate sloped floorCurve polyline if present, else interpolate yMinNorm..yMaxNorm at defaultDepthZ."""
    curve = surface.get("floorCurve")
    if isinstance(curve, list) and len(curve) >= 2:
        pts = sorted([[float(p[0]), float(p[1])] for p in curve], key=lambda p: p[0])
        if x_norm <= pts[0][0]:
            return pts[0][1]
        if x_norm >= pts[-1][0]:
            return pts[-1][1]
        for i in range(len(pts) - 1):
            x0, y0 = pts[i]
            x1, y1 = pts[i + 1]
            if x0 <= x_norm <= x1:
                t = (x_norm - x0) / max(1e-6, x1 - x0)
                return y0 + (y1 - y0) * t
    return float(surface.get("defaultFootYNorm", (surface["yMinNorm"] + surface["yMaxNorm"]) * 0.5))


def build_ground_tuft_layer(far_rgba, surface, tuft_spec):
    """Extract a feathered micro-foreground grass/moss/clover strip tracking surface floorCurve."""
    w, h = far_rgba.size
    x0 = max(0, int(round(float(tuft_spec.get("xMinNorm", surface.get("xMinNorm", 0.08))) * w)))
    x1 = min(w, int(round(float(tuft_spec.get("xMaxNorm", surface.get("xMaxNorm", 0.92))) * w)))
    height_px = max(8, int(round(float(tuft_spec.get("heightPx", 28)))))
    y_offset_px = float(tuft_spec.get("yOffsetPx", -5))
    tooth_amp = float(tuft_spec.get("toothAmpPx", 6))
    feather_top = max(1.0, float(tuft_spec.get("featherTopPx", 4)))
    feather_bot = max(1.0, float(tuft_spec.get("featherBottomPx", 10)))
    feather_side = max(1.0, float(tuft_spec.get("featherSidePx", 18)))
    seed = float(tuft_spec.get("seed", 0.0))

    mask = Image.new("L", (w, h), 0)
    px = mask.load()
    span = max(1, x1 - x0)
    for x in range(x0, x1):
        xn = x / float(max(1, w))
        base_y = eval_surface_y_norm(surface, xn) * h + y_offset_px
        # Multi-harmonic ragged grass/moss/clover silhouette
        tooth = tooth_amp * (
            0.55 * math.sin(x * 0.21 + seed * 1.7)
            + 0.30 * math.sin(x * 0.53 + 1.3 + seed * 2.3)
            + 0.15 * math.cos(x * 1.07 + 2.7 + seed * 3.1)
        )
        y_top = base_y + tooth
        y_bot = base_y + height_px
        side_fade = min(1.0, (x - x0) / feather_side, (x1 - 1 - x) / feather_side)
        side_fade = max(0.0, side_fade)
        iy0 = max(0, int(math.floor(y_top - feather_top)))
        iy1 = min(h, int(math.ceil(y_bot + 1)))
        for y in range(iy0, iy1):
            if y < y_top:
                va = max(0.0, 1.0 - (y_top - y) / feather_top)
            elif y > y_bot - feather_bot:
                va = max(0.0, (y_bot - y) / feather_bot)
            else:
                va = 1.0
            a = int(round(max(0.0, min(1.0, va * side_fade)) * 255))
            if a > 0:
                px[x, y] = a

    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(far_rgba, (0, 0), mask)
    return out


def build_qa_sheet(far_rgba, occ_mask, scene_map, out_path):
    w, h = far_rgba.size
    qa = far_rgba.copy()
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)

    wf = scene_map["walkableFloor"]
    # Green walkable floor band
    fx0 = int(round(wf["xMinNorm"] * w))
    fx1 = int(round(wf["xMaxNorm"] * w))
    fy0 = int(round(wf["yMinNorm"] * h))
    fy1 = int(round(wf["yMaxNorm"] * h))
    od.rectangle([fx0, fy0, fx1, fy1], fill=(34, 197, 94, 62), outline=(74, 222, 128, 255), width=3)
    curve = wf.get("floorCurve")
    if isinstance(curve, list) and len(curve) >= 2:
        cpts = [(int(round(p[0] * w)), int(round(p[1] * h))) for p in curve]
        od.line(cpts, fill=(134, 239, 172, 255), width=4)
    else:
        dfy = int(round(wf["defaultFootYNorm"] * h))
        od.line([fx0, dfy, fx1, dfy], fill=(134, 239, 172, 255), width=3)
    od.text((fx0 + 10, fy0 + 6), f"FLOOR y={wf['yMinNorm']:.2f}-{wf['yMaxNorm']:.2f}", fill=(220, 252, 231, 255))

    # Secondary named surfaces / perches (violet/magenta lines)
    for sname, sdef in (scene_map.get("surfaces") or {}).items():
        if sname == "floor":
            continue
        sx0 = int(round(sdef.get("xMinNorm", 0.08) * w))
        sx1 = int(round(sdef.get("xMaxNorm", 0.92) * w))
        scurve = sdef.get("floorCurve")
        if isinstance(scurve, list) and len(scurve) >= 2:
            cpts = [(int(round(p[0] * w)), int(round(p[1] * h))) for p in scurve]
            od.line(cpts, fill=(192, 132, 252, 255), width=4)
            od.text((cpts[0][0] + 6, cpts[0][1] - 18), f"SURFACE: {sname}", fill=(243, 232, 255, 255))
        else:
            sy = int(round(eval_surface_y_norm(sdef, 0.5) * h))
            od.line([sx0, sy, sx1, sy], fill=(192, 132, 252, 255), width=4)
            od.text((sx0 + 6, sy - 18), f"SURFACE: {sname}", fill=(243, 232, 255, 255))

    # Yellow caption safe trench
    cap = scene_map.get("captionLane", {"yMinNorm": 0.75, "yMaxNorm": 0.89})
    cy0, cy1 = int(round(cap["yMinNorm"] * h)), int(round(cap["yMaxNorm"] * h))
    od.rectangle([24, cy0, w - 24, cy1], fill=(250, 204, 21, 52), outline=(253, 224, 71, 230), width=2)
    od.text((34, cy0 + 8), f"CAPTION TRENCH y={cap['yMinNorm']:.2f}-{cap['yMaxNorm']:.2f}", fill=(254, 249, 195, 255))

    # Cyan foreground occluder tint
    cyan = Image.new("RGBA", (w, h), (56, 189, 248, 0))
    cyan.putalpha(occ_mask.point(lambda p: int(p * 0.42)))
    qa = Image.alpha_composite(qa, cyan)
    qa = Image.alpha_composite(qa, ov)

    # Red vertical walls
    walls = scene_map["walls"]
    dl = ImageDraw.Draw(qa)
    for label, xn in (("LEFT WALL", walls["leftXNorm"]), ("RIGHT WALL", walls["rightXNorm"])):
        wx = int(round(xn * w))
        dl.line([wx, int(h * 0.25), wx, int(h * 0.74)], fill=(239, 68, 68, 255), width=4)
        tx = wx + 8 if wx < w // 2 else wx - 110
        dl.text((tx, int(h * 0.28)), label, fill=(254, 202, 202, 255))

    # Anchor dots
    for k, anc in scene_map.get("anchors", {}).items():
        ax = int(round(anc["xNorm"] * w))
        ay = int(round(anc["yNorm"] * h))
        dl.ellipse([ax - 7, ay - 7, ax + 7, ay + 7], fill=(250, 204, 21, 255), outline=(15, 23, 42, 255), width=2)
        dl.text((ax - 22, ay - 22), k, fill=(255, 255, 255, 255))

    qa.convert("RGB").save(out_path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True)
    ap.add_argument("--spec", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--name", required=True)
    args = ap.parse_args()

    with open(args.spec, "r", encoding="utf-8") as fh:
        spec = json.load(fh)

    w, h = spec.get("logicalSize", [720, 1280])
    bg_shift = float(spec.get("bgShiftYNorm", 0.0))
    os.makedirs(args.out_dir, exist_ok=True)

    src = Image.open(args.input).convert("RGBA")
    far_rgba = shift_and_fit(src, w, h, bg_shift_y_norm=bg_shift)
    occ_rgba, occ_mask = build_occluder_layer(far_rgba, spec.get("occluders", []))

    far_name = f"{args.name}-far.jpg"
    occ_name = f"{args.name}-occluder-fg.png"
    qa_name = f"{args.name}-map-qa.png"
    map_name = f"{args.name}-map.json"

    far_rgba.convert("RGB").save(os.path.join(args.out_dir, far_name), quality=92)
    occ_rgba.save(os.path.join(args.out_dir, occ_name))

    surfaces = spec.get("surfaces", {"floor": spec["walkableFloor"]})
    ground_tufts_out = []
    for idx, tspec in enumerate(spec.get("groundTufts", []) or []):
        tid = str(tspec.get("id") or f"tuft-{idx}")
        sname = str(tspec.get("surface") or "floor")
        surf = surfaces.get(sname) or spec["walkableFloor"]
        tuft_img = build_ground_tuft_layer(far_rgba, surf, tspec)
        tuft_name = f"{args.name}-tuft-{tid}.png"
        tuft_path = os.path.join(args.out_dir, tuft_name)
        tuft_img.save(tuft_path)
        ground_tufts_out.append({
            "id": tid,
            "surface": sname,
            "src": tuft_name,
            "zIndex": int(tspec.get("zIndex", 18)),
        })
        print(f"TUFT: {tuft_path}")

    scene_map = {
        "version": 1,
        "name": args.name,
        "source": os.path.basename(args.input),
        "logicalSize": [w, h],
        "farPlate": far_name,
        "occluderPlate": occ_name,
        "bgShiftYNorm": bg_shift,
        "biome": spec.get("biome", "forest-floor"),
        "lighting": spec.get("lighting", {}),
        "walkableFloor": spec["walkableFloor"],
        "surfaces": surfaces,
        "walls": spec["walls"],
        "captionLane": spec.get("captionLane", {"yMinNorm": 0.75, "yMaxNorm": 0.89}),
        "occluders": spec.get("occluders", []),
        "groundTufts": ground_tufts_out,
        "anchors": spec.get("anchors", {}),
    }

    with open(os.path.join(args.out_dir, map_name), "w", encoding="utf-8") as fh:
        json.dump(scene_map, fh, indent=2)

    qa_path = os.path.join(args.out_dir, qa_name)
    build_qa_sheet(far_rgba, occ_mask, scene_map, qa_path)
    print(f"SCENE_MAP: {os.path.join(args.out_dir, map_name)}")
    print(f"FAR: {os.path.join(args.out_dir, far_name)}")
    print(f"OCCLUDER: {os.path.join(args.out_dir, occ_name)}")
    print(f"QA: {qa_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
