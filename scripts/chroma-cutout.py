#!/usr/bin/env python3
"""
Convert chroma-keyed (#00FF00) foreground sprites into clean transparent RGBA PNGs
with border flood-fill, optional interior neon-green hole clearing, 2px soft edge
feathering, green-spill despill, auto-crop, and optional dark-bg contact sheet.
"""

import argparse
import math
import os
import sys
from collections import deque
from statistics import median

from PIL import Image, ImageDraw

SUPPORTED_EXTS = (".png", ".jpg", ".jpeg", ".webp")


def sample_border_rgb(px, w, h):
    rs, gs, bs = [], [], []
    for y in range(h):
        for x in range(w):
            if x < 4 or x >= w - 4 or y < 4 or y >= h - 4:
                r, g, b, _ = px[x, y]
                rs.append(r)
                gs.append(g)
                bs.append(b)
    if not rs:
        return (0, 255, 0)
    return (int(median(rs)), int(median(gs)), int(median(bs)))


def is_bg_pixel(r, g, b, bg_r, bg_g, bg_b):
    # Green-dominant or close in RGB distance to detected border green
    if g > 95 and (g - max(r, b)) > 28:
        return True
    dist = math.sqrt((r - bg_r) ** 2 + (g - bg_g) ** 2 + (b - bg_b) ** 2)
    if dist < 95 and g > r + 15 and g > b + 15:
        return True
    return False


def generate_mesh_weights_map(rgba_img, preset):
    """
    Generate an RGB anatomical motion-weight map matching the RGBA cutout:
      R = primary bend/wave weight (0=pinned, 255=full deflection)
      G = secondary radial/curl weight
      B = head/eye anchor mask
    """
    w, h = rgba_img.size
    src_px = rgba_img.load()
    weights = Image.new("RGB", (w, h), (0, 0, 0))
    out_px = weights.load()

    # Compute opaque alpha centroid for radial presets
    cx_sum = 0.0
    cy_sum = 0.0
    count = 0
    for y in range(h):
        for x in range(w):
            if src_px[x, y][3] > 20:
                cx_sum += x
                cy_sum += y
                count += 1
    cx_norm = (cx_sum / count) / max(1.0, float(w)) if count else 0.5
    cy_norm = (cy_sum / count) / max(1.0, float(h)) if count else 0.45

    def clamp_u8(val):
        return max(0, min(255, int(round(val * 255.0))))

    for y in range(h):
        v = y / max(1.0, float(h - 1))
        for x in range(w):
            u = x / max(1.0, float(w - 1))
            if src_px[x, y][3] <= 12:
                continue
            r_w = 0.0
            g_w = 0.0
            b_w = 0.0
            if preset == "fish-spine":
                r_w = max(0.0, min(1.0, (u - 0.16) / 0.84)) ** 1.25
                g_w = 0.35 + 0.65 * r_w
                b_w = max(0.0, min(1.0, (0.28 - u) / 0.28))
            elif preset == "radial-tentacle":
                dist = ((u - cx_norm) ** 2 + (v - cy_norm) ** 2) ** 0.5
                r_w = max(0.0, min(1.0, (dist - 0.12) / 0.36)) ** 1.2
                g_w = min(1.0, r_w * 1.15)
                b_w = max(0.0, min(1.0, (0.20 - dist) / 0.20))
            elif preset == "wing-tip":
                lat = abs(u - 0.5)
                r_w = max(0.0, min(1.0, (lat - 0.10) / 0.40)) ** 1.15
                g_w = 0.5 * r_w + 0.5 * max(0.0, 1.0 - abs(v - 0.45) * 1.4)
                b_w = max(0.0, min(1.0, (0.14 - lat) / 0.14))
            elif preset == "vertical-sway":
                r_w = max(0.0, min(1.0, (0.88 - v) / 0.88)) ** 1.3
                g_w = abs(u - 0.5) * 2.0 * r_w
                b_w = max(0.0, min(1.0, (v - 0.72) / 0.28))
            out_px[x, y] = (clamp_u8(r_w), clamp_u8(g_w), clamp_u8(b_w))
    return weights


