#!/usr/bin/env python3
"""
Reusable GTX 1070 Look-Dev Batch Processor for Video Studio Articulated Rigs & Assets.

Reads one or more <creature>-rig.json manifests (plus optional extra PNG/JPG files),
copies them to GPU host's pocketcloud-video-gen container, runs RealESRGAN_x2plus 2x
brushwork upscale + Depth-Anything-V2-Small-hf tangent-space RGB normal maps on CUDA,
copies results back into <out-dir>, and writes <name>-rig-hd.json with hdSrc/normalSrc.

Degrades gracefully with a clear warning if GPU host CUDA container is unreachable.
"""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

REMOTE_WORKER_CODE = r"""
import json, os, sys, time
from pathlib import Path
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
import spandrel
from transformers import AutoImageProcessor, AutoModelForDepthEstimation

def make_gaussian_kernel(size, sigma, device):
    ax = torch.arange(size, device=device, dtype=torch.float32) - (size - 1) * 0.5
    k1d = torch.exp(-(ax * ax) / (2.0 * sigma * sigma))
    k1d = k1d / k1d.sum()
    return (k1d[:, None] * k1d[None, :])[None, None, :, :]

def smooth_2d(x, ksize=7, sigma=2.0):
    t = x[None, None] if x.ndim == 2 else x
    pad = ksize // 2
    ker = make_gaussian_kernel(ksize, sigma, t.device)
    out = F.conv2d(F.pad(t, (pad, pad, pad, pad), mode="replicate"), ker)
    return out[0, 0] if x.ndim == 2 else out

def upscale_rgb_tiled(model, rgb_np, device, tile=384, pad=24):
    h, w, _ = rgb_np.shape
    out = np.zeros((h * 2, w * 2, 3), dtype=np.float32)
    t_in = torch.from_numpy(rgb_np.astype(np.float32) / 255.0).permute(2, 0, 1).unsqueeze(0).to(device)
    with torch.no_grad():
        for y0 in range(0, h, tile):
            for x0 in range(0, w, tile):
                y1, x1 = min(h, y0 + tile), min(w, x0 + tile)
                py0, px0 = max(0, y0 - pad), max(0, x0 - pad)
                py1, px1 = min(h, y1 + pad), min(w, x1 + pad)
                sr = model(t_in[:, :, py0:py1, px0:px1]).clamp(0.0, 1.0)
                oy0, ox0 = (y0 - py0) * 2, (x0 - px0) * 2
                oy1, ox1 = oy0 + (y1 - y0) * 2, ox0 + (x1 - x0) * 2
                out[y0 * 2:y1 * 2, x0 * 2:x1 * 2] = sr[0, :, oy0:oy1, ox0:ox1].permute(1, 2, 0).cpu().numpy()
    return np.clip(out * 255.0 + 0.5, 0, 255).astype(np.uint8)

def infer_depth_norm(processor, model, rgb_pil, target_hw, device):
    inputs = {k: v.to(device) for k, v in processor(images=rgb_pil, return_tensors="pt").items()}
    with torch.no_grad():
        pred = model(**inputs).predicted_depth
    depth = F.interpolate(pred.unsqueeze(1), size=target_hw, mode="bicubic", align_corners=False)[0, 0]
    return (depth - depth.min()) / (depth.max() - depth.min() + 1e-6)

def depth_to_normal_rgb(depth_01, alpha_01, strength=4.0):
    device = depth_01.device
    d = smooth_2d(depth_01, 9, 2.2)
    if alpha_01 is not None:
        mask = (alpha_01 > 0.15).float()
        pillow = smooth_2d(smooth_2d(mask, 21, 6.0), 21, 6.0) * mask
        d = smooth_2d((d * 0.68 + pillow * 0.48) * mask, 7, 1.8)
    sx = torch.tensor([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], device=device, dtype=torch.float32)[None, None] / 8.0
    sy = torch.tensor([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], device=device, dtype=torch.float32)[None, None] / 8.0
    dp = F.pad(d[None, None], (1, 1, 1, 1), mode="replicate")
    gx = F.conv2d(dp, sx)[0, 0]
    gy = F.conv2d(dp, sy)[0, 0]
    nx, ny, nz = -gx * strength, gy * strength, torch.ones_like(gx)
    ln = torch.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nx, ny, nz = nx / ln, ny / ln, nz / ln
    if alpha_01 is not None:
        m = (alpha_01 > 0.05).float()
        nx, ny, nz = nx * m, ny * m, nz * m + (1.0 - m)
    rgb = torch.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], dim=-1)
    return np.clip(rgb.cpu().numpy() * 255.0 + 0.5, 0, 255).astype(np.uint8)

in_dir = Path(sys.argv[1])
out_dir = Path(sys.argv[2])
files = json.loads(sys.argv[3])
out_dir.mkdir(parents=True, exist_ok=True)
device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
t0 = time.time()
print(f"[gpu-lookdev] device={device} count={len(files)}", flush=True)
esr = spandrel.ModelLoader().load_from_file("/data/upscalers/RealESRGAN_x2plus.pth").model.to(device).eval()
d_proc = AutoImageProcessor.from_pretrained("depth-anything/Depth-Anything-V2-Small-hf")
d_mod = AutoModelForDepthEstimation.from_pretrained("depth-anything/Depth-Anything-V2-Small-hf").to(device).eval()

for idx, fn in enumerate(files):
    fp = in_dir / fn
    if not fp.exists():
        continue
    stem = fp.stem
    img = Image.open(fp).convert("RGBA")
    arr = np.array(img)
    alpha = arr[:, :, 3]
    rgb_np = arr[:, :, :3]
    sr_rgb = upscale_rgb_tiled(esr, rgb_np, device, tile=384, pad=24)
    h2, w2 = sr_rgb.shape[:2]
    sr_alpha = np.array(Image.fromarray(alpha, mode="L").resize((w2, h2), Image.Resampling.BICUBIC))
    sr_rgba = np.dstack([sr_rgb, sr_alpha])
    Image.fromarray(sr_rgba, mode="RGBA").save(out_dir / fn)

    rgb_pil = Image.fromarray(sr_rgb, mode="RGB")
    d01 = infer_depth_norm(d_proc, d_mod, rgb_pil, (h2, w2), device)
    a01 = torch.from_numpy(sr_alpha.astype(np.float32) / 255.0).to(device)
    norm_rgb = depth_to_normal_rgb(d01, a01, strength=4.2)
    Image.fromarray(norm_rgb, mode="RGB").save(out_dir / f"{stem}-normal.png")
    print(f"[gpu-lookdev] ({idx+1}/{len(files)}) {fn} -> {w2}x{h2} + normal", flush=True)

print(f"[gpu-lookdev] DONE in {time.time() - t0:.1f}s", flush=True)
"""


