#!/usr/bin/env python3
"""
Multi-axis angled paper-chunk & hierarchical sub-chunk slicer for 2D paper-cut
puppets. Pure Python + Pillow (zero numpy dependency).

Every output chunk PNG keeps the FULL source canvas [W, H] so nested inset: 0
DOM layers register to 0.00px at rest. Each child chunk expands along its cut
boundary by overlapPx to form a rounded "brass-brad socket overlap skirt" and
can optionally carry a subtle cream-white cut-paper rim (#f7f1e3) so layered
cardstock cuts read as intentional stop-motion craft.

Usage:
  Mode A (angled strip chain):
    python3 rig-chunk-slicer.py --input cut/eel.png --out-dir assets --name eel \
      --mode strips --angle 15 --count 5 --overlap-px 18 --feather-px 8 --paper-rim 2

  Mode B (hierarchical spec / sub-chunking):
    python3 rig-chunk-slicer.py --input cut/mantis.png --out-dir assets --name mantis \
      --spec mantis-spec.json
"""

import argparse
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFilter

PAPER_RIM_RGB = (247, 241, 227)
TINT_PALETTE = [
    (244, 63, 94),
    (56, 189, 248),
    (250, 204, 21),
    (168, 85, 247),
    (251, 146, 60),
    (52, 211, 153),
    (248, 113, 113),
    (96, 165, 250),
]


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def compute_opaque_bbox(alpha_img, threshold=24):
    w, h = alpha_img.size
    data = alpha_img.tobytes()
    min_x, min_y = w, h
    max_x, max_y = -1, -1
    for y in range(h):
        row_off = y * w
        for x in range(w):
            if data[row_off + x] > threshold:
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
    if max_x < 0:
        return (0, 0, w, h)
    return (min_x, min_y, max_x + 1, max_y + 1)


def rotated_proj_bounds(alpha_img, angle_deg, threshold=24):
    rad = math.radians(angle_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    w, h = alpha_img.size
    cx, cy = w * 0.5, h * 0.5
    data = alpha_img.tobytes()
    t_min = float("inf")
    t_max = float("-inf")
    step = max(1, min(w, h) // 240)
    for y in range(0, h, step):
        row_off = y * w
        dy = y - cy
        for x in range(0, w, step):
            if data[row_off + x] > threshold:
                t = (x - cx) * ca + dy * sa
                if t < t_min:
                    t_min = t
                if t > t_max:
                    t_max = t
    if t_min > t_max:
        half = 0.5 * (w * abs(ca) + h * abs(sa))
        return -half, half
    return t_min, t_max


def build_strip_mask(size, angle_deg, t_start_px, t_end_px, feather_px, t_origin=None):
    """Build an L-mode mask for a strip perpendicular to angle_deg between [t_start_px, t_end_px]."""
    w, h = size
    cx, cy = (w * 0.5, h * 0.5) if t_origin is None else t_origin
    rad = math.radians(angle_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    feather = max(0.0, float(feather_px))
    buf = bytearray(w * h)
    idx = 0
    for y in range(h):
        dy_sa = (y - cy) * sa
        for x in range(w):
            t = (x - cx) * ca + dy_sa
            if t < t_start_px or t > t_end_px:
                val = 0
            elif feather > 0:
                lead = (t - t_start_px) / feather
                trail = (t_end_px - t) / feather
                f = min(1.0, lead, trail)
                val = int(round(clamp(f, 0.0, 1.0) * 255))
            else:
                val = 255
            buf[idx] = val
            idx += 1
    return Image.frombytes("L", (w, h), bytes(buf))


def build_polygon_mask(size, norm_points, overlap_px, feather_px):
    w, h = size
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    pts = [(float(p[0]) * w, float(p[1]) * h) for p in norm_points]
    if len(pts) >= 3:
        draw.polygon(pts, fill=255)
    if overlap_px > 0:
        # Odd kernel size for PIL MaxFilter
        k = max(3, int(round(overlap_px)) * 2 + 1)
        if k % 2 == 0:
            k += 1
        # Apply in <= 15px passes to keep Pillow fast and rounded
        rem = int(round(overlap_px))
        while rem > 0:
            step = min(7, rem)
            mask = mask.filter(ImageFilter.MaxFilter(step * 2 + 1))
            rem -= step
    if feather_px > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=max(0.5, feather_px * 0.45)))
    return mask


def build_rect_mask(size, box, overlap_px, feather_px):
    w, h = size
    x0, y0, x1, y1 = [float(v) for v in box]
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    px0 = int(round(x0 * w - overlap_px))
    py0 = int(round(y0 * h - overlap_px))
    px1 = int(round(x1 * w + overlap_px))
    py1 = int(round(y1 * h + overlap_px))
    r = max(4, int(round(overlap_px)))
    draw.rounded_rectangle([px0, py0, px1, py1], radius=r, fill=255)
    if feather_px > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=max(0.5, feather_px * 0.45)))
    return mask