def process_sprite(src_path, dst_path, border_only=False, max_dim=760, pad=8, mesh_weights=None):
    img = Image.open(src_path).convert("RGBA")
    w, h = img.size
    px = img.load()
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

    # Optional enclosed bright neon-green hole clearing (e.g. arm-to-body gap)
    if not border_only:
        for y in range(h):
            for x in range(w):
                idx = y * w + x
                if not bg_mask[idx]:
                    r, g, b, _ = px[x, y]
                    if g > 160 and (g - max(r, b)) > 75:
                        bg_mask[idx] = 1

    # Zero out background pixels
    for y in range(h):
        for x in range(w):
            if bg_mask[y * w + x]:
                r, g, b, _ = px[x, y]
                px[x, y] = (r, g, b, 0)

    # 2px edge soft-matting + green-spill despill pass
    edge_dist = [99] * (w * h)
    eq = deque()
    for y in range(h):
        for x in range(w):
            if bg_mask[y * w + x]:
                edge_dist[y * w + x] = 0
                eq.append((x, y))

    while eq:
        cx, cy = eq.popleft()
        d = edge_dist[cy * w + cx]
        if d >= 2:
            continue
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if edge_dist[nidx] > d + 1:
                    edge_dist[nidx] = d + 1
                    eq.append((nx, ny))

    for y in range(h):
        for x in range(w):
            idx = y * w + x
            d = edge_dist[idx]
            if d in (1, 2):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                spill = max(0, g - max(r, b))
                if d == 1 and spill > 18:
                    new_a = max(0, min(255, int(a * max(0.0, 1.0 - (spill - 18) / 85.0))))
                elif d == 2 and spill > 36:
                    new_a = max(0, min(255, int(a * max(0.25, 1.0 - (spill - 36) / 110.0))))
                else:
                    new_a = a
                # Despill green channel so zero green halo shows against dark twilight backgrounds
                if spill > 4:
                    g = min(g, int(0.55 * r + 0.45 * b) + 6)
                px[x, y] = (r, g, b, new_a)

    # Auto-crop to non-transparent bounding box with padding
    bbox = img.getbbox()
    if bbox:
        l, t, r_box, b_box = bbox
        l = max(0, l - pad)
        t = max(0, t - pad)
        r_box = min(w, r_box + pad)
        b_box = min(h, b_box + pad)
        img = img.crop((l, t, r_box, b_box))

    # Resize to max_dim for crisp & fast Playwright loading
    cw, ch = img.size
    if max_dim > 0 and max(cw, ch) > max_dim:
        scale = max_dim / float(max(cw, ch))
        img = img.resize(
            (max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))),
            Image.LANCZOS,
        )

    dst_dir = os.path.dirname(os.path.abspath(dst_path))
    if dst_dir:
        os.makedirs(dst_dir, exist_ok=True)
    img.save(dst_path, "PNG")
    if mesh_weights and mesh_weights != "none":
        stem, _ = os.path.splitext(dst_path)
        weight_path = f"{stem}-weights.png"
        w_img = generate_mesh_weights_map(img, mesh_weights)
        w_img.save(weight_path, "PNG")
    return img


def strip_raw_prefix(filename):
    stem, _ = os.path.splitext(filename)
    for prefix in ("raw-", "raw_"):
        if stem.lower().startswith(prefix):
            stem = stem[len(prefix) :]
            break
    return f"{stem}.png"


def build_contact_sheet(results, check_path):
    if not results:
        return
    cols = min(4, max(1, len(results)))
    rows = (len(results) + cols - 1) // cols
    cell_w, cell_h = 340, 360
    sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h), (20, 24, 38, 255))
    draw = ImageDraw.Draw(sheet)

    for idx, (name, im) in enumerate(results):
        col = idx % cols
        row = idx // cols
        x0 = col * cell_w
        y0 = row * cell_h
        draw.rectangle(
            [x0 + 6, y0 + 6, x0 + cell_w - 6, y0 + cell_h - 6],
            outline=(56, 72, 102, 255),
            width=2,
        )
        thumb = im.copy()
        thumb.thumbnail((cell_w - 32, cell_h - 64), Image.LANCZOS)
        tx = x0 + (cell_w - thumb.width) // 2
        ty = y0 + 16 + (cell_h - 64 - thumb.height) // 2
        sheet.alpha_composite(thumb, (tx, ty))
        draw.text((x0 + 14, y0 + cell_h - 32), name, fill=(248, 250, 252, 255))

    sheet_dir = os.path.dirname(os.path.abspath(check_path))
    if sheet_dir:
        os.makedirs(sheet_dir, exist_ok=True)
    sheet.convert("RGB").save(check_path, "PNG")
    print(f"CONTACT SHEET: {check_path}")


