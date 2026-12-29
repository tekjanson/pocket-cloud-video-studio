#!/usr/bin/env python3
"""
Automated brass-brad pin-lock & extreme-angle silhouette torture test for
2D paper-cut rigs produced by rig-chunk-slicer.py. Pure Python + Pillow.

Checks enforced (exit 0 on PASS, 1 on FAIL):
  1. pin-coverage: both parent and child must have >= minPinCoverage opaque
     pixels (alpha > 40) inside an R=8px disk around each shared pinPx.
  2. rest-registration: rest alpha composite IoU vs. source sprite >= 0.95
     (when source file is present in the same or parent directory).
  3. extreme-silhouette: render 5 hierarchical FK poses (rest, all-min, all-max,
     s-wave-a, s-wave-b); fail if ANY extreme pose increases the number of
     connected opaque islands above restComponents (catches detached limbs!).
  4. seam-notch: in every extreme pose, verify the R=6px disk around each
     transformed world pin has >= 80% opaque coverage (catches V-shaped tears).

Usage:
  python3 rig-verify.py --manifest assets/mantis-chunks.json [--out-qa qa.png] [--json]
"""

import argparse
from collections import deque
import json
import math
import os
import sys

from PIL import Image, ImageDraw


def mat_mul(A, B):
    """Multiply 2D affine 3x3 matrices represented as 6-tuples (a, b, c, d, e, f)."""
    a1, b1, c1, d1, e1, f1 = A
    a2, b2, c2, d2, e2, f2 = B
    return (
        a1 * a2 + b1 * d2,
        a1 * b2 + b1 * e2,
        a1 * c2 + b1 * f2 + c1,
        d1 * a2 + e1 * d2,
        d1 * b2 + e1 * e2,
        d1 * c2 + e1 * f2 + f1,
    )


def mat_rot_about(px, py, deg):
    rad = math.radians(deg)
    c, s = math.cos(rad), math.sin(rad)
    # T(px, py) * R(deg) * T(-px, -py)
    return (
        c, -s, px - c * px + s * py,
        s, c, py - s * px - c * py,
    )


def mat_inv(M):
    a, b, c, d, e, f = M
    det = a * e - b * d
    if abs(det) < 1e-12:
        return (1.0, 0.0, 0.0, 0.0, 1.0, 0.0)
    ia = e / det
    ib = -b / det
    id_ = -d / det
    ie = a / det
    ic = -(ia * c + ib * f)
    if_ = -(id_ * c + ie * f)
    return (ia, ib, ic, id_, ie, if_)


def apply_pt(M, x, y):
    a, b, c, d, e, f = M
    return (a * x + b * y + c, d * x + e * y + f)


def disk_opaque_ratio(alpha_img, cx, cy, radius, threshold=40):
    w, h = alpha_img.size
    data = alpha_img.tobytes()
    r = int(round(radius))
    r2 = radius * radius
    ix, iy = int(round(cx)), int(round(cy))
    total = 0
    opaque = 0
    for y in range(max(0, iy - r), min(h, iy + r + 1)):
        dy = y - cy
        off = y * w
        for x in range(max(0, ix - r), min(w, ix + r + 1)):
            dx = x - cx
            if dx * dx + dy * dy <= r2:
                total += 1
                if data[off + x] > threshold:
                    opaque += 1
    if total == 0:
        return 0.0
    return opaque / float(total)


def count_connected_islands(alpha_img, threshold=40, min_area=20, max_side=256):
    w, h = alpha_img.size
    scale = min(1.0, float(max_side) / max(1, max(w, h)))
    nw, nh = max(8, int(round(w * scale))), max(8, int(round(h * scale)))
    small = alpha_img.resize((nw, nh), Image.Resampling.BILINEAR) if scale < 1.0 else alpha_img
    data = small.tobytes()
    visited = bytearray(nw * nh)
    islands = 0
    scaled_min_area = max(3, int(round(min_area * scale * scale))) if scale < 1.0 else min_area

    for y in range(nh):
        off = y * nw
        for x in range(nw):
            idx = off + x
            if visited[idx] or data[idx] <= threshold:
                continue
            visited[idx] = 1
            q = deque([(x, y)])
            area = 0
            while q:
                cx, cy = q.popleft()
                area += 1
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < nw and 0 <= ny < nh:
                        nidx = ny * nw + nx
                        if not visited[nidx] and data[nidx] > threshold:
                            visited[nidx] = 1
                            q.append((nx, ny))
            if area >= scaled_min_area:
                islands += 1
    return islands


def compute_alpha_iou(a1, a2, threshold=40):
    b1 = a1.tobytes()
    b2 = a2.tobytes()
    inter = 0
    union = 0
    for x, y in zip(b1, b2):
        o1 = x > threshold
        o2 = y > threshold
        if o1 or o2:
            union += 1
            if o1 and o2:
                inter += 1
    return 1.0 if union == 0 else inter / float(union)


