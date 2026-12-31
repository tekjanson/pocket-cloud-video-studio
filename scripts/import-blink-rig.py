#!/usr/bin/env python3
"""
Convert a Blink the End packed-atlas 2.5D rig (rigs/<rigId>-rig.json + <rigId>-parts.png)
into a StageKit v2 valid rig manifest with cropped RGBA part sprites and a QA preview sheet.

Usage:
  python3 import-blink-rig.py --blink-rig <path/to/rig.json> --out-dir <out> --name <rigId>
"""

import argparse
import json
import math
import os
import subprocess
import sys

from PIL import Image, ImageDraw

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ARTICULATION_JS = os.path.normpath(os.path.join(SCRIPT_DIR, "..", "lib", "articulation-engine.js"))


def load_blueprint(family_id):
    cmd = [
        "node",
        "-e",
        f'const a=require({json.dumps(ARTICULATION_JS)});console.log(JSON.stringify(a.getAnatomyBlueprint({json.dumps(family_id)})));',
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return json.loads(res.stdout.strip())


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def build_part_bones(part_id, kind, sock_uv, tip_uv, aspect):
    sx, sy = float(sock_uv[0]), float(sock_uv[1])
    tx, ty = float(tip_uv[0]), float(tip_uv[1])
    if math.hypot(tx - sx, (ty - sy) * aspect) < 0.05:
        sx, sy = 0.5, 0.18
        tx, ty = 0.5, 0.88
    sock_clean = [round(sx, 4), round(sy, 4)]
    tip_clean = [round(tx, 4), round(ty, 4)]

    if kind == "ik-leg":
        knee_bias = 0.06 if str(part_id).lower() == "leg" else 0.03
        mx = clamp((sx + tx) * 0.5 + knee_bias, 0.05, 0.95)
        my = clamp((sy + ty) * 0.5, 0.05, 0.95)
        mid_uv = [round(mx, 4), round(my, 4)]
        bones = [
            {
                "id": f"{part_id}-upper",
                "parentId": None,
                "head": sock_clean,
                "tail": mid_uv,
                "minRotDeg": -155,
                "maxRotDeg": 155,
                "blendRadius": 0.16,
                "dragGain": 0.014,
                "depthIndex": 0,
            },
            {
                "id": f"{part_id}-lower",
                "parentId": f"{part_id}-upper",
                "head": mid_uv,
                "tail": tip_clean,
                "minRotDeg": -155,
                "maxRotDeg": 155,
                "blendRadius": 0.15,
                "dragGain": 0.024,
                "depthIndex": 1,
            },
        ]
    elif kind == "spring-tail":
        p1 = [round(sx + (tx - sx) * 0.34, 4), round(sy + (ty - sy) * 0.34, 4)]
        p2 = [round(sx + (tx - sx) * 0.68, 4), round(sy + (ty - sy) * 0.68, 4)]
        mid_uv = p1
        bones = [
            {
                "id": f"{part_id}-0",
                "parentId": None,
                "head": sock_clean,
                "tail": p1,
                "minRotDeg": -65,
                "maxRotDeg": 65,
                "blendRadius": 0.28,
                "dragGain": 0.022,
                "depthIndex": 0,
            },
            {
                "id": f"{part_id}-1",
                "parentId": f"{part_id}-0",
                "head": p1,
                "tail": p2,
                "minRotDeg": -75,
                "maxRotDeg": 75,
                "blendRadius": 0.26,
                "dragGain": 0.036,
                "depthIndex": 1,
            },
            {
                "id": f"{part_id}-2",
                "parentId": f"{part_id}-1",
                "head": p2,
                "tail": tip_clean,
                "minRotDeg": -85,
                "maxRotDeg": 85,
                "blendRadius": 0.24,
                "dragGain": 0.048,
                "depthIndex": 2,
            },
        ]
    else:
        mid_uv = [round((sx + tx) * 0.5, 4), round((sy + ty) * 0.5, 4)]
        is_ring = "ring" in str(part_id).lower()
        bones = [
            {
                "id": f"{part_id}-inner",
                "parentId": None,
                "head": sock_clean,
                "tail": mid_uv,
                "minRotDeg": -360 if is_ring else -95,
                "maxRotDeg": 360 if is_ring else 95,
                "blendRadius": 0.3,
                "dragGain": 0.02,
                "depthIndex": 0,
            },
            {
                "id": f"{part_id}-tip",
                "parentId": f"{part_id}-inner",
                "head": mid_uv,
                "tail": tip_clean,
                "minRotDeg": -360 if is_ring else -85,
                "maxRotDeg": 360 if is_ring else 85,
                "blendRadius": 0.28,
                "dragGain": 0.038,
                "depthIndex": 1,
            },
        ]

    l1 = math.hypot(mid_uv[0] - sock_clean[0], (mid_uv[1] - sock_clean[1]) * aspect)
    l2 = math.hypot(tip_clean[0] - mid_uv[0], (tip_clean[1] - mid_uv[1]) * aspect)
    u_dx = mid_uv[0] - sock_clean[0]
    u_dy = (mid_uv[1] - sock_clean[1]) * aspect
    l_dx = tip_clean[0] - mid_uv[0]
    l_dy = (tip_clean[1] - mid_uv[1]) * aspect
    upper_deg = math.degrees(math.atan2(u_dy, u_dx))
    lower_deg = math.degrees(math.atan2(l_dy, l_dx))
    rel_deg = ((lower_deg - upper_deg + 180.0) % 360.0) - 180.0
    rest_bend_dir = 1 if rel_deg <= 0.0 else -1
    return {
        "socketUV": sock_clean,
        "midUV": mid_uv,
        "tipUV": tip_clean,
        "bones": bones,
        "L1Norm": round(l1, 4),
        "L2Norm": round(l2, 4),
        "totalLenNorm": round(l1 + l2, 4),
        "restAngleDeg": round(math.degrees(math.atan2((tip_clean[1] - sock_clean[1]) * aspect, tip_clean[0] - sock_clean[0])), 2),
        "restBendDir": rest_bend_dir,
        "restKneeDeg": round(abs(rel_deg), 2),
    }


def render_qa_sheet(name, family_id, part_imgs, out_path):
    cards = []
    for pid, im in part_imgs.items():
        thumb = im.copy()
        thumb.thumbnail((220, 220), Image.Resampling.LANCZOS)
        cw = max(140, thumb.width + 20)
        ch = max(140, thumb.height + 42)
        card = Image.new("RGBA", (cw, ch), (22, 30, 46, 255))
        draw = ImageDraw.Draw(card)
        draw.text((10, 8), f"{pid} ({im.width}x{im.height})", fill=(226, 232, 240, 255))
        px = (cw - thumb.width) // 2
        py = 30 + (ch - 38 - thumb.height) // 2
        card.alpha_composite(thumb, (px, py))
        cards.append(card)
    if not cards:
        return
    sheet_w = max(640, sum(c.width + 12 for c in cards) + 12)
    sheet_h = max(c.height for c in cards) + 52
    sheet = Image.new("RGBA", (sheet_w, sheet_h), (11, 17, 32, 255))
    sd = ImageDraw.Draw(sheet)
    sd.text((14, 12), f"BLINK RIG IMPORT QA: {name} [{family_id}] — {len(cards)} parts", fill=(248, 250, 252, 255))
    x = 12
    for c in cards:
        sheet.alpha_composite(c, (x, 38))
        x += c.width + 12
    sheet.convert("RGB").save(out_path)


def main():
    ap = argparse.ArgumentParser(description="Convert a Blink the End packed-atlas rig into StageKit v2 format")
    ap.add_argument("--blink-rig", required=True, help="Path to Blink *-rig.json manifest")
    ap.add_argument("--out-dir", required=True, help="Output directory for StageKit v2 rig files")
    ap.add_argument("--name", required=True, help="Target rigId name")
    args = ap.parse_args()

    rig_path = os.path.abspath(args.blink_rig)
    if not os.path.isfile(rig_path):
        print(f"ERROR: Blink rig not found: {rig_path}", file=sys.stderr)
        sys.exit(1)

    with open(rig_path, "r", encoding="utf-8") as fh:
        meta = json.load(fh)

    family_id = str(meta.get("family") or "hero_humanoid_25d").strip()
    bp = load_blueprint(family_id)
    atlas_name = str(meta.get("atlas") or "").strip()
    atlas_path = os.path.join(os.path.dirname(rig_path), os.path.basename(atlas_name))
    if not atlas_name or not os.path.isfile(atlas_path):
        print(f"ERROR: Blink rig atlas not found: {atlas_path}", file=sys.stderr)
        sys.exit(1)

    os.makedirs(args.out_dir, exist_ok=True)
    atlas_img = Image.open(atlas_path).convert("RGBA")
    raw_parts = meta.get("parts") or {}
    parts_meta = {}
    part_imgs = {}

    for pid, pm in raw_parts.items():
        ax = int(pm.get("ax", 0))
        ay = int(pm.get("ay", 0))
        aw = max(1, int(pm.get("aw", 1)))
        ah = max(1, int(pm.get("ah", 1)))
        crop_box = (
            max(0, min(atlas_img.width - 1, ax)),
            max(0, min(atlas_img.height - 1, ay)),
            max(1, min(atlas_img.width, ax + aw)),
            max(1, min(atlas_img.height, ay + ah)),
        )
        part_im = atlas_img.crop(crop_box)
        part_file = f"{args.name}-part-{pid}.png"
        part_im.save(os.path.join(args.out_dir, part_file))
        part_imgs[pid] = part_im

        cw, ch = part_im.size
        aspect = round(ch / float(max(1, cw)), 4)
        kind = str(pm.get("kind") or ("torso" if pid == "torso" else "ik-leg"))
        if pid == "torso" or kind == "torso":
            parts_meta[pid] = {
                "id": pid,
                "src": part_file,
                "kind": "torso",
                "width": cw,
                "height": ch,
                "aspect": aspect,
                "scaleToTorso": 1.0,
                "socketUV": [0.5, 0.5],
                "bones": bp.get("torsoBones", []),
            }
        else:
            raw_sock = pm.get("pivotUv") if isinstance(pm.get("pivotUv"), list) and len(pm.get("pivotUv")) >= 2 else [0.5, 0.18]
            raw_tip = pm.get("tipUv") if isinstance(pm.get("tipUv"), list) and len(pm.get("tipUv")) >= 2 else [0.5, 0.88]
            fit = build_part_bones(pid, kind, raw_sock, raw_tip, aspect)
            target_len = float(pm.get("targetLenToTorsoW") or 0.7)
            if bp["id"] == "hero_humanoid_25d":
                humanoid_scales = {"leg": 0.72, "arm": 0.52, "scarf": 1.05}
                scale_to_torso = humanoid_scales.get(pid, round(clamp(target_len * 0.65, 0.25, 1.6), 4))
            elif bp["id"] == "steward_gimbal":
                scale_to_torso = round(clamp(target_len, 0.25, 1.8), 4)
            else:
                scale_to_torso = round(clamp(target_len * 0.55, 0.22, 1.6), 4)
            parts_meta[pid] = {
                "id": pid,
                "src": part_file,
                "kind": kind,
                "width": cw,
                "height": ch,
                "aspect": aspect,
                "scaleToTorso": scale_to_torso,
                **fit,
            }

    if bp["id"] == "hero_humanoid_25d":
        canvas_aspect = 1.55
        torso_w_norm = 0.24
        torso_center_norm = [0.5, 0.44]
        torso_part = parts_meta.get("torso") or {}
        leg_part = parts_meta.get("leg") or {}
        hip_sock = (bp.get("sockets") or {}).get("hip-near") or {}
        hip_uv_y = float((hip_sock.get("uv") or [0.44, 0.80])[1])
        torso_aspect = float(torso_part.get("aspect") or 2.18)
        th_norm = torso_w_norm * torso_aspect
        ty0_norm = torso_center_norm[1] * canvas_aspect - th_norm * 0.5
        hip_y_norm = ty0_norm + hip_uv_y * th_norm
        leg_w_norm = torso_w_norm * float(leg_part.get("scaleToTorso") or 0.72)
        leg_reach_norm = (float(leg_part.get("L1Norm") or 1.4) + float(leg_part.get("L2Norm") or 1.4)) * leg_w_norm
        foot_y_rest = hip_y_norm + leg_reach_norm * 0.975
        foot_baseline_norm = round(clamp(foot_y_rest / canvas_aspect, 0.70, 0.95), 4)
    elif bp["id"] == "steward_gimbal":
        canvas_aspect = 1.0
        torso_w_norm = 0.40
        torso_center_norm = [0.5, 0.50]
        foot_baseline_norm = 0.88
    else:
        canvas_aspect = 1.0
        torso_w_norm = 0.36
        torso_center_norm = [0.5, 0.48]
        foot_baseline_norm = 0.88

    manifest = {
        "version": 2,
        "creatureId": args.name,
        "family": bp["id"],
        "anatomy": bp.get("anatomy", "biped"),
        "gaitType": meta.get("defaultGait") or bp.get("defaultGait", "biped-walk"),
        "defaultLocomotion": bp.get("defaultLocomotion", "ground-walker"),
        "defaultTemperament": bp.get("defaultTemperament", "focused"),
        "canvasAspect": canvas_aspect,
        "torsoWidthNorm": torso_w_norm,
        "torsoCenterNorm": torso_center_norm,
        "footBaselineNorm": foot_baseline_norm,
        "sockets": bp.get("sockets", {}),
        "eyes": meta.get("eyes") if isinstance(meta.get("eyes"), list) and meta.get("eyes") else bp.get("eyes", []),
        "parts": parts_meta,
        "layers": bp.get("layers", []),
        "source": "blink-the-end",
    }

    rig_out_path = os.path.join(args.out_dir, f"{args.name}-rig.json")
    with open(rig_out_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)

    qa_out_path = os.path.join(args.out_dir, f"{args.name}-rig-qa.png")
    render_qa_sheet(args.name, bp["id"], part_imgs, qa_out_path)

    print(f"RIG_MANIFEST: {rig_out_path}")
    print(f"RIG_QA: {qa_out_path}")


if __name__ == "__main__":
    main()