def build_ellipse_mask(size, box, overlap_px, feather_px):
    w, h = size
    x0, y0, x1, y1 = [float(v) for v in box]
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    px0 = int(round(x0 * w - overlap_px))
    py0 = int(round(y0 * h - overlap_px))
    px1 = int(round(x1 * w + overlap_px))
    py1 = int(round(y1 * h + overlap_px))
    draw.ellipse([px0, py0, px1, py1], fill=255)
    if feather_px > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=max(0.5, feather_px * 0.45)))
    return mask


def combine_masks_min(m1, m2):
    """Pixelwise min (intersection) of two L-mode images using bytes."""
    b1 = m1.tobytes()
    b2 = m2.tobytes()
    out = bytes(a if a < b else b for a, b in zip(b1, b2))
    return Image.frombytes("L", m1.size, out)


def combine_masks_max(m1, m2):
    b1 = m1.tobytes()
    b2 = m2.tobytes()
    out = bytes(a if a > b else b for a, b in zip(b1, b2))
    return Image.frombytes("L", m1.size, out)


def dilate_mask(mask, radius_px):
    rem = int(round(max(0, radius_px)))
    out = mask
    while rem > 0:
        step = min(6, rem)
        out = out.filter(ImageFilter.MaxFilter(step * 2 + 1))
        rem -= step
    return out


def compute_mask_centroid(alpha_img, threshold=40):
    w, h = alpha_img.size
    data = alpha_img.tobytes()
    sx = sy = cnt = 0
    for y in range(h):
        off = y * w
        for x in range(w):
            if data[off + x] > threshold:
                sx += x
                sy += y
                cnt += 1
    if cnt == 0:
        return (w * 0.5, h * 0.5)
    return (sx / float(cnt), sy / float(cnt))


def count_opaque(alpha_img, threshold=40):
    return sum(1 for a in alpha_img.tobytes() if a > threshold)


def apply_paper_rim(chunk_rgba, rim_px, exterior_src_alpha=None):
    """Add a subtle cream-white cut-paper rim strictly outside the exterior silhouette edge (zero boxy internal seams!)."""
    if rim_px <= 0:
        return chunk_rgba
    w, h = chunk_rgba.size
    alpha = chunk_rgba.split()[3]
    bin_a = alpha.point(lambda p: 255 if p > 80 else 0)
    expanded = dilate_mask(bin_a, rim_px)
    if exterior_src_alpha is not None:
        src_inner = exterior_src_alpha.point(lambda p: 255 if p > 80 else 0)
        ex_b = expanded.tobytes()
        si_b = src_inner.tobytes()
        rim_a = Image.frombytes("L", (w, h), bytes(
            int(e * 0.92) if si == 0 and e > 0 else 0 for e, si in zip(ex_b, si_b)
        ))
    else:
        rim_a = expanded.point(lambda p: int(p * 0.92))
    rim_layer = Image.new("RGBA", (w, h), PAPER_RIM_RGB + (0,))
    rim_layer.putalpha(rim_a)
    return Image.alpha_composite(rim_layer, chunk_rgba)


