#!/usr/bin/env python3
"""
Tier-2 GPU Motion Reference Curve Extractor for Pocket Cloud Video Studio.

Delegates cluttered / moving-camera reference clips to gpu-host-1's
pocketcloud-video-gen container using Depth-Anything-V2 foreground separation
and gradient/centroid tracking, outputting the canonical MotionCurveBundle v1 JSON.

Respects GTX 1070 concurrency=1 and thermal cooldown guards (aborts cleanly if
busy or >=78C so motion-curve-extractor.js falls back to Tier-1 local extraction).
"""

import argparse
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

REMOTE_SCRIPT = r"""
import json, subprocess, sys, math
from pathlib import Path
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from transformers import AutoImageProcessor, AutoModelForDepthEstimation

clip_path = sys.argv[1]
out_path = sys.argv[2]
fps = float(sys.argv[3])
roi = [float(x) for x in sys.argv[4].split(",")]
flip_x = sys.argv[5] == "1"

probe = json.loads(subprocess.check_output([
    "ffprobe", "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height:format=duration", "-of", "json", clip_path
]).decode())
st = (probe.get("streams") or [{}])[0]
cw_src = int(st.get("width") or 320)
ch_src = int(st.get("height") or 240)
dur = max(0.2, float((probe.get("format") or {}).get("duration") or 1.0))

rx0, ry0, rx1, ry1 = roi
crop_w = max(16, int(round((rx1 - rx0) * cw_src)))
crop_h = max(16, int(round((ry1 - ry0) * ch_src)))
crop_x = max(0, min(cw_src - crop_w, int(round(rx0 * cw_src))))
crop_y = max(0, min(ch_src - crop_h, int(round(ry0 * ch_src))))
tw = 160
th = max(48, int(round((crop_h / max(1, crop_w)) * tw / 2)) * 2)

vf = f"crop={crop_w}:{crop_h}:{crop_x}:{crop_y},fps={fps},scale={tw}:{th}:flags=area"
raw = subprocess.check_output([
    "ffmpeg", "-v", "error", "-i", clip_path, "-frames:v", "120",
    "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
])
frame_bytes = tw * th * 3
n = len(raw) // frame_bytes
if n < 2:
    raise RuntimeError("fewer than 2 frames")

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
d_proc = AutoImageProcessor.from_pretrained("depth-anything/Depth-Anything-V2-Small-hf")
d_mod = AutoModelForDepthEstimation.from_pretrained("depth-anything/Depth-Anything-V2-Small-hf").to(device).eval()

frames = np.frombuffer(raw[:n * frame_bytes], dtype=np.uint8).reshape(n, th, tw, 3)
stats = []
bbox_track = []
prev_gray = None
energy = []
sign = -1.0 if flip_x else 1.0

for i in range(n):
    rgb = frames[i]
    gray = rgb.mean(axis=2)
    pil = Image.fromarray(rgb, mode="RGB")
    inp = {k: v.to(device) for k, v in d_proc(images=pil, return_tensors="pt").items()}
    with torch.no_grad():
        pred = d_mod(**inp).predicted_depth
    depth = F.interpolate(pred.unsqueeze(1), size=(th, tw), mode="bicubic", align_corners=False)[0, 0].cpu().numpy()
    d_norm = (depth - depth.min()) / (depth.max() - depth.min() + 1e-6)
    thr = np.percentile(d_norm, 68)
    mask = d_norm >= thr
    if prev_gray is not None:
        flow_mag = np.abs(gray - prev_gray)
        m_flow = flow_mag > 14.0
        if m_flow.sum() > 24:
            mask = mask | m_flow
        energy.append(float(np.clip(m_flow.mean() * 4.0, 0.0, 1.5)))
    else:
        energy.append(0.0)
    prev_gray = gray

    ys, xs = np.where(mask)
    if len(xs) < 12:
        ys, xs = np.array([th // 2]), np.array([tw // 2])
    x0, x1, y0, y1 = float(xs.min()), float(xs.max()), float(ys.min()), float(ys.max())
    cx, cy = float(xs.mean()), float(ys.mean())
    dx, dy = xs - cx, ys - cy
    mu20, mu02, mu11 = float((dx * dx).mean()), float((dy * dy).mean()), float((dx * dy).mean())
    pitch = 0.5 * math.atan2(2.0 * mu11, mu20 - mu02) * 180.0 / math.pi * sign
    up = dy < 0
    lo = ~up
    u_dx = float(dx[up].mean()) * sign if up.any() else 0.0
    l_dx = float(dx[lo].mean()) * sign if lo.any() else 0.0
    stats.append((x0, y0, x1, y1, max(1.0, x1 - x0 + 1), max(1.0, y1 - y0 + 1), cx, cy, pitch, u_dx, l_dx))
    bbox_track.append([
        round(rx0 + (x0 / tw) * (rx1 - rx0), 4),
        round(ry0 + (y0 / th) * (ry1 - ry0), 4),
        round(rx0 + ((x1 + 1) / tw) * (rx1 - rx0), 4),
        round(ry0 + ((y1 + 1) / th) * (ry1 - ry0), 4),
        round(pitch, 2),
    ])

h_med = max(8.0, float(np.median([s[5] for s in stats])))
ar_med = max(0.1, float(np.median([s[4] / s[5] for s in stats])))
foot_base = float(np.percentile([s[3] for s in stats], 85))
t = np.arange(n) / fps
cx_arr = np.array([s[6] * sign / h_med for s in stats])
cy_arr = np.array([s[7] / h_med for s in stats])
cx_norm = cx_arr - cx_arr[0]
cy_norm = cy_arr - cy_arr[0]
bob_raw = -cy_arr
p_lin = np.polyfit(np.arange(n), bob_raw, 1)
bob_norm = bob_raw - np.polyval(p_lin, np.arange(n))
foot_lift = np.array([max(0.0, foot_base - s[3]) / h_med for s in stats])
squash = np.array([np.clip((s[4] / s[5]) / ar_med - 1.0, -0.6, 0.6) for s in stats])
pitch_arr = np.array([s[8] for s in stats])
pitch_norm = np.clip(pitch_arr - float(np.median(pitch_arr)), -65.0, 65.0)
u_swing = np.array([s[9] / h_med for s in stats])
l_swing = np.array([s[10] / h_med for s in stats])
vx = np.gradient(cx_norm, t)
vy = np.gradient(cy_norm, t)
spd = np.hypot(vx, vy)

freqs = np.linspace(0.35, min(6.5, fps / 2.2), 24)
w = np.hanning(n)
zb = (bob_norm - bob_norm.mean()) / max(1e-6, bob_norm.std())
mags = []
best_mag, best_hz, best_ph = -1.0, 0.0, 0.0
for f in freqs:
    ang = 2.0 * math.pi * f * t
    re = float((zb * w * np.cos(ang)).sum()) / n
    im = float((-zb * w * np.sin(ang)).sum()) / n
    mg = math.hypot(re, im)
    mags.append(round(mg, 5))
    if mg > best_mag:
        best_mag, best_hz, best_ph = mg, float(f), math.atan2(im, re)

def amp(a):
    return round(max(0.0, float((np.percentile(a, 95) - np.percentile(a, 5)) * 0.5)), 4)

duty = round(float(np.clip((foot_lift < 0.08).mean(), 0.35, 0.82)), 3)

bundle = {
    "version": 1,
    "extractorTier": "gpu-flow",
    "sampleFps": round(fps, 2),
    "durationSec": round(dur, 3),
    "sampleCount": n,
    "flipRefX": flip_x,
    "roi": roi,
    "t": [round(float(x), 3) for x in t],
    "channels": {
        "cxNorm": [round(float(x), 4) for x in cx_norm],
        "cyNorm": [round(float(x), 4) for x in cy_norm],
        "vxNorm": [round(float(x), 4) for x in vx],
        "vyNorm": [round(float(x), 4) for x in vy],
        "speedNorm": [round(float(x), 4) for x in spd],
        "bobNorm": [round(float(x), 4) for x in bob_norm],
        "footLiftNorm": [round(float(x), 4) for x in foot_lift],
        "squashIndex": [round(float(x), 4) for x in squash],
        "pitchDeg": [round(float(x), 2) for x in pitch_norm],
        "upperSwing": [round(float(x), 4) for x in u_swing],
        "lowerSwing": [round(float(x), 4) for x in l_swing],
        "motionEnergy": [round(float(x), 4) for x in energy],
    },
    "spectral": {
        "dominantHz": round(best_hz, 3),
        "cyclePeriodSec": round(1.0 / best_hz, 3) if best_hz > 0.05 else 0,
        "phaseRad": round(best_ph, 4),
        "freqsHz": [round(float(x), 3) for x in freqs],
        "magnitudes": mags,
    },
    "summary": {
        "dominantHz": round(best_hz, 3),
        "cyclePeriodSec": round(1.0 / best_hz, 3) if best_hz > 0.05 else 0,
        "phaseRad": round(best_ph, 4),
        "dutyRatio": duty,
        "bobAmpNorm": amp(bob_norm),
        "footLiftAmpNorm": amp(foot_lift),
        "squashAmp": amp(squash),
        "pitchAmpDeg": round(max(0.0, float((np.percentile(pitch_norm, 95) - np.percentile(pitch_norm, 5)) * 0.5)), 2),
        "upperSwingAmp": amp(u_swing),
        "lowerSwingAmp": amp(l_swing),
        "meanSpeedNorm": round(float(spd.mean()), 4),
        "burstPeaksSec": [],
    },
    "bboxTrack": bbox_track,
    "sourceMeta": {"clipWidth": cw_src, "clipHeight": ch_src, "workWidth": tw, "workHeight": th, "device": str(device)},
}
Path(out_path).write_text(json.dumps(bundle))
print(json.dumps({"ok": True, "frames": n, "device": str(device)}))
"""


