#!/usr/bin/env python3
"""
Visual DNA, Art Style & Side-by-Side Comparison Sheet Analyzer for Video Studio Shorts Benchmark.

Computes per-item visual metrics across sampled frames (or extracted from mp4 via ffmpeg):
  - meanLuma, contrastStd, meanSaturation, colorWarmth, highlightPopRatio
  - edgeDensity, flatColorRatio, captionBandScore, dominantColors, frameProgressionDelta
  - artStyleClass: 2d-flat-vector | painterly-storybook | 3d-cgi-vibrant | dark-cinematic-moody | photoreal-live-action

Optionally emits a dark-studio comparison contact sheet (`--sheet compare-sheet.png`) comparing
high-performing viral Shorts against our local 9:16 Shorts.
"""

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageStat


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def extract_frames_from_video(video_path, out_dir, ffmpeg_bin="ffmpeg", count=5):
    os.makedirs(out_dir, exist_ok=True)
    probe_dur = 0.0
    try:
        ffprobe_bin = ffmpeg_bin.replace("ffmpeg", "ffprobe") if "ffmpeg" in ffmpeg_bin else "ffprobe"
        out = subprocess.check_output(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                video_path,
            ],
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
        probe_dur = max(1.0, float(out.decode("utf-8", "ignore").strip() or "0"))
    except Exception:
        probe_dur = 12.0

    fracs = [0.08, 0.28, 0.50, 0.72, 0.90][:count]
    paths = []
    for idx, frac in enumerate(fracs):
        dst = os.path.join(out_dir, f"frame-{idx + 1}.jpg")
        ts = max(0.05, probe_dur * frac)
        try:
            subprocess.run(
                [ffmpeg_bin, "-v", "error", "-y", "-ss", f"{ts:.2f}", "-i", video_path, "-frames:v", "1", "-q:v", "3", dst],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=12,
                check=False,
            )
            if os.path.isfile(dst) and os.path.getsize(dst) > 256:
                paths.append(dst)
        except Exception:
            pass
    return paths


def rgb_to_hex(r, g, b):
    return f"#{int(clamp(r, 0, 255)):02x}{int(clamp(g, 0, 255)):02x}{int(clamp(b, 0, 255)):02x}"


def analyze_frame(im):
    """Compute visual metrics on a single PIL Image downscaled to 160x90 for fast deterministic stats."""
    w, h = 160, 120
    rgb = im.convert("RGB").resize((w, h), Image.BILINEAR)
    px = rgb.load()
    total = w * h

    luma_sum = 0.0
    luma_sq = 0.0
    sat_sum = 0.0
    warm_sum = 0.0
    bright_px = 0
    edge_sum = 0.0
    flat_pairs = 0
    total_pairs = 0

    # Lower/middle caption zone (40%..84% vertical, center 80% horizontal)
    cap_hi = 0
    cap_total = 0

    # Simple quantized 4x4x4 color histogram
    hist = {}

    for y in range(h):
        in_cap_y = int(h * 0.40) <= y <= int(h * 0.84)
        for x in range(w):
            r, g, b = px[x, y]
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            luma_sum += luma
            luma_sq += luma * luma
            mx = max(r, g, b)
            mn = min(r, g, b)
            sat = (mx - mn) / float(mx) if mx > 0 else 0.0
            sat_sum += sat
            warm_sum += (r - b)
            if luma > 205:
                bright_px += 1
            if in_cap_y and int(w * 0.10) <= x <= int(w * 0.90):
                cap_total += 1
                if (luma > 218 and sat < 0.35) or (luma > 185 and (r > 200 or g > 190)):
                    cap_hi += 1

            bucket = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
            hist[bucket] = hist.get(bucket, 0) + 1

            if x + 1 < w:
                nr, ng, nb = px[x + 1, y]
                gd = (abs(r - nr) + abs(g - ng) + abs(b - nb)) / 3.0
                edge_sum += gd
                if gd < 4.0:
                    flat_pairs += 1
                total_pairs += 1

    mean_luma = luma_sum / total
    var_luma = max(0.0, (luma_sq / total) - (mean_luma * mean_luma))
    contrast_std = math.sqrt(var_luma)
    mean_sat = sat_sum / total
    warmth = warm_sum / total
    highlight_pop = bright_px / total
    edge_density = (edge_sum / max(1, total_pairs))
    flat_ratio = flat_pairs / max(1, total_pairs)
    caption_score = cap_hi / max(1, cap_total)

    top_buckets = sorted(hist.items(), key=lambda kv: -kv[1])[:3]
    dom_colors = []
    for bk, _ in top_buckets:
        r_b = ((bk >> 6) & 7) * 32 + 16
        g_b = ((bk >> 3) & 7) * 32 + 16
        b_b = (bk & 7) * 32 + 16
        dom_colors.append(rgb_to_hex(r_b, g_b, b_b))

    return {
        "meanLuma": mean_luma,
        "contrastStd": contrast_std,
        "meanSaturation": mean_sat,
        "colorWarmth": warmth,
        "highlightPopRatio": highlight_pop,
        "edgeDensity": edge_density,
        "flatColorRatio": flat_ratio,
        "captionBandScore": caption_score,
        "dominantColors": dom_colors,
        "thumbBytes": rgb.resize((96, 72), Image.BILINEAR).tobytes(),
    }