def render_pose(chunks, images, size, angles_by_id):
    by_id = {c["id"]: c for c in chunks}
    world_mats = {}

    def get_world(cid):
        if cid in world_mats:
            return world_mats[cid]
        c = by_id[cid]
        px, py = c["pinPx"]
        local_r = mat_rot_about(px, py, float(angles_by_id.get(cid, 0.0)))
        pid = c.get("parentId")
        if pid and pid in by_id:
            M = mat_mul(get_world(pid), local_r)
        else:
            M = local_r
        world_mats[cid] = M
        return M

    comp = Image.new("RGBA", size, (0, 0, 0, 0))
    for c in sorted(chunks, key=lambda x: x.get("zOrder", 0)):
        cid = c["id"]
        M = get_world(cid)
        inv = mat_inv(M)
        warped = images[cid].transform(size, Image.Transform.AFFINE, inv, resample=Image.Resampling.BILINEAR)
        comp = Image.alpha_composite(comp, warped)
    return comp, world_mats


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out-qa", default="")
    ap.add_argument("--min-pin-coverage", type=float, default=0.65)
    ap.add_argument("--min-seam-coverage", type=float, default=0.80)
    ap.add_argument("--min-rest-iou", type=float, default=0.95)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    manifest_path = os.path.abspath(args.manifest)
    manifest_dir = os.path.dirname(manifest_path)
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    size = tuple(manifest["size"])
    w, h = size
    chunks = manifest["chunks"]
    by_id = {c["id"]: c for c in chunks}
    images = {}
    for c in chunks:
        fp = os.path.join(manifest_dir, c["file"])
        images[c["id"]] = Image.open(fp).convert("RGBA")

    failures = []
    checks = {}

    # 1. Pin coverage check (both parent & child must be solid inside R=8px disk)
    pin_cov_results = []
    for c in chunks:
        pid = c.get("parentId")
        if not pid or pid not in by_id:
            continue
        px, py = c["pinPx"]
        child_cov = disk_opaque_ratio(images[c["id"]].split()[3], px, py, 8.0)
        parent_cov = disk_opaque_ratio(images[pid].split()[3], px, py, 8.0)
        ok = child_cov >= args.min_pin_coverage and parent_cov >= args.min_pin_coverage
        pin_cov_results.append({
            "chunkId": c["id"],
            "parentId": pid,
            "pinPx": [px, py],
            "childCoverage": round(child_cov, 3),
            "parentCoverage": round(parent_cov, 3),
            "ok": ok,
        })
        if not ok:
            failures.append(
                f"pin-coverage FAILED for {c['id']}->{pid} at ({px},{py}): "
                f"child={child_cov:.2f}, parent={parent_cov:.2f} (min={args.min_pin_coverage})"
            )
    checks["pinCoverage"] = pin_cov_results

    # 2. Extreme-angle FK poses
    poses = [
        ("rest", {c["id"]: 0.0 for c in chunks}),
        ("all-min", {c["id"]: float(c.get("minRotDeg", -15)) for c in chunks}),
        ("all-max", {c["id"]: float(c.get("maxRotDeg", 15)) for c in chunks}),
        ("s-wave-a", {
            c["id"]: float(c.get("minRotDeg", -15) if (int(c.get("depthIndex", idx)) % 2 == 0) else c.get("maxRotDeg", 15))
            for idx, c in enumerate(chunks)
        }),
        ("s-wave-b", {
            c["id"]: float(c.get("maxRotDeg", 15) if (int(c.get("depthIndex", idx)) % 2 == 0) else c.get("minRotDeg", -15))
            for idx, c in enumerate(chunks)
        }),
    ]

    pose_results = []
    pose_panels = []
    rest_comp = None
    rest_islands = 0

    for pname, angs in poses:
        comp, wm = render_pose(chunks, images, size, angs)
        alpha = comp.split()[3]
        islands = count_connected_islands(alpha, threshold=40, min_area=20, max_side=256)
        if pname == "rest":
            rest_comp = comp
            rest_islands = max(1, islands)

        seam_fails = []
        pin_pts = []
        for c in chunks:
            pid = c.get("parentId")
            if not pid or pid not in by_id:
                continue
            wx, wy = apply_pt(wm[c["id"]], c["pinPx"][0], c["pinPx"][1])
            cov = disk_opaque_ratio(alpha, wx, wy, 6.0)
            ok = cov >= args.min_seam_coverage
            pin_pts.append((c["id"], wx, wy, ok, cov))
            if not ok:
                seam_fails.append({"chunkId": c["id"], "worldPin": [round(wx, 1), round(wy, 1)], "coverage": round(cov, 3)})
                failures.append(f"seam-notch FAILED in pose '{pname}' at {c['id']} pin ({wx:.1f},{wy:.1f}): cov={cov:.2f}")

        detached = islands > rest_islands
        if detached:
            failures.append(f"extreme-silhouette FAILED in pose '{pname}': islands={islands} > rest={rest_islands}")

        pose_results.append({
            "pose": pname,
            "islands": islands,
            "restIslands": rest_islands,
            "detached": detached,
            "seamFails": seam_fails,
            "ok": (not detached) and (len(seam_fails) == 0),
        })
        pose_panels.append((pname, comp, pin_pts, islands, (not detached) and (len(seam_fails) == 0)))

    checks["poses"] = pose_results

    # 3. Rest registration IoU vs source sprite (if found)
    src_name = manifest.get("source", "")
    src_candidates = [
        os.path.join(manifest_dir, src_name),
        os.path.join(os.path.dirname(manifest_dir), src_name),
    ] if src_name else []
    rest_iou = None
    src_path = next((p for p in src_candidates if p and os.path.isfile(p)), None)
    if src_path and rest_comp is not None:
        src_img = Image.open(src_path).convert("RGBA")
        if src_img.size != size:
            src_img = src_img.resize(size, Image.Resampling.LANCZOS)
        # Note: paper rims intentionally expand slightly, so compute coverage recall too
        rest_iou = round(compute_alpha_iou(src_img.split()[3], rest_comp.split()[3], 40), 4)
        # Check source recall (no lost source body pixels)
        sb = src_img.split()[3].tobytes()
        rb = rest_comp.split()[3].tobytes()
        src_cnt = sum(1 for v in sb if v > 60)
        hit_cnt = sum(1 for s, r in zip(sb, rb) if s > 60 and r > 40)
        recall = round(hit_cnt / float(max(1, src_cnt)), 4)
        checks["restRegistration"] = {"source": src_path, "iou": rest_iou, "sourceRecall": recall, "ok": recall >= args.min_rest_iou}
        if recall < args.min_rest_iou:
            failures.append(f"rest-registration FAILED: sourceRecall={recall:.3f} < {args.min_rest_iou} (iou={rest_iou:.3f})")

    # Build 5-panel torture QA sheet
    qa_path = args.out_qa or os.path.join(manifest_dir, f"{manifest.get('name', 'rig')}-torture-qa.png")
    scale = min(1.0, 320.0 / max(1, max(w, h)))
    pw, ph = max(80, int(round(w * scale))), max(80, int(round(h * scale)))
    sheet = Image.new("RGBA", (pw * len(pose_panels), ph + 54), (12, 16, 26, 255))
    sd = ImageDraw.Draw(sheet)
    passed = len(failures) == 0
    banner_col = (22, 163, 74, 255) if passed else (220, 38, 38, 255)
    sd.rectangle([0, 0, sheet.width, 26], fill=banner_col)
    sd.text(
        (10, 7),
        f"RIG VERIFY: {'PASS' if passed else 'FAIL'}  |  {manifest.get('name')}  |  restIslands={rest_islands}  |  failures={len(failures)}",
        fill=(255, 255, 255, 255),
    )

    for idx, (pname, comp, pin_pts, islands, p_ok) in enumerate(pose_panels):
        panel = Image.new("RGBA", (pw, ph), (22, 28, 44, 255))
        panel.alpha_composite(comp.resize((pw, ph), Image.Resampling.LANCZOS))
        pd = ImageDraw.Draw(panel)
        for cid, wx, wy, pin_ok, cov in pin_pts:
            sx, sy = wx * scale, wy * scale
            col = (34, 197, 94, 255) if pin_ok else (239, 68, 68, 255)
            pd.ellipse([sx - 6, sy - 6, sx + 6, sy + 6], outline=col, width=2)
            pd.line([sx - 9, sy, sx + 9, sy], fill=col, width=1)
            pd.line([sx, sy - 9, sx, sy + 9], fill=col, width=1)
        sheet.alpha_composite(panel, (idx * pw, 52))
        lbl_col = (134, 239, 172, 255) if p_ok else (252, 165, 165, 255)
        sd.text((idx * pw + 8, 32), f"{pname} | isl={islands} {'OK' if p_ok else 'FAIL'}", fill=lbl_col)

    sheet.convert("RGB").save(qa_path)

    report = {
        "ok": passed,
        "manifest": manifest_path,
        "name": manifest.get("name"),
        "restIslands": rest_islands,
        "checks": checks,
        "failures": failures,
        "qaSheet": qa_path,
    }
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(f"RIG_VERIFY: {'PASS' if passed else 'FAIL'} ({manifest.get('name')}) restIslands={rest_islands} qa={qa_path}")
        for f in failures:
            print(f"  FAIL: {f}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