def resolve_gpu_host(explicit=""):
    if explicit:
        return explicit.strip()
    env_host = os.environ.get("GPU_HOST", "").strip()
    if env_host:
        return env_host
    peers_file = Path.home() / ".cluster" / "peers.json"
    if peers_file.exists():
        try:
            data = json.loads(peers_file.read_text())
            nodes = data if isinstance(data, list) else data.get("peers") or data.get("nodes") or []
            for n in nodes:
                if isinstance(n, dict) and "gpu" in (n.get("roles") or []):
                    return n.get("lanIp") or n.get("ip") or n.get("tailscaleIp") or ""
        except Exception:
            pass
    return ""


def check_gpu_thermal_and_idle(host):
    if not host:
        return False, "gpu_host_unresolved"
    try:
        with urllib.request.urlopen(f"http://{host}:8883/status", timeout=4) as resp:
            st = json.loads(resp.read().decode())
        if st.get("busy"):
            return False, "gpu_busy"
        temp = st.get("gpuTempC")
        if temp is not None and float(temp) >= 78.0:
            return False, f"gpu_hot_{temp}C"
        return True, "ok"
    except Exception as exc:
        return False, f"gpu_status_unreachable:{exc}"


def main():
    ap = argparse.ArgumentParser(description="Tier-2 GPU Motion Reference Curve Extractor")
    ap.add_argument("--clip", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--roi", default="0,0,1,1")
    ap.add_argument("--fps", type=float, default=15.0)
    ap.add_argument("--flip-x", action="store_true")
    ap.add_argument("--gpu-host", default="")
    ap.add_argument("--ssh-user", default=os.environ.get("GPU_SSH_USER", os.environ.get("USER", "user")))
    ap.add_argument("--container", default="pocketcloud-video-gen")
    args = ap.parse_args()

    host = resolve_gpu_host(args.gpu_host)
    ok, reason = check_gpu_thermal_and_idle(host)
    if not ok:
        print(f"[gpu-motion-extract] unavailable: {reason}", file=sys.stderr)
        sys.exit(2)

    remote_dir = f"/tmp/vs-mref-{os.getpid()}"
    ssh_target = f"{args.ssh_user}@{host}"
    clip = Path(args.clip)
    out = Path(args.out)

    try:
        subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", ssh_target, f"mkdir -p {remote_dir}"], check=True)
        subprocess.run(["scp", "-q", "-o", "BatchMode=yes", str(clip), f"{ssh_target}:{remote_dir}/clip.mp4"], check=True)
        subprocess.run(
            ["ssh", "-o", "BatchMode=yes", ssh_target, f"cat > {remote_dir}/worker.py"],
            input=REMOTE_SCRIPT.encode(),
            check=True,
        )
        subprocess.run(
            [
                "ssh",
                "-o",
                "BatchMode=yes",
                ssh_target,
                f"docker exec {args.container} python3 {remote_dir}/worker.py {remote_dir}/clip.mp4 {remote_dir}/curves.json {args.fps} {args.roi} {'1' if args.flip_x else '0'}",
            ],
            check=True,
            timeout=80,
        )
        subprocess.run(["scp", "-q", "-o", "BatchMode=yes", f"{ssh_target}:{remote_dir}/curves.json", str(out)], check=True)
    finally:
        subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=4", ssh_target, f"rm -rf {remote_dir}"], check=False)


if __name__ == "__main__":
    main()