def parse_args(argv):
    parser = argparse.ArgumentParser(
        description="Extract halo-free transparent RGBA sprites from solid #00FF00 chroma-green images."
    )
    parser.add_argument("--input", help="Single input sprite path (.png/.jpg/.jpeg/.webp)")
    parser.add_argument("--output", help="Single output transparent PNG path")
    parser.add_argument("--input-dir", help="Batch directory containing raw chroma-green sprites")
    parser.add_argument("--output-dir", help="Output directory for extracted RGBA PNG sprites")
    parser.add_argument(
        "--border-only",
        action="store_true",
        help="Only flood-fill from borders (preserves interior green buttons/plants/details)",
    )
    parser.add_argument(
        "--border-only-match",
        default="",
        help="Comma-separated filename substrings that enable --border-only in batch mode (e.g. 'remote,plant')",
    )
    parser.add_argument("--contact-sheet", help="Optional dark-bg QA contact sheet PNG path")
    parser.add_argument("--max-dim", type=int, default=760, help="Max width/height in pixels (default: 760)")
    parser.add_argument("--pad", type=int, default=8, help="Auto-crop margin padding in pixels (default: 8)")
    parser.add_argument(
        "--mesh-weights",
        choices=["none", "fish-spine", "radial-tentacle", "wing-tip", "vertical-sway"],
        default="none",
        help="Optional anatomical RGB deformation weight map sidecar (<out>-weights.png)",
    )
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv if argv is not None else sys.argv[1:])

    single_mode = bool(args.input or args.output)
    batch_mode = bool(args.input_dir or args.output_dir)

    if single_mode and batch_mode:
        print("Error: specify either --input/--output OR --input-dir/--output-dir, not both.", file=sys.stderr)
        return 2
    if not single_mode and not batch_mode:
        print("Error: specify --input/--output or --input-dir/--output-dir.", file=sys.stderr)
        return 2

    results = []
    if single_mode:
        if not args.input or not args.output:
            print("Error: both --input and --output are required in single-file mode.", file=sys.stderr)
            return 2
        if not os.path.isfile(args.input):
            print(f"Error: input file not found: {args.input}", file=sys.stderr)
            return 1
        im = process_sprite(
            args.input,
            args.output,
            border_only=args.border_only,
            max_dim=args.max_dim,
            pad=args.pad,
            mesh_weights=args.mesh_weights,
        )
        out_name = os.path.basename(args.output)
        print(f"OK: {out_name} -> {im.size}")
        results.append((out_name, im))
    else:
        if not args.input_dir or not args.output_dir:
            print("Error: both --input-dir and --output-dir are required in batch mode.", file=sys.stderr)
            return 2
        if not os.path.isdir(args.input_dir):
            print(f"Error: input directory not found: {args.input_dir}", file=sys.stderr)
            return 1
        match_tokens = [tok.strip().lower() for tok in args.border_only_match.split(",") if tok.strip()]
        files = sorted(
            f
            for f in os.listdir(args.input_dir)
            if os.path.isfile(os.path.join(args.input_dir, f)) and os.path.splitext(f)[1].lower() in SUPPORTED_EXTS
        )
        if not files:
            print(f"Error: no supported image files found in {args.input_dir}", file=sys.stderr)
            return 1
        for fname in files:
            src = os.path.join(args.input_dir, fname)
            out_name = strip_raw_prefix(fname)
            dst = os.path.join(args.output_dir, out_name)
            lower_name = fname.lower()
            use_border_only = args.border_only or any(tok in lower_name for tok in match_tokens)
            im = process_sprite(
                src,
                dst,
                border_only=use_border_only,
                max_dim=args.max_dim,
                pad=args.pad,
                mesh_weights=args.mesh_weights,
            )
            mode_tag = " [border-only]" if use_border_only else ""
            print(f"OK: {out_name} -> {im.size}{mode_tag}")
            results.append((out_name, im))

    if args.contact_sheet:
        build_contact_sheet(results, args.contact_sheet)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
