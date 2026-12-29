#!/usr/bin/env python3
"""
Generic 2D Creature Anatomy Sheet Auto-Slicer, Geodesic Skeleton Fitter & Rig QA Compiler.

Takes ANY creature painted on a standardized 2x2 #00FF00 chroma-key anatomy sheet
(or individual part sprites via --parts slot=file,...), extracts crisp despilled RGBA
sub-meshes, fits 2-bone IK chains / 3-bone spring chains / torso spine bones via
geodesic BFS inside the opaque silhouette, normalizes part scales relative to the torso,
emits <name>-part-*.png + <name>-rig.json, and renders a 2-row <name>-rig-qa.png with
4 software-composited torture poses (Rest, Scissor Crossing Stride, Deep Knee Bend, Leap).

Pure Python 3 + Pillow (loads single-source blueprints from lib/articulation-engine.js).
"""

import argparse
import json
import math
import os
import subprocess
import sys
from collections import deque
from statistics import median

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


def sample_border_rgb(px, w, h):
    rs, gs, bs = [], [], []
    step = max(1, min(w, h) // 160)
    for y in range(0, h, step):
        for x in (0, 2, w - 3, w - 1):
            if 0 <= x < w:
                r, g, b, _ = px[x, y]
                rs.append(r); gs.append(g); bs.append(b)
    for x in range(0, w, step):
        for y in (0, 2, h - 3, h - 1):
            if 0 <= y < h:
                r, g, b, _ = px[x, y]
                rs.append(r); gs.append(g); bs.append(b)
    if not rs:
        return (0, 255, 0)
    return (int(median(rs)), int(median(gs)), int(median(bs)))


def is_bg_pixel(r, g, b, bg_r, bg_g, bg_b):
    if g > 95 and (g - max(r, b)) > 28:
        return True
    dist = math.sqrt((r - bg_r) ** 2 + (g - bg_g) ** 2 + (b - bg_b) ** 2)
    if dist < 95 and g > r + 15 and g > b + 15:
        return True
    return False


def chroma_key_rgba(img, border_only=False):
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    bg_r, bg_g, bg_b = sample_border_rgb(px, w, h)

    visited = bytearray(w * h)
    bg_mask = bytearray(w * h)
    q = deque()

    def try_seed(x, y):
        idx = y * w + x
        if visited[idx]:
            return
        r, g, b, _ = px[x, y]
        if is_bg_pixel(r, g, b, bg_r, bg_g, bg_b):
            visited[idx] = 1
            bg_mask[idx] = 1
            q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if not visited[nidx]:
                    r, g, b, _ = px[nx, ny]
                    if is_bg_pixel(r, g, b, bg_r, bg_g, bg_b):
                        visited[nidx] = 1
                        bg_mask[nidx] = 1
                        q.append((nx, ny))

    if not border_only:
        for y in range(h):
            for x in range(w):
                idx = y * w + x
                if not bg_mask[idx]:
                    r, g, b, _ = px[x, y]
                    if g > 158 and (g - max(r, b)) > 72:
                        bg_mask[idx] = 1

    # Edge distance (up to 3px) for soft matting & green despill
    edge_dist = [99] * (w * h)
    eq = deque()
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg_mask[row + x]:
                edge_dist[row + x] = 0
                eq.append((x, y))
    while eq:
        cx, cy = eq.popleft()
        cd = edge_dist[cy * w + cx]
        if cd >= 3:
            continue
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if edge_dist[nidx] > cd + 1:
                    edge_dist[nidx] = cd + 1
                    eq.append((nx, ny))

    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            r, g, b, _ = px[x, y]
            if bg_mask[idx]:
                px[x, y] = (0, 0, 0, 0)
                continue
            d = edge_dist[idx]
            a = 255
            if d == 1:
                a = 178
                if g > max(r, b):
                    g = int(max(r, b) * 0.92 + g * 0.08)
            elif d == 2:
                a = 236
                if g > max(r, b) + 12:
                    g = int((max(r, b) + 12) * 0.65 + g * 0.35)
            elif d == 3 and g > max(r, b) + 28:
                g = int((max(r, b) + 22) * 0.55 + g * 0.45)
            px[x, y] = (r, g, b, a)
    return rgba


def crop_opaque(rgba, pad=10, max_dim=760):
    w, h = rgba.size
    alpha = rgba.split()[3]
    bbox = alpha.point(lambda p: 255 if p > 20 else 0).getbbox()
    if not bbox:
        return rgba
    x0 = max(0, bbox[0] - pad)
    y0 = max(0, bbox[1] - pad)
    x1 = min(w, bbox[2] + pad)
    y1 = min(h, bbox[3] + pad)
    out = rgba.crop((x0, y0, x1, y1))
    ow, oh = out.size
    if max(ow, oh) > max_dim:
        sc = max_dim / float(max(ow, oh))
        out = out.resize((max(16, int(round(ow * sc))), max(16, int(round(oh * sc)))), Image.Resampling.LANCZOS)
    return out


def extract_components(rgba, merge_gap_px=16, min_area_frac=0.0035):
    w, h = rgba.size
    # Work at reduced grid for fast robust component labeling & gap merging
    scale = max(1, int(math.ceil(max(w, h) / 480.0)))
    sw, sh = max(1, w // scale), max(1, h // scale)
    small_a = rgba.split()[3].resize((sw, sh), Image.Resampling.NEAREST)
    apx = small_a.load()
    mask = bytearray(sw * sh)
    fg_total = 0
    for y in range(sh):
        row = y * sw
        for x in range(sw):
            if apx[x, y] > 28:
                mask[row + x] = 1
                fg_total += 1
    if fg_total == 0:
        return []

    labels = [-1] * (sw * sh)
    comps = []
    for y in range(sh):
        for x in range(sw):
            idx = y * sw + x
            if not mask[idx] or labels[idx] >= 0:
                continue
            cid = len(comps)
            q = deque([(x, y)])
            labels[idx] = cid
            minx = maxx = x
            miny = maxy = y
            sx = sy = cnt = 0
            while q:
                cx, cy = q.popleft()
                cnt += 1
                sx += cx; sy += cy
                if cx < minx: minx = cx
                if cx > maxx: maxx = cx
                if cy < miny: miny = cy
                if cy > maxy: maxy = cy
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < sw and 0 <= ny < sh:
                        nidx = ny * sw + nx
                        if mask[nidx] and labels[nidx] < 0:
                            labels[nidx] = cid
                            q.append((nx, ny))
            comps.append({
                "ids": [cid],
                "area": cnt,
                "bbox": [minx, miny, maxx + 1, maxy + 1],
                "cx": sx / float(cnt),
                "cy": sy / float(cnt),
            })

    # Discard tiny dust specks
    min_area = max(12, int(fg_total * min_area_frac))
    comps = [c for c in comps if c["area"] >= min_area]

    # Merge nearby components (e.g., floating claw tip, whisker, or feather separated by small gap)
    gap = max(2, int(round(merge_gap_px / float(scale))))
    def boxes_close(a, b):
        return not (a[2] + gap < b[0] or b[2] + gap < a[0] or a[3] + gap < b[1] or b[3] + gap < a[1])

    merged = True
    while merged:
        merged = False
        for i in range(len(comps)):
            for j in range(i + 1, len(comps)):
                if boxes_close(comps[i]["bbox"], comps[j]["bbox"]):
                    a, b = comps[i], comps[j]
                    tot = a["area"] + b["area"]
                    comps[i] = {
                        "ids": a["ids"] + b["ids"],
                        "area": tot,
                        "bbox": [
                            min(a["bbox"][0], b["bbox"][0]),
                            min(a["bbox"][1], b["bbox"][1]),
                            max(a["bbox"][2], b["bbox"][2]),
                            max(a["bbox"][3], b["bbox"][3]),
                        ],
                        "cx": (a["cx"] * a["area"] + b["cx"] * b["area"]) / float(tot),
                        "cy": (a["cy"] * a["area"] + b["cy"] * b["area"]) / float(tot),
                    }
                    comps.pop(j)
                    merged = True
                    break
            if merged:
                break

    # Build isolated RGBA cutout per merged component (using full-res image masked by dilated component labels)
    results = []
    for c in comps:
        id_set = set(c["ids"])
        smask = Image.new("L", (sw, sh), 0)
        spx = smask.load()
        for y in range(sh):
            row = y * sw
            for x in range(sw):
                if labels[row + x] in id_set:
                    spx[x, y] = 255
        # Slight dilation in small-mask space protects soft antialiased edge pixels at full resolution
        fmask = smask.resize((w, h), Image.Resampling.NEAREST)
        from PIL import ImageFilter
        fmask = fmask.filter(ImageFilter.MaxFilter(5))
        bx0 = max(0, int(c["bbox"][0] * scale) - 12)
        by0 = max(0, int(c["bbox"][1] * scale) - 12)
        bx1 = min(w, int(c["bbox"][2] * scale) + 12)
        by1 = min(h, int(c["bbox"][3] * scale) + 12)
        part = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        part.paste(rgba, (0, 0), fmask)
        cropped = crop_opaque(part.crop((bx0, by0, bx1, by1)), pad=10)
        results.append({
            "img": cropped,
            "area": c["area"],
            "cxNorm": c["cx"] / float(sw),
            "cyNorm": c["cy"] / float(sh),
        })
    return results


def assign_quadrant_slots(comps, blueprint, spec_boxes=None, sheet_img=None):
    slots = blueprint["slots"]
    assigned = {}
    if spec_boxes and sheet_img is not None:
        w, h = sheet_img.size
        for slot in slots:
            sid = slot["id"]
            if sid in spec_boxes:
                b = spec_boxes[sid]
                sub = sheet_img.crop((int(b[0] * w), int(b[1] * h), int(b[2] * w), int(b[3] * h)))
                assigned[sid] = crop_opaque(sub, pad=10)
        return assigned

    if len(slots) == 1:
        if comps:
            best = max(comps, key=lambda c: c["area"])
            assigned[slots[0]["id"]] = best["img"]
        return assigned

    # Match each expected quadrant to the closest unassigned component centroid
    quad_centers = {"TL": (0.25, 0.25), "TR": (0.75, 0.25), "BL": (0.25, 0.75), "BR": (0.75, 0.75)}
    used = set()
    # Assign strictly by quadrant first, preferring closest component with largest area tie-break
    pairs = []
    for slot in slots:
        qc = quad_centers.get(slot["quadrant"], (0.5, 0.5))
        for i, c in enumerate(comps):
            dist = math.hypot(c["cxNorm"] - qc[0], c["cyNorm"] - qc[1])
            pairs.append((dist, slot["id"], i))
    pairs.sort(key=lambda x: x[0])
    for dist, sid, i in pairs:
        if sid in assigned or i in used:
            continue
        assigned[sid] = comps[i]["img"]
        used.add(i)
    return assigned


def _build_grid_mask(rgba, max_dim=96):
    w, h = rgba.size
    sc = min(1.0, max_dim / float(max(w, h)))
    gw, gh = max(12, int(round(w * sc))), max(12, int(round(h * sc)))
    alpha = rgba.split()[3].resize((gw, gh), Image.Resampling.BILINEAR)
    apx = alpha.load()
    grid = bytearray(gw * gh)
    pts = []
    for y in range(gh):
        row = y * gw
        for x in range(gw):
            if apx[x, y] > 32:
                grid[row + x] = 1
                pts.append((x, y))
    return gw, gh, grid, pts


def _pick_root_centroid(gw, gh, pts, kind, root_side="auto"):
    if not pts:
        return (gw * 0.5, gh * 0.2)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    minx, maxx = min(xs), max(xs)
    miny, maxy = min(ys), max(ys)
    span_x = max(1, maxx - minx)
    span_y = max(1, maxy - miny)

    side = root_side
    if side == "auto":
        if kind == "fk-wing":
            # Pick thicker side (left vs right) as wing shoulder root
            lw = [p for p in pts if p[0] <= minx + span_x * 0.18]
            rw = [p for p in pts if p[0] >= maxx - span_x * 0.18]
            l_span = (max(p[1] for p in lw) - min(p[1] for p in lw)) if lw else 0
            r_span = (max(p[1] for p in rw) - min(p[1] for p in rw)) if rw else 0
            side = "left" if l_span >= r_span * 0.85 else "right"
        elif kind == "spring-tail":
            # For mostly vertical tail-fans use bottom/top, for horizontal tails use left edge
            if span_y > span_x * 1.15:
                top_band = [p for p in pts if p[1] <= miny + span_y * 0.18]
                bot_band = [p for p in pts if p[1] >= maxy - span_y * 0.18]
                side = "bottom" if len(bot_band) <= len(top_band) * 1.15 else "top"
            else:
                side = "left"
        else:
            # Standard ik-leg / ik-arm: proximal shoulder/hip cap is at the top
            side = "top"

    if side == "top":
        band = [p for p in pts if p[1] <= miny + span_y * 0.18]
    elif side == "bottom":
        band = [p for p in pts if p[1] >= maxy - span_y * 0.18]
    elif side == "left":
        band = [p for p in pts if p[0] <= minx + span_x * 0.16]
    else:
        band = [p for p in pts if p[0] >= maxx - span_x * 0.16]
    if not band:
        band = pts
    rx = sum(p[0] for p in band) / float(len(band))
    ry = sum(p[1] for p in band) / float(len(band))
    # Pull root slightly inward toward body mass center so rounded cap pivots cleanly
    if side == "top":
        ry = min(maxy, ry + span_y * 0.05)
    elif side == "bottom":
        ry = max(miny, ry - span_y * 0.05)
    elif side == "left":
        rx = min(maxx, rx + span_x * 0.04)
    else:
        rx = max(minx, rx - span_x * 0.04)
    return (rx, ry), side


def fit_geodesic_limb_bones(rgba, kind="ik-leg", bone_prefix="limb", root_side="auto"):
    """
    Fit a 2-bone IK/FK chain (or 3-bone spring chain for spring-tail) strictly along
    connected opaque pixels using geodesic BFS from the rounded proximal socket cap.
    """
    gw, gh, grid, pts = _build_grid_mask(rgba, max_dim=96)
    if not pts:
        return {
            "socketUV": [0.5, 0.15],
            "tipUV": [0.5, 0.90],
            "bones": [
                {"id": f"{bone_prefix}-upper", "parentId": None, "head": [0.5, 0.15], "tail": [0.5, 0.52], "minRotDeg": -115, "maxRotDeg": 115, "blendRadius": 0.24, "dragGain": 0.014, "depthIndex": 0},
                {"id": f"{bone_prefix}-lower", "parentId": f"{bone_prefix}-upper", "head": [0.5, 0.52], "tail": [0.5, 0.90], "minRotDeg": -125, "maxRotDeg": 125, "blendRadius": 0.22, "dragGain": 0.022, "depthIndex": 1},
            ],
            "L1Norm": 0.37,
            "L2Norm": 0.38,
            "totalLenNorm": 0.75,
        }

    (rx, ry), resolved_side = _pick_root_centroid(gw, gh, pts, kind, root_side=root_side)
    # Snap root to nearest opaque pixel
    start = min(pts, key=lambda p: (p[0] - rx) ** 2 + (p[1] - ry) ** 2)
    sidx = start[1] * gw + start[0]

    dist = [-1] * (gw * gh)
    parent = [-1] * (gw * gh)
    q = deque([start])
    dist[sidx] = 0
    farthest = start
    max_d = 0
    dirs = [(-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0), (-1, -1, 1.414), (1, -1, 1.414), (-1, 1, 1.414), (1, 1, 1.414)]
    # Unweighted BFS hop distance + tie-break Euclidean from root
    while q:
        cx, cy = q.popleft()
        cidx = cy * gw + cx
        cd = dist[cidx]
        if cd > max_d:
            max_d = cd
            farthest = (cx, cy)
        for dx, dy, _ in dirs:
            nx, ny = cx + dx, cy + dy
            if 0 <= nx < gw and 0 <= ny < gh:
                nidx = ny * gw + nx
                if grid[nidx] and dist[nidx] < 0:
                    dist[nidx] = cd + 1
                    parent[nidx] = cidx
                    q.append((nx, ny))

    # Reconstruct geodesic path from start -> farthest tip
    path = []
    cur = farthest[1] * gw + farthest[0]
    while cur >= 0:
        path.append((cur % gw, cur // gw))
        cur = parent[cur]
    path.reverse()

    # Smooth path slightly with a moving average to keep joint at limb centerline
    if len(path) >= 5:
        smoothed = []
        win = max(2, len(path) // 14)
        for i in range(len(path)):
            lo = max(0, i - win)
            hi = min(len(path), i + win + 1)
            smoothed.append((
                sum(p[0] for p in path[lo:hi]) / float(hi - lo),
                sum(p[1] for p in path[lo:hi]) / float(hi - lo),
            ))
        path = smoothed

    def uv_at(frac):
        idx = max(0, min(len(path) - 1, int(round(frac * (len(path) - 1)))))
        return [round((path[idx][0] + 0.5) / float(gw), 4), round((path[idx][1] + 0.5) / float(gh), 4)]

    sock_uv = [round((start[0] + 0.5) / float(gw), 4), round((start[1] + 0.5) / float(gh), 4)]
    tip_uv = uv_at(1.0)
    # Use slight inset on proximal root for cleaner rounded socket overlap
    if len(path) >= 6:
        sock_uv = uv_at(0.05)

    w, h = rgba.size
    aspect = h / float(max(1, w))

    if kind == "spring-tail":
        p1 = uv_at(0.34)
        p2 = uv_at(0.68)
        bones = [
            {"id": f"{bone_prefix}-0", "parentId": None, "head": sock_uv, "tail": p1, "minRotDeg": -65, "maxRotDeg": 65, "blendRadius": 0.28, "dragGain": 0.022, "depthIndex": 0},
            {"id": f"{bone_prefix}-1", "parentId": f"{bone_prefix}-0", "head": p1, "tail": p2, "minRotDeg": -75, "maxRotDeg": 75, "blendRadius": 0.26, "dragGain": 0.036, "depthIndex": 1},
            {"id": f"{bone_prefix}-2", "parentId": f"{bone_prefix}-1", "head": p2, "tail": tip_uv, "minRotDeg": -85, "maxRotDeg": 85, "blendRadius": 0.24, "dragGain": 0.048, "depthIndex": 2},
        ]
        mid_uv = p1
    elif kind == "fk-wing":
        mid_uv = uv_at(0.46)
        bones = [
            {"id": f"{bone_prefix}-inner", "parentId": None, "head": sock_uv, "tail": mid_uv, "minRotDeg": -95, "maxRotDeg": 95, "blendRadius": 0.30, "dragGain": 0.020, "depthIndex": 0},
            {"id": f"{bone_prefix}-tip", "parentId": f"{bone_prefix}-inner", "head": mid_uv, "tail": tip_uv, "minRotDeg": -85, "maxRotDeg": 85, "blendRadius": 0.28, "dragGain": 0.038, "depthIndex": 1},
        ]
    else:
        # Peak-curvature elbow/knee/hock corner detection along 28%-68% of geodesic path
        n_path = len(path)
        mid_uv = uv_at(0.48)
        if n_path >= 10:
            k = max(3, n_path // 8)
            i_lo = max(k, int(round(n_path * 0.28)))
            i_hi = min(n_path - 1 - k, int(round(n_path * 0.68)))
            best_ang = 0.0
            best_idx = None
            for i in range(i_lo, i_hi + 1):
                v1x = (path[i][0] - path[i - k][0]) / float(gw)
                v1y = ((path[i][1] - path[i - k][1]) / float(gh)) * aspect
                v2x = (path[i + k][0] - path[i][0]) / float(gw)
                v2y = ((path[i + k][1] - path[i][1]) / float(gh)) * aspect
                n1 = math.hypot(v1x, v1y)
                n2 = math.hypot(v2x, v2y)
                if n1 < 1e-4 or n2 < 1e-4:
                    continue
                dot = max(-1.0, min(1.0, (v1x * v2x + v1y * v2y) / (n1 * n2)))
                ang = math.degrees(math.acos(dot))
                if ang > best_ang:
                    best_ang = ang
                    best_idx = i
            if best_idx is not None and best_ang >= 18.0:
                mid_uv = [
                    round((path[best_idx][0] + 0.5) / float(gw), 4),
                    round((path[best_idx][1] + 0.5) / float(gh), 4),
                ]
        bones = [
            {"id": f"{bone_prefix}-upper", "parentId": None, "head": sock_uv, "tail": mid_uv, "minRotDeg": -155, "maxRotDeg": 155, "blendRadius": 0.15, "dragGain": 0.014, "depthIndex": 0},
            {"id": f"{bone_prefix}-lower", "parentId": f"{bone_prefix}-upper", "head": mid_uv, "tail": tip_uv, "minRotDeg": -155, "maxRotDeg": 155, "blendRadius": 0.14, "dragGain": 0.024, "depthIndex": 1},
        ]

    # Measure normalized lengths in width-normalized sprite space (height scaled by aspect)
    l1 = math.hypot(mid_uv[0] - sock_uv[0], (mid_uv[1] - sock_uv[1]) * aspect)
    l2 = math.hypot(tip_uv[0] - mid_uv[0], (tip_uv[1] - mid_uv[1]) * aspect)
    u_dx = mid_uv[0] - sock_uv[0]
    u_dy = (mid_uv[1] - sock_uv[1]) * aspect
    l_dx = tip_uv[0] - mid_uv[0]
    l_dy = (tip_uv[1] - mid_uv[1]) * aspect
    upper_deg = math.degrees(math.atan2(u_dy, u_dx))
    lower_deg = math.degrees(math.atan2(l_dy, l_dx))
    rel_deg = ((lower_deg - upper_deg + 180.0) % 360.0) - 180.0
    # Matches StageKit solveIK2Bone: lowerRelRad = -bDir * (PI - interiorB)
    rest_bend_dir = 1 if rel_deg <= 0.0 else -1
    rest_knee_deg = round(abs(rel_deg), 2)
    return {
        "rootSide": resolved_side,
        "socketUV": sock_uv,
        "midUV": mid_uv,
        "tipUV": tip_uv,
        "bones": bones,
        "L1Norm": round(l1, 4),
        "L2Norm": round(l2, 4),
        "totalLenNorm": round(l1 + l2, 4),
        "restAngleDeg": round(math.degrees(math.atan2((tip_uv[1] - sock_uv[1]) * aspect, tip_uv[0] - sock_uv[0])), 2),
        "restBendDir": rest_bend_dir,
        "restKneeDeg": rest_knee_deg,
    }


def draw_part_debug(img, part_meta, title):
    w, h = img.size
    canvas = Image.new("RGBA", (w, h + 26), (22, 30, 46, 255))
    canvas.paste(img, (0, 26), img)
    d = ImageDraw.Draw(canvas)
    d.text((8, 6), title, fill=(226, 232, 240, 255))
    for b in part_meta.get("bones", []):
        x0, y0 = b["head"][0] * w, b["head"][1] * h + 26
        x1, y1 = b["tail"][0] * w, b["tail"][1] * h + 26
        d.line([x0, y0, x1, y1], fill=(56, 189, 248, 255), width=3)
        d.ellipse([x0 - 5, y0 - 5, x0 + 5, y0 + 5], fill=(34, 211, 238, 255), outline=(15, 23, 42, 255), width=1)
        d.ellipse([x1 - 4, y1 - 4, x1 + 4, y1 + 4], fill=(250, 204, 21, 255), outline=(15, 23, 42, 255), width=1)
    if "tipUV" in part_meta:
        tx, ty = part_meta["tipUV"][0] * w, part_meta["tipUV"][1] * h + 26
        d.ellipse([tx - 5, ty - 5, tx + 5, ty + 5], fill=(248, 113, 113, 255), outline=(15, 23, 42, 255), width=1)
    for sname, sdef in (part_meta.get("sockets") or {}).items():
        sx, sy = sdef["uv"][0] * w, sdef["uv"][1] * h + 26
        d.ellipse([sx - 6, sy - 6, sx + 6, sy + 6], fill=(244, 114, 182, 255), outline=(255, 255, 255, 255), width=2)
        d.text((sx + 7, sy - 6), sname, fill=(253, 242, 248, 255))
    return canvas


def _tint_rgba(img, mult):
    if mult >= 0.999:
        return img
    r, g, b, a = img.split()
    r = r.point(lambda p: int(p * mult))
    g = g.point(lambda p: int(p * mult))
    b = b.point(lambda p: int(p * mult))
    return Image.merge("RGBA", (r, g, b, a))


def composite_qa_pose(manifest, part_imgs, canvas_w=360, canvas_h=300, pose_name="rest"):
    bg = Image.new("RGBA", (canvas_w, canvas_h), (24, 34, 48, 255))
    d = ImageDraw.Draw(bg)
    d.line([0, canvas_h - 32, canvas_w, canvas_h - 32], fill=(74, 222, 128, 140), width=2)

    torso_meta = manifest["parts"]["torso"]
    torso_img = part_imgs["torso"]
    tw = canvas_w * float(manifest.get("torsoWidthNorm", 0.42))
    th = tw * (torso_meta["height"] / float(max(1, torso_meta["width"])))
    tx0 = (canvas_w - tw) * 0.5
    ty0 = canvas_h * 0.46 - th * 0.52

    layers = sorted(manifest["layers"], key=lambda l: l["zOrder"])
    for layer in layers:
        if layer.get("hiddenByDefault"):
            continue
        lid = layer["id"]
        pid = layer["part"]
        if pid not in part_imgs:
            continue
        if layer["kind"] == "torso":
            ti = torso_img.resize((max(8, int(round(tw))), max(8, int(round(th)))), Image.Resampling.LANCZOS)
            bg.alpha_composite(ti, (int(round(tx0)), int(round(ty0))))
            continue

        pm = manifest["parts"][pid]
        sock = manifest["sockets"][layer["socket"]]
        so = layer.get("socketOffset", [0.0, 0.0])
        sx = tx0 + (sock["uv"][0] + so[0]) * tw
        sy = ty0 + (sock["uv"][1] + so[1]) * th

        scale_mult = float(layer.get("scaleMult", 1.0)) * float(pm.get("scaleToTorso", 0.45))
        pw = max(8, int(round(tw * scale_mult)))
        ph = max(8, int(round(pw * (pm["height"] / float(max(1, pm["width"]))))))

        rot_deg = 0.0
        if pose_name == "scissor":
            sign = 1.0 if layer.get("phaseOffset", 0.0) < 0.25 else -1.0
            if layer["kind"] == "ik-leg":
                rot_deg = sign * 42.0
            elif layer["kind"] == "fk-wing":
                rot_deg = sign * 34.0
            elif layer["kind"] == "spring-tail":
                rot_deg = 22.0
        elif pose_name == "crouch":
            if layer["kind"] == "ik-leg":
                rot_deg = 52.0 * layer.get("bendDir", 1)
            elif layer["kind"] == "fk-wing":
                rot_deg = -40.0 * layer.get("bendDir", 1)
            elif layer["kind"] == "spring-tail":
                rot_deg = -26.0
        elif pose_name == "leap":
            if layer["kind"] == "ik-leg":
                rot_deg = -48.0 if "front" in lid else 52.0
            elif layer["kind"] == "fk-wing":
                rot_deg = 48.0 * layer.get("bendDir", 1)
            elif layer["kind"] == "spring-tail":
                rot_deg = -32.0

        li = part_imgs[pid].resize((pw, ph), Image.Resampling.LANCZOS)
        if layer.get("flipLocalX"):
            li = li.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            piv_x = (1.0 - pm["socketUV"][0]) * pw
        else:
            piv_x = pm["socketUV"][0] * pw
        piv_y = pm["socketUV"][1] * ph
        li = _tint_rgba(li, float(layer.get("depthTint", 1.0)))

        # Place on pivot pad, rotate around center, then paste aligned to socket
        pad_sz = int(math.ceil(max(pw, ph) * 2.4)) + 8
        tmp = Image.new("RGBA", (pad_sz, pad_sz), (0, 0, 0, 0))
        cx = pad_sz * 0.5
        cy = pad_sz * 0.5
        tmp.paste(li, (int(round(cx - piv_x)), int(round(cy - piv_y))), li)
        if abs(rot_deg) > 0.1:
            tmp = tmp.rotate(-rot_deg, resample=Image.Resampling.BICUBIC)
        bg.alpha_composite(tmp, (int(round(sx - cx)), int(round(sy - cy))))

    d.text((10, 8), pose_name.upper(), fill=(250, 204, 21, 255))
    return bg


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", default="", help="Path to 2x2 #00FF00 anatomy sheet image")
    ap.add_argument("--parts", default="", help="Comma-separated slot=path overrides instead of single sheet")
    ap.add_argument("--family", required=True, help="Blueprint family id (quadruped, hexapod, hopper, raptor, butterfly, biped, crustacean, serpent)")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--spec", default="", help="Optional JSON overrides (sockets, cropBoxes, partScales, eyes, layerOverrides, rootSides)")
    ap.add_argument("--merge-gap-px", type=int, default=16)
    ap.add_argument("--border-only", action="store_true")
    ap.add_argument("--facing", default="right", choices=["right", "left"])
    args = ap.parse_args()

    bp = load_blueprint(args.family)
    spec = {}
    if args.spec:
        with open(args.spec, "r", encoding="utf-8") as fh:
            spec = json.load(fh)

    os.makedirs(args.out_dir, exist_ok=True)
    part_imgs = {}

    if args.parts:
        for item in args.parts.split(","):
            if "=" not in item:
                continue
            sid, fp = item.split("=", 1)
            sid = sid.strip()
            img = chroma_key_rgba(Image.open(fp.strip()), border_only=args.border_only)
            part_imgs[sid] = crop_opaque(img, pad=10)
    elif args.input:
        sheet = chroma_key_rgba(Image.open(args.input), border_only=args.border_only)
        comps = extract_components(sheet, merge_gap_px=args.merge_gap_px)
        part_imgs = assign_quadrant_slots(comps, bp, spec_boxes=spec.get("cropBoxes"), sheet_img=sheet)
    else:
        print("ERROR: Provide either --input or --parts", file=sys.stderr)
        sys.exit(1)

    if "torso" not in part_imgs:
        print(f"ERROR: Could not extract required 'torso' part (got: {list(part_imgs.keys())})", file=sys.stderr)
        sys.exit(1)

    if args.facing == "left":
        part_imgs = {k: v.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for k, v in part_imgs.items()}

    # Flip individual parts if specified
    for sid, do_flip in (spec.get("flipParts") or {}).items():
        if do_flip and sid in part_imgs:
            part_imgs[sid] = part_imgs[sid].transpose(Image.Transpose.FLIP_LEFT_RIGHT)

    torso_w, torso_h = part_imgs["torso"].size
    sockets = {k: {"boneId": v["boneId"], "uv": list(v["uv"])} for k, v in bp["sockets"].items()}
    for sk, sv in (spec.get("sockets") or {}).items():
        if isinstance(sv, dict) and "uv" in sv:
            sockets[sk] = {"boneId": sv.get("boneId", sockets.get(sk, {}).get("boneId", bp["torsoBones"][0]["id"])), "uv": [float(sv["uv"][0]), float(sv["uv"][1])]}
        elif isinstance(sv, list) and len(sv) >= 2:
            sockets[sk]["uv"] = [float(sv[0]), float(sv[1])]

    part_scales_ov = spec.get("partScales") or {}
    root_sides_ov = spec.get("rootSides") or {}

    parts_meta = {}
    for slot in bp["slots"]:
        sid = slot["id"]
        if sid not in part_imgs:
            continue
        pimg = part_imgs[sid]
        pw, ph = pimg.size
        out_name = f"{args.name}-part-{sid}.png"
        pimg.save(os.path.join(args.out_dir, out_name))

        if slot["kind"] == "torso":
            parts_meta[sid] = {
                "id": sid,
                "src": out_name,
                "kind": "torso",
                "width": pw,
                "height": ph,
                "aspect": round(ph / float(max(1, pw)), 4),
                "scaleToTorso": 1.0,
                "socketUV": [0.5, 0.5],
                "bones": [dict(b) for b in (spec.get("torsoBones") or bp["torsoBones"])],
                "sockets": sockets,
            }
        else:
            fit = fit_geodesic_limb_bones(
                pimg,
                kind=slot["kind"],
                bone_prefix=sid,
                root_side=root_sides_ov.get(sid, "auto"),
            )
            # Compute width scale relative to torso width so the part's geodesic length matches targetLenToTorsoW!
            target_ratio = float(slot.get("targetLenToTorsoW", 0.45))
            if sid in part_scales_ov:
                scale_to_torso = float(part_scales_ov[sid])
            else:
                part_len_norm = max(0.28, float(fit["totalLenNorm"]))
                scale_to_torso = round(max(0.20, min(2.4, target_ratio / part_len_norm)), 4)

            parts_meta[sid] = {
                "id": sid,
                "src": out_name,
                "kind": slot["kind"],
                "width": pw,
                "height": ph,
                "aspect": round(ph / float(max(1, pw)), 4),
                "scaleToTorso": scale_to_torso,
                "rootSide": fit["rootSide"],
                "socketUV": fit["socketUV"],
                "midUV": fit["midUV"],
                "tipUV": fit["tipUV"],
                "L1Norm": fit["L1Norm"],
                "L2Norm": fit["L2Norm"],
                "totalLenNorm": fit["totalLenNorm"],
                "restAngleDeg": fit["restAngleDeg"],
                "bones": fit["bones"],
            }

    # Filter layers to extracted parts only, applying any spec layer overrides
    layer_ovs = spec.get("layerOverrides") or {}
    layers = []
    for l in bp["layers"]:
        if l["part"] not in parts_meta:
            continue
        lc = dict(l)
        if lc["id"] in layer_ovs:
            lc.update(layer_ovs[lc["id"]])
        layers.append(lc)

    # Estimate torsoWidthNorm so full creature with limbs fits nicely inside a 1.0x1.0 canvas
    torso_width_norm = float(spec.get("torsoWidthNorm", 0.34 if bp["id"] in ("raptor", "butterfly") else 0.46))

    manifest = {
        "version": 2,
        "creatureId": args.name,
        "family": bp["id"],
        "anatomy": bp.get("anatomy", "creature"),
        "gaitType": spec.get("gaitType", bp["defaultGait"]),
        "defaultLocomotion": bp["defaultLocomotion"],
        "defaultTemperament": bp["defaultTemperament"],
        "canvasAspect": round(float(spec.get("canvasAspect", 0.88 if bp["id"] in ("quadruped", "hexapod", "hopper", "crustacean") else 0.82)), 3),
        "torsoWidthNorm": torso_width_norm,
        "torsoCenterNorm": spec.get("torsoCenterNorm", [0.50, 0.46]),
        "footBaselineNorm": float(spec.get("footBaselineNorm", 0.88)),
        "sockets": sockets,
        "eyes": spec.get("eyes", [dict(e) for e in bp.get("eyes", [])]),
        "parts": parts_meta,
        "layers": layers,
    }

    rig_path = os.path.join(args.out_dir, f"{args.name}-rig.json")
    with open(rig_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)

    # Build 2-row QA sheet (top: extracted parts + skeletons; bottom: 4 assembled poses)
    part_cards = []
    for sid, pm in parts_meta.items():
        pi = part_imgs[sid].copy()
        pi.thumbnail((280, 220), Image.Resampling.LANCZOS)
        pm_scaled = dict(pm)
        part_cards.append(draw_part_debug(pi, pm_scaled, f"{sid} ({pm['width']}x{pm['height']}, s={pm['scaleToTorso']})"))
    pose_cards = [
        composite_qa_pose(manifest, part_imgs, 320, 260, p)
        for p in ("rest", "scissor", "crouch", "leap")
    ]

    top_w = sum(c.width + 12 for c in part_cards) + 12
    bot_w = sum(c.width + 12 for c in pose_cards) + 12
    sheet_w = max(top_w, bot_w, 640)
    top_h = max(c.height for c in part_cards) + 16
    bot_h = max(c.height for c in pose_cards) + 16
    qa = Image.new("RGBA", (sheet_w, top_h + bot_h + 36), (13, 19, 30, 255))
    qd = ImageDraw.Draw(qa)
    qd.text((14, 10), f"RIG QA: {args.name} [{bp['id']}] — {len(parts_meta)} parts, {len(layers)} Z-layers, gait={manifest['gaitType']}", fill=(248, 250, 252, 255))
    x = 12
    for c in part_cards:
        qa.alpha_composite(c, (x, 34))
        x += c.width + 12
    x = 12
    for c in pose_cards:
        qa.alpha_composite(c, (x, 34 + top_h))
        x += c.width + 12

    qa_path = os.path.join(args.out_dir, f"{args.name}-rig-qa.png")
    qa.convert("RGB").save(qa_path)
    print(f"RIG_MANIFEST: {rig_path}")
    print(f"RIG_QA: {qa_path}")
    print(f"PARTS: {list(parts_meta.keys())} LAYERS: {len(layers)}")


if __name__ == "__main__":
    main()