def classify_art_style(m):
    luma = m["meanLuma"]
    sat = m["meanSaturation"]
    flat = m["flatColorRatio"]
    edge = m["edgeDensity"]
    contrast = m["contrastStd"]

    if luma < 72 and sat < 0.42:
        return "dark-cinematic-moody"
    if flat >= 0.62 and sat >= 0.34:
        return "2d-flat-vector"
    if sat >= 0.36 and contrast >= 46:
        return "3d-cgi-vibrant"
    if edge >= 11.5 and flat < 0.56 and luma >= 72:
        return "photoreal-live-action"
    return "painterly-storybook"


def analyze_item_frames(item, cache_root, ffmpeg_bin="ffmpeg"):
    item_id = str(item.get("id") or "item")
    frame_paths = [p for p in (item.get("frames") or []) if p and os.path.isfile(p)]
    video_path = item.get("videoPath") or ""
    if not frame_paths and video_path and os.path.isfile(video_path):
        frame_paths = extract_frames_from_video(video_path, os.path.join(cache_root, item_id), ffmpeg_bin=ffmpeg_bin)

    stats = []
    used_paths = []
    for fp in frame_paths[:5]:
        try:
            with Image.open(fp) as im:
                # Filter blank solid black bars / tiny images
                im_rgb = im.convert("RGB")
                st = ImageStat.Stat(im_rgb)
                if sum(st.mean) < 6.0 and sum(st.stddev) < 2.0:
                    continue
                stats.append(analyze_frame(im_rgb))
                used_paths.append(fp)
        except Exception:
            pass

    if not stats:
        return {
            "id": item_id,
            "visualAnalyzed": False,
            "artStyleClass": "unknown",
            "frameCount": 0,
            "usedFrames": [],
        }

    # Pairwise progression delta across consecutive frames
    prog_diffs = []
    for i in range(1, len(stats)):
        a = stats[i - 1]["thumbBytes"]
        b = stats[i]["thumbBytes"]
        diff_sum = sum(abs(a[k] - b[k]) for k in range(len(a)))
        prog_diffs.append(diff_sum / float(max(1, len(a))))

    # Cross-scene shot diversity across non-adjacent frames (catches reused 1-plate/1-sprite videos)
    novelty_diffs = []
    if len(stats) >= 3:
        for i in range(len(stats)):
            for j in range(i + 2, len(stats)):
                a = stats[i]["thumbBytes"]
                b = stats[j]["thumbBytes"]
                diff_sum = sum(abs(a[k] - b[k]) for k in range(len(a)))
                novelty_diffs.append(diff_sum / float(max(1, len(a))))
    else:
        novelty_diffs = prog_diffs
    mean_novelty = sum(novelty_diffs) / max(1, len(novelty_diffs)) if novelty_diffs else 0.0
    unique_shot_diversity = round(clamp((mean_novelty / 48.0) * 100.0, 0.0, 100.0), 1)

    n = float(len(stats))
    merged = {
        "meanLuma": round(sum(s["meanLuma"] for s in stats) / n, 1),
        "contrastStd": round(sum(s["contrastStd"] for s in stats) / n, 1),
        "meanSaturation": round(sum(s["meanSaturation"] for s in stats) / n, 3),
        "colorWarmth": round(sum(s["colorWarmth"] for s in stats) / n, 1),
        "highlightPopRatio": round(sum(s["highlightPopRatio"] for s in stats) / n, 3),
        "edgeDensity": round(sum(s["edgeDensity"] for s in stats) / n, 2),
        "flatColorRatio": round(sum(s["flatColorRatio"] for s in stats) / n, 3),
        "captionBandScore": round(sum(s["captionBandScore"] for s in stats) / n, 3),
        "frameProgressionDelta": round(sum(prog_diffs) / max(1, len(prog_diffs)), 2) if prog_diffs else 0.0,
        "uniqueShotDiversity": unique_shot_diversity,
        "dominantColors": stats[0]["dominantColors"],
    }
    merged["artStyleClass"] = classify_art_style(merged)
    merged["id"] = item_id
    merged["visualAnalyzed"] = True
    merged["frameCount"] = len(stats)
    merged["usedFrames"] = used_paths
    return merged