def add_pin_disk_guarantee(chunk_rgba, src_rgba, pin_px, radius_px=12):
    """Guarantee opaque brass-brad socket disk from src_rgba around pin_px so rotating never opens a hole."""
    w, h = src_rgba.size
    px, py = int(round(pin_px[0])), int(round(pin_px[1]))
    r = max(4, int(round(radius_px)))
    disk = Image.new("L", (w, h), 0)
    ImageDraw.Draw(disk).ellipse([px - r, py - r, px + r, py + r], fill=255)
    # Feather outer 2px of socket disk lightly
    disk = disk.filter(ImageFilter.GaussianBlur(radius=1.0))
    src_a = src_rgba.split()[3]
    socket_a = combine_masks_min(src_a, disk)
    cur_a = chunk_rgba.split()[3]
    merged_a = combine_masks_max(cur_a, socket_a)
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    # Composite chunk RGB onto src RGB where socket expands
    base = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    base.paste(src_rgba, (0, 0), socket_a)
    out = Image.alpha_composite(base, chunk_rgba)
    out.putalpha(merged_a)
    return out


def compute_depth_map(chunks_def):
    by_id = {c["id"]: c for c in chunks_def}
    memo = {}

    def depth(cid, seen=None):
        if cid in memo:
            return memo[cid]
        if seen is None:
            seen = set()
        if cid in seen:
            return 0
        seen.add(cid)
        c = by_id.get(cid)
        if not c or not c.get("parentId"):
            memo[cid] = 0
            return 0
        d = 1 + depth(c["parentId"], seen)
        memo[cid] = d
        return d

    for c in chunks_def:
        depth(c["id"])
    return memo


def generate_strip_spec(src_alpha, angle_deg, count, overlap_px, feather_px, rim_px):
    t_min, t_max = rotated_proj_bounds(src_alpha, angle_deg)
    span = max(1.0, t_max - t_min)
    step = span / float(count)
    # Root is middle strip so waves radiate cleanly outward (or index 0 if count <= 2)
    root_idx = 0 if count <= 2 else count // 2
    chunks = []
    for i in range(count):
        s_t = t_min + i * step - (overlap_px * 0.65 if i > 0 else 4)
        e_t = t_min + (i + 1) * step + (overlap_px * 0.65 if i < count - 1 else 4)
        if i == root_idx:
            pid = None
        elif i < root_idx:
            pid = f"strip-{i + 1}"
        else:
            pid = f"strip-{i - 1}"
        # Normalized along [t_min, t_max]
        chunks.append({
            "id": f"strip-{i}",
            "parentId": pid,
            "shape": "strip",
            "angleDeg": angle_deg,
            "tStartPx": s_t,
            "tEndPx": e_t,
            "overlapPx": overlap_px,
            "featherPx": feather_px,
            "paperRimPx": rim_px,
            "minRotDeg": -16 if pid else -6,
            "maxRotDeg": 16 if pid else 6,
            "hz": 0.9,
            "ampDeg": 11 if pid else 3,
            "phaseDelayRad": 0.55,
            "zOrder": i,
        })
    return chunks