def run(cmd, check=True):
    return subprocess.run(cmd, check=check, text=True, capture_output=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rig", action="append", default=[], help="Path to <creature>-rig.json (repeatable)")
    ap.add_argument("--extra", action="append", default=[], help="Extra PNG/JPG filenames relative to --dir")
    ap.add_argument("--dir", required=True, help="Assets directory containing part PNGs")
    ap.add_argument("--out-subdir", default="gpu-hd")
    ap.add_argument("--host", default="192.0.2.187")
    ap.add_argument("--user", default="user")
    ap.add_argument("--container", default="pocketcloud-video-gen")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    assets_dir = Path(args.dir).resolve()
    out_dir = assets_dir / args.out_subdir
    out_dir.mkdir(parents=True, exist_ok=True)

    target_files = []
    rig_docs = []
    for rp in args.rig:
        p = Path(rp).resolve()
        with open(p, "r", encoding="utf-8") as fh:
            doc = json.load(fh)
        rig_docs.append((p, doc))
        for pm in (doc.get("parts") or {}).values():
            src = pm.get("src")
            if src and src not in target_files:
                target_files.append(src)
    for ex in args.extra:
        if ex and ex not in target_files:
            target_files.append(ex)

    if not target_files:
        print("[gpu-lookdev] Nothing to process.")
        return

    print(f"[gpu-lookdev] Queued {len(target_files)} texture(s) -> {out_dir}")
    if args.dry_run:
        for fn in target_files:
            print("  -", fn)
        return

    ssh_target = f"{args.user}@{args.host}"
    remote_job = "/tmp/pc_lookdev_job"
    remote_in = f"{remote_job}/in"
    remote_out = f"{remote_job}/out"

    # Quick CUDA preflight
    probe = run(["ssh", "-o", "ConnectTimeout=6", ssh_target, f"docker exec {args.container} python3 -c \"import torch;print(torch.cuda.is_available())\""], check=False)
    if probe.returncode != 0 or "True" not in probe.stdout:
        print(f"[gpu-lookdev] WARN: GPU host CUDA unavailable ({probe.stderr.strip() or probe.stdout.strip()}). Falling back cleanly to base textures.", file=sys.stderr)
        sys.exit(2)

    run(["ssh", ssh_target, f"rm -rf {remote_job} && mkdir -p {remote_in} {remote_out} && chmod 777 {remote_in} {remote_out}"])

    # Upload textures + worker script
    local_paths = [str(assets_dir / fn) for fn in target_files if (assets_dir / fn).exists()]
    run(["scp", "-q"] + local_paths + [f"{ssh_target}:{remote_in}/"])
    script_tmp = out_dir / "_remote_worker.py"
    script_tmp.write_text(REMOTE_WORKER_CODE, encoding="utf-8")
    run(["scp", "-q", str(script_tmp), f"{ssh_target}:{remote_job}/worker.py"])
    script_tmp.unlink(missing_ok=True)

    # Execute inside CUDA container (using mounted /tmp or docker cp)
    run(["ssh", ssh_target, f"docker exec {args.container} rm -rf /tmp/pc_ld && docker cp {remote_job} {args.container}:/tmp/pc_ld"])
    cmd = f"docker exec {args.container} python3 /tmp/pc_ld/worker.py /tmp/pc_ld/in /tmp/pc_ld/out '{json.dumps(target_files)}'"
    proc = subprocess.run(["ssh", ssh_target, cmd], text=True)
    if proc.returncode != 0:
        print("[gpu-lookdev] ERROR: Remote GTX 1070 worker failed.", file=sys.stderr)
        sys.exit(proc.returncode)

    run(["ssh", ssh_target, f"docker cp {args.container}:/tmp/pc_ld/out/. {remote_out}/ && docker exec {args.container} rm -rf /tmp/pc_ld"])
    run(["scp", "-q", "-r", f"{ssh_target}:{remote_out}/.", str(out_dir) + "/"])
    run(["ssh", ssh_target, f"rm -rf {remote_job}"])

    # Emit <name>-rig-hd.json pointing to gpu-hd/ upscaled + normal textures
    for p, doc in rig_docs:
        hd_doc = json.loads(json.dumps(doc))
        for pm in (hd_doc.get("parts") or {}).values():
            src = pm.get("src", "")
            stem = Path(src).stem
            if (out_dir / src).exists():
                pm["hdSrc"] = f"{args.out_subdir}/{src}"
            if (out_dir / f"{stem}-normal.png").exists():
                pm["normalSrc"] = f"{args.out_subdir}/{stem}-normal.png"
        hd_path = p.with_name(p.stem.replace("-rig", "") + "-rig-hd.json")
        hd_path.write_text(json.dumps(hd_doc, indent=2), encoding="utf-8")
        print(f"[gpu-lookdev] Wrote {hd_path}")


if __name__ == "__main__":
    main()