def build_compare_sheet(items_with_metrics, out_path):
    bench = [x for x in items_with_metrics if x.get("group") == "benchmark" and x.get("usedFrames")][:4]
    ours = [x for x in items_with_metrics if x.get("group") == "ours" and x.get("usedFrames")][:4]
    rows = bench + ours
    if not rows:
        return

    sheet_w = 1360
    header_h = 68
    row_h = 156
    section_gap = 34 if (bench and ours) else 0
    sheet_h = header_h + len(rows) * row_h + section_gap + 24

    sheet = Image.new("RGB", (sheet_w, sheet_h), (11, 15, 25))
    draw = ImageDraw.Draw(sheet)

    draw.text((24, 18), "HIGH-PERFORMING SHORTS vs OUR SHORTS — 7D VISUAL & MOTION COMPARISON", fill=(248, 250, 252))
    draw.text((24, 40), f"Top Viral Performers ({len(bench)}) vs Channel Shorts ({len(ours)})  |  3 sampled frames + Art Style / Luma / Sat / Movement Score / Cuts", fill=(148, 163, 184))

    def draw_row(rec, y, accent):
        draw.rectangle([16, y + 4, sheet_w - 16, y + row_h - 6], fill=(19, 25, 42), outline=accent, width=2)
        frames = rec.get("usedFrames") or []
        thumbs = frames[:3]
        fx = 28
        for fpath in thumbs:
            try:
                with Image.open(fpath) as im:
                    th = im.convert("RGB")
                    th.thumbnail((124, 128), Image.LANCZOS)
                    tx = fx + (124 - th.width) // 2
                    ty = y + 14 + (128 - th.height) // 2
                    sheet.paste(th, (tx, ty))
            except Exception:
                pass
            fx += 134

        tx0 = 446
        title = str(rec.get("title") or rec.get("id") or "")[:64]
        draw.text((tx0, y + 18), title, fill=(248, 250, 252))
        style_line = (
            f"Art: {rec.get('artStyleClass','-')}   |   Luma: {rec.get('meanLuma',0)}   |   "
            f"Contrast: {rec.get('contrastStd',0)}   |   Sat: {rec.get('meanSaturation',0)}   |   "
            f"Warmth: {rec.get('colorWarmth',0)}"
        )
        draw.text((tx0, y + 50), style_line, fill=(56, 189, 248))
        motion_line = (
            f"MoveScore: {rec.get('movementScore','-')}   |   FrameProgDelta: {rec.get('frameProgressionDelta',0)}   |   "
            f"Cuts/min: {rec.get('cutsPerMin','-')}   |   CapPop: {rec.get('captionBandScore',0)}"
        )
        draw.text((tx0, y + 78), motion_line, fill=(250, 204, 21))
        meta_line = (
            f"Dur: {rec.get('durationSec',0)}s   |   Views: {rec.get('views',0):,}   |   "
            f"Topic: {rec.get('topicCluster','-')}   |   Hook: {rec.get('hookTechnique','-')}"
        )
        draw.text((tx0, y + 106), meta_line, fill=(203, 213, 225))

    y_cur = header_h
    if bench:
        draw.text((24, y_cur), "VIRAL HIGH-PERFORMER BENCHMARKS", fill=(56, 189, 248))
        y_cur += 20
        for rec in bench:
            draw_row(rec, y_cur, (56, 189, 248))
            y_cur += row_h
    if ours:
        if bench:
            y_cur += 14
        draw.text((24, y_cur), "OUR CHANNEL SHORTS (SLOP DAY)", fill=(245, 158, 11))
        y_cur += 20
        for rec in ours:
            draw_row(rec, y_cur, (245, 158, 11))
            y_cur += row_h

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    sheet.save(out_path, "PNG")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Analyze Visual DNA, Art Style & emit comparison sheet.")
    parser.add_argument("--manifest", required=True, help="JSON manifest of benchmark + our Shorts")
    parser.add_argument("--out", required=True, help="Output JSON metrics path")
    parser.add_argument("--sheet", default="", help="Optional comparison contact sheet PNG path")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg binary path")
    args = parser.parse_args(argv if argv is not None else sys.argv[1:])

    with open(args.manifest, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    items = manifest.get("items") or []
    results = []
    with tempfile.TemporaryDirectory(prefix="vs-bench-vis-") as cache_root:
        for item in items:
            m = analyze_item_frames(item, cache_root, ffmpeg_bin=args.ffmpeg)
            combined = dict(item)
            combined.update(m)
            results.append(combined)

        out_payload = {
            "ok": True,
            "items": [
                {k: v for k, v in r.items() if k != "usedFrames"} for r in results
            ],
        }
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(out_payload, fh, indent=2)

        if args.sheet:
            build_compare_sheet(results, args.sheet)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