def build_chunks_qa_sheet(src_rgba, comp_rgba, chunk_records, out_path):
    w, h = src_rgba.size
    # Scale panels down so QA sheet stays crisp and readable
    scale = min(1.0, 560.0 / max(1, max(w, h)))
    pw, ph = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
    sheet = Image.new("RGBA", (pw * 3, ph + 36), (14, 18, 30, 255))
    draw = ImageDraw.Draw(sheet)

    def place(img, col, label):
        r = img.resize((pw, ph), Image.Resampling.LANCZOS)
        sheet.alpha_composite(r, (col * pw, 32))
        draw.text((col * pw + 10, 10), label, fill=(241, 245, 249, 255))

    place(src_rgba, 0, "ORIGINAL")
    place(comp_rgba, 1, "RECOMPOSITED (REST)")

    # Tinted overlay showing chunk boundaries + pin crosshairs
    tint_panel = Image.new("RGBA", (w, h), (18, 22, 36, 255))
    for i, rec in enumerate(chunk_records):
        col = TINT_PALETTE[i % len(TINT_PALETTE)]
        a = rec["image"].split()[3]
        overlay = Image.new("RGBA", (w, h), col + (0,))
        overlay.putalpha(a.point(lambda p: int(p * 0.55)))
        tint_panel = Image.alpha_composite(tint_panel, overlay)
    td = ImageDraw.Draw(tint_panel)
    for i, rec in enumerate(chunk_records):
        px, py = rec["meta"]["pinPx"]
        r = max(6, int(min(w, h) * 0.015))
        color = (34, 197, 94, 255) if rec["meta"]["parentId"] else (250, 204, 21, 255)
        td.ellipse([px - r, py - r, px + r, py + r], outline=color, width=3)
        td.line([px - r - 5, py, px + r + 5, py], fill=color, width=2)
        td.line([px, py - r - 5, px, py + r + 5], fill=color, width=2)
        td.text((px + r + 4, py - 8), rec["meta"]["id"], fill=(255, 255, 255, 255))
    place(tint_panel, 2, "CHUNKS + PINS")
    sheet.convert("RGB").save(out_path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True, help="Transparent RGBA sprite (run chroma-cutout.py first)")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--mode", choices=["strips", "spec"], default="spec")
    ap.add_argument("--spec", default="", help="JSON spec defining hierarchical chunks")
    ap.add_argument("--angle", type=float, default=0.0, help="Strip cut axis angle in degrees (strips mode)")
    ap.add_argument("--count", type=int, default=5, help="Number of angled strips (strips mode)")
    ap.add_argument("--overlap-px", type=int, default=18)
    ap.add_argument("--feather-px", type=int, default=6)
    ap.add_argument("--paper-rim", type=int, default=2)
    ap.add_argument("--pin-socket-radius", type=int, default=12)
    args = ap.parse_args()

    src = Image.open(args.input).convert("RGBA")
    w, h = src.size
    src_a = src.split()[3]
    os.makedirs(args.out_dir, exist_ok=True)

    if args.mode == "strips" or (not args.spec):
        raw_chunks = generate_strip_spec(
            src_a, args.angle, max(2, args.count), args.overlap_px, args.feather_px, args.paper_rim
        )
        default_rim = args.paper_rim
        default_overlap = args.overlap_px
    else:
        with open(args.spec, "r", encoding="utf-8") as fh:
            spec_doc = json.load(fh)
        raw_chunks = spec_doc.get("chunks", [])
        default_rim = int(spec_doc.get("paperRimPx", args.paper_rim))
        default_overlap = int(spec_doc.get("overlapPx", args.overlap_px))

    if not raw_chunks:
        print("ERROR: no chunks defined", file=sys.stderr)
        return 1

    depth_map = compute_depth_map(raw_chunks)
    chunk_masks = {}
    chunk_images = {}
    chunk_records = []

    # First pass: build raw masks intersected with source alpha
    for idx, c in enumerate(raw_chunks):
        cid = str(c["id"])
        shape = str(c.get("shape", "polygon")).lower()
        overlap = int(c.get("overlapPx", default_overlap))
        feather = int(c.get("featherPx", args.feather_px))
        if shape == "strip":
            ang = float(c.get("angleDeg", args.angle))
            if "tStartPx" in c and "tEndPx" in c:
                t0, t1 = float(c["tStartPx"]), float(c["tEndPx"])
            else:
                t_min, t_max = rotated_proj_bounds(src_a, ang)
                span = max(1.0, t_max - t_min)
                t0 = t_min + float(c.get("t0", 0.0)) * span - overlap * 0.5
                t1 = t_min + float(c.get("t1", 1.0)) * span + overlap * 0.5
            mask = build_strip_mask((w, h), ang, t0, t1, feather)
        elif shape == "rect":
            mask = build_rect_mask((w, h), c["box"], overlap, feather)
        elif shape == "ellipse":
            mask = build_ellipse_mask((w, h), c["box"], overlap, feather)
        else:
            mask = build_polygon_mask((w, h), c["points"], overlap, feather)

        final_a = combine_masks_min(src_a, mask)
        chunk_masks[cid] = final_a

    # Second pass: resolve pins & guarantee socket disks on BOTH parent and child
    resolved_pins = {}
    for idx, c in enumerate(raw_chunks):
        cid = str(c["id"])
        pid = c.get("parentId")
        if "pin" in c and isinstance(c["pin"], (list, tuple)) and len(c["pin"]) == 2:
            px = clamp(float(c["pin"][0]) * w, 0, w - 1)
            py = clamp(float(c["pin"][1]) * h, 0, h - 1)
        elif pid and pid in chunk_masks:
            ov_a = combine_masks_min(chunk_masks[cid], chunk_masks[pid])
            if count_opaque(ov_a, 40) >= 20:
                px, py = compute_mask_centroid(ov_a, 40)
            else:
                px, py = compute_mask_centroid(chunk_masks[cid], 40)
        else:
            px, py = compute_mask_centroid(chunk_masks[cid], 40)
        resolved_pins[cid] = (px, py)

    # Third pass: compose RGBA per chunk (with optional socket disk & cream paper rim)
    for idx, c in enumerate(raw_chunks):
        cid = str(c["id"])
        final_a = chunk_masks[cid]
        img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        img.paste(src, (0, 0), final_a)
        chunk_images[cid] = img

    for c in raw_chunks:
        cid = str(c["id"])
        pid = c.get("parentId")
        socket_r = int(c.get("pinSocketRadius", args.pin_socket_radius))
        if pid and pid in chunk_images:
            # Ensure both child and parent carry solid source pixels under the shared pin
            pin_pt = resolved_pins[cid]
            chunk_images[cid] = add_pin_disk_guarantee(chunk_images[cid], src, pin_pt, socket_r)
            chunk_images[pid] = add_pin_disk_guarantee(chunk_images[pid], src, pin_pt, socket_r)

    # Apply subtle cut-paper rim AFTER socket merges so rims wrap seamlessly
    comp_rest = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    manifest_chunks = []
    # Sort zOrder for rest composite while keeping declaration order in manifest
    for idx, c in enumerate(raw_chunks):
        cid = str(c["id"])
        rim = int(c.get("paperRimPx", default_rim))
        out_img = apply_paper_rim(chunk_images[cid], rim, exterior_src_alpha=src_a)
        fname = f"{args.name}-{cid}.png"
        out_path = os.path.join(args.out_dir, fname)
        out_img.save(out_path)
        px, py = resolved_pins[cid]
        opaque_cnt = count_opaque(out_img.split()[3], 40)
        meta = {
            "id": cid,
            "parentId": c.get("parentId") or None,
            "file": fname,
            "pin": [round(px / float(w), 4), round(py / float(h), 4)],
            "pinPx": [round(px, 2), round(py, 2)],
            "angleDeg": float(c.get("angleDeg", args.angle)),
            "overlapPx": int(c.get("overlapPx", default_overlap)),
            "paperRimPx": rim,
            "minRotDeg": float(c.get("minRotDeg", -18)),
            "maxRotDeg": float(c.get("maxRotDeg", 18)),
            "hz": float(c.get("hz", 0.9)),
            "ampDeg": float(c.get("ampDeg", 10)),
            "phaseDelayRad": float(c.get("phaseDelayRad", 0.45)),
            "depthIndex": depth_map.get(cid, 0),
            "zOrder": int(c.get("zOrder", idx)),
            "opaquePixels": opaque_cnt,
        }
        chunk_records.append({"image": out_img, "meta": meta})
        manifest_chunks.append(meta)
        print(f"CHUNK: {cid} parent={meta['parentId']} pin={meta['pin']} z={meta['zOrder']} opaque={opaque_cnt}")

    for rec in sorted(chunk_records, key=lambda r: r["meta"]["zOrder"]):
        comp_rest = Image.alpha_composite(comp_rest, rec["image"])

    qa_path = os.path.join(args.out_dir, f"{args.name}-chunks-qa.png")
    build_chunks_qa_sheet(src, comp_rest, chunk_records, qa_path)

    manifest = {
        "version": 1,
        "name": args.name,
        "source": os.path.basename(args.input),
        "size": [w, h],
        "paperCraft": {"rimPx": default_rim, "overlapPx": default_overlap},
        "chunks": manifest_chunks,
    }
    manifest_path = os.path.join(args.out_dir, f"{args.name}-chunks.json")
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)
    print(f"MANIFEST: {manifest_path}")
    print(f"QA: {qa_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
