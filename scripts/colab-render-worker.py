#!/usr/bin/env python3
"""Remote Google Colab GPU batch I2V/T2V render worker for Pocket Cloud Video Studio."""

from __future__ import annotations

import gc
import json
import math
import os
import subprocess
import time
from pathlib import Path

import numpy as np
import torch
from diffusers.utils import export_to_video, load_image
from PIL import Image
from scipy.io import wavfile


ROOT = Path("/content/pc_render")
MANIFEST_PATH = ROOT / "manifest.json"
RESULTS_PATH = ROOT / "results.json"
IN_DIR = ROOT / "in"
OUT_DIR = ROOT / "out"
RAW_DIR = ROOT / "raw"


def emit_progress(payload: dict) -> None:
    print(f"PC_PROGRESS {json.dumps(payload)}", flush=True)


def _round_mult(value: int, mult: int, minimum: int) -> int:
    return max(minimum, int(round(value / mult) * mult))


def _ltx_dimensions(target_w: int, target_h: int, duration_sec: float) -> tuple[int, int, int, int]:
    is_portrait = target_h > target_w
    gen_w, gen_h = (448, 768) if is_portrait else (768, 448)
    gen_fps = 24
    raw_frames = max(49, int(round(max(2.0, duration_sec) * gen_fps)))
    k = max(6, int(math.ceil((raw_frames - 1) / 8.0)))
    num_frames = min(201, k * 8 + 1)
    return gen_w, gen_h, num_frames, gen_fps


def _ltx2_dimensions(target_w: int, target_h: int, duration_sec: float, vram_gb: float = 80.0) -> tuple[int, int, int, int]:
    is_portrait = target_h > target_w
    if vram_gb >= 60.0:
        gen_w, gen_h = (576, 1024) if is_portrait else (1024, 576)
    elif vram_gb >= 35.0:
        gen_w, gen_h = (512, 896) if is_portrait else (896, 512)
    else:
        gen_w, gen_h = (448, 768) if is_portrait else (768, 448)
    gen_fps = 24
    raw_frames = max(49, int(round(max(2.0, duration_sec) * gen_fps)))
    k = max(6, int(math.ceil((raw_frames - 1) / 8.0)))
    num_frames = min(201, k * 8 + 1)
    return gen_w, gen_h, num_frames, gen_fps


def _wan_dimensions(target_w: int, target_h: int, duration_sec: float, is_wan22: bool = False) -> tuple[int, int, int, int]:
    is_portrait = target_h > target_w
    if is_wan22:
        gen_w, gen_h = (704, 1280) if is_portrait else (1280, 704)
    else:
        gen_w, gen_h = (480, 832) if is_portrait else (832, 480)
    gen_fps = 16
    raw_frames = max(33, int(round(max(2.0, duration_sec) * gen_fps)))
    k = max(8, int(math.ceil((raw_frames - 1) / 4.0)))
    num_frames = min(121, k * 4 + 1)
    return gen_w, gen_h, num_frames, gen_fps


def _load_pipeline(engine: str, vram_gb: float):
    if engine in ("ltx2-i2v", "ltx2-t2v"):
        if engine == "ltx2-i2v":
            from diffusers import LTX2ImageToVideoPipeline as PipeCls
        else:
            from diffusers import LTX2Pipeline as PipeCls
        model_id = os.environ.get("PC_LTX2_MODEL", "Lightricks/LTX-2")
        pipe = PipeCls.from_pretrained(model_id, torch_dtype=torch.bfloat16)
        if vram_gb < 35.0 and hasattr(pipe, "enable_sequential_cpu_offload"):
            pipe.enable_sequential_cpu_offload()
        else:
            pipe.enable_model_cpu_offload()
        if hasattr(pipe, "vae") and hasattr(pipe.vae, "enable_tiling"):
            pipe.vae.enable_tiling()
        return pipe, model_id

    if engine == "wan22-i2v":
        from diffusers import WanImageToVideoPipeline as PipeCls

        model_id = os.environ.get("PC_WAN22_I2V_MODEL", "Wan-AI/Wan2.2-I2V-A14B-Diffusers")
        pipe = PipeCls.from_pretrained(model_id, torch_dtype=torch.bfloat16)
        pipe.enable_model_cpu_offload()
        if hasattr(pipe, "vae") and hasattr(pipe.vae, "enable_tiling"):
            pipe.vae.enable_tiling()
        return pipe, model_id

    if engine in ("wan-i2v", "wan-t2v"):
        if engine == "wan-i2v":
            from diffusers import WanImageToVideoPipeline as PipeCls

            model_id = os.environ.get("PC_WAN_I2V_MODEL", "Wan-AI/Wan2.1-I2V-14B-480P-Diffusers")
        else:
            from diffusers import WanPipeline as PipeCls

            model_id = os.environ.get("PC_WAN_T2V_MODEL", "Wan-AI/Wan2.1-T2V-14B-Diffusers")
        pipe = PipeCls.from_pretrained(model_id, torch_dtype=torch.bfloat16)
        if vram_gb >= 60.0:
            pipe.to("cuda")
        else:
            pipe.enable_model_cpu_offload()
            if hasattr(pipe, "enable_vae_tiling"):
                pipe.enable_vae_tiling()
        return pipe, model_id

    if engine == "ltx-t2v":
        from diffusers import LTXPipeline as PipeCls
    else:
        from diffusers import LTXImageToVideoPipeline as PipeCls
    model_id = os.environ.get("PC_LTX_MODEL", "Lightricks/LTX-Video")
    pipe_kwargs = {"torch_dtype": torch.bfloat16}
    try:
        from transformers import T5Tokenizer

        pipe_kwargs["tokenizer"] = T5Tokenizer.from_pretrained(model_id, subfolder="tokenizer", use_fast=False)
    except Exception:
        pass
    pipe = PipeCls.from_pretrained(model_id, **pipe_kwargs)
    if vram_gb >= 20.0:
        pipe.to("cuda")
    else:
        pipe.enable_model_cpu_offload()
    if hasattr(pipe, "enable_vae_tiling"):
        pipe.enable_vae_tiling()
    return pipe, model_id


def _write_ltx2_wav(audio_tensor, wav_path: Path, sample_rate: int) -> None:
    if isinstance(audio_tensor, torch.Tensor):
        aud = audio_tensor.detach().float().cpu().numpy()
    else:
        aud = np.asarray(audio_tensor, dtype=np.float32)
    aud = np.squeeze(aud)
    if aud.ndim == 2 and aud.shape[0] <= 8 and aud.shape[1] > aud.shape[0]:
        aud = aud.T
    aud = np.clip(aud, -1.0, 1.0)
    pcm16 = (aud * 32767.0).round().astype(np.int16)
    wavfile.write(str(wav_path), int(sample_rate), pcm16)


def _upscale_and_normalize(
    raw_mp4: Path,
    out_mp4: Path,
    target_w: int,
    target_h: int,
    target_fps: int,
    raw_wav: Path | None = None,
) -> None:
    vf = (
        f"scale={target_w}:{target_h}:flags=lanczos:force_original_aspect_ratio=increase,"
        f"crop={target_w}:{target_h},"
        f"unsharp=3:3:0.35:3:3:0.0,"
        f"fps={target_fps},"
        f"format=yuv420p"
    )
    cmd = ["ffmpeg", "-y", "-i", str(raw_mp4)]
    if raw_wav is not None and raw_wav.exists():
        cmd.extend(["-i", str(raw_wav)])
    cmd.extend(
        [
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "17",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
        ]
    )
    if raw_wav is not None and raw_wav.exists():
        cmd.extend(["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-shortest"])
    else:
        cmd.append("-an")
    cmd.append(str(out_mp4))
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg upscale failed: {proc.stderr[-600:]}")


def main() -> None:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing render manifest: {MANIFEST_PATH}")
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA GPU is not available on this Colab runtime.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    engine = str(manifest.get("engine") or "ltx2-i2v").strip().lower()
    clips = manifest.get("clips") or []
    if not clips:
        RESULTS_PATH.write_text(json.dumps({"ok": True, "clips": []}), encoding="utf-8")
        return

    props = torch.cuda.get_device_properties(0)
    gpu_name = props.name
    vram_gb = props.total_memory / (1024 ** 3)
    emit_progress(
        {
            "stage": "loading_model",
            "engine": engine,
            "gpuName": gpu_name,
            "vramGb": round(vram_gb, 1),
            "clipTotal": len(clips),
        }
    )

    pipe, model_id = _load_pipeline(engine, vram_gb)
    results = []

    for idx, clip in enumerate(clips):
        clip_id = str(clip.get("id") or f"clip-{idx + 1}")
        target_w = _round_mult(int(clip.get("width") or 1920), 2, 320)
        target_h = _round_mult(int(clip.get("height") or 1080), 2, 320)
        target_fps = max(24, min(60, int(clip.get("fps") or 30)))
        duration_sec = max(2.0, min(10.0, float(clip.get("durationSec") or 5.0)))
        seed = int(clip.get("seed") if clip.get("seed") is not None else (42 + idx * 17))
        prompt = str(clip.get("prompt") or "Smooth natural cinematic motion, coherent lighting, crisp detail").strip()
        neg_prompt = str(
            clip.get("negativePrompt")
            or "shaky, glitchy, low quality, worst quality, deformed, distorted, disfigured, motion smear, motion artifacts, burnt-in text, watermark"
        ).strip()
        output_file = os.path.basename(str(clip.get("outputFile") or f"{clip_id}.mp4"))
        image_file = clip.get("imageFile")

        emit_progress(
            {
                "stage": "generating",
                "clipIndex": idx + 1,
                "clipTotal": len(clips),
                "clipId": clip_id,
                "outputFile": output_file,
            }
        )
        t0 = time.time()
        generator = torch.Generator(device="cpu").manual_seed(seed)
        raw_mp4 = RAW_DIR / f"{clip_id}_raw.mp4"
        raw_wav: Path | None = None
        has_native_audio = False

        if engine in ("ltx2-i2v", "ltx2-t2v"):
            gen_w, gen_h, num_frames, gen_fps = _ltx2_dimensions(target_w, target_h, duration_sec, vram_gb=vram_gb)
            steps = int(clip.get("steps") or 32)
            guidance = float(clip.get("guidanceScale") or 4.0)
            kwargs = {
                "prompt": prompt,
                "negative_prompt": neg_prompt,
                "width": gen_w,
                "height": gen_h,
                "num_frames": num_frames,
                "frame_rate": float(gen_fps),
                "num_inference_steps": steps,
                "guidance_scale": guidance,
                "generator": generator,
                "output_type": "np",
                "return_dict": False,
            }
            if engine == "ltx2-i2v":
                import importlib.util

                if not image_file:
                    raise ValueError(f"Clip '{clip_id}' requires imageFile for {engine}")
                img_path = IN_DIR / os.path.basename(str(image_file))
                kwargs["image"] = load_image(str(img_path)).resize((gen_w, gen_h))
                if importlib.util.find_spec("av") is None:
                    kwargs["crf"] = 0

            video_np, audio_out = pipe(**kwargs)
            vid_arr = video_np[0]
            if np.issubdtype(vid_arr.dtype, np.floating):
                vid_arr = (np.clip(vid_arr, 0.0, 1.0) * 255.0).round().astype(np.uint8)
            frames = [Image.fromarray(frame) for frame in vid_arr]
            export_to_video(frames, str(raw_mp4), fps=gen_fps)

            if audio_out is not None and len(audio_out) > 0:
                sr = int(
                    getattr(getattr(getattr(pipe, "vocoder", None), "config", None), "output_sampling_rate", 24000)
                    or 24000
                )
                raw_wav = RAW_DIR / f"{clip_id}_raw.wav"
                _write_ltx2_wav(audio_out[0], raw_wav, sr)
                has_native_audio = True
        elif engine in ("wan22-i2v", "wan-i2v", "wan-t2v"):
            is_wan22 = engine == "wan22-i2v"
            gen_w, gen_h, num_frames, gen_fps = _wan_dimensions(target_w, target_h, duration_sec, is_wan22=is_wan22)
            steps = int(clip.get("steps") or (36 if is_wan22 else 28))
            guidance = float(clip.get("guidanceScale") or (4.0 if is_wan22 else 5.0))
            kwargs = {
                "prompt": prompt,
                "negative_prompt": neg_prompt,
                "width": gen_w,
                "height": gen_h,
                "num_frames": num_frames,
                "num_inference_steps": steps,
                "guidance_scale": guidance,
                "generator": generator,
            }
            if engine in ("wan22-i2v", "wan-i2v"):
                if not image_file:
                    raise ValueError(f"Clip '{clip_id}' requires imageFile for {engine}")
                img_path = IN_DIR / os.path.basename(str(image_file))
                kwargs["image"] = load_image(str(img_path)).resize((gen_w, gen_h))
            frames = pipe(**kwargs).frames[0]
            export_to_video(frames, str(raw_mp4), fps=gen_fps)
        else:
            gen_w, gen_h, num_frames, gen_fps = _ltx_dimensions(target_w, target_h, duration_sec)
            steps = int(clip.get("steps") or 36)
            guidance = float(clip.get("guidanceScale") or 3.5)
            kwargs = {
                "prompt": prompt,
                "negative_prompt": neg_prompt,
                "width": gen_w,
                "height": gen_h,
                "num_frames": num_frames,
                "num_inference_steps": steps,
                "guidance_scale": guidance,
                "generator": generator,
            }
            vae_cfg = getattr(getattr(pipe, "vae", None), "config", None)
            if vae_cfg and getattr(vae_cfg, "timestep_conditioning", False):
                kwargs["decode_timestep"] = 0.03
                kwargs["decode_noise_scale"] = 0.025
            if engine == "ltx-i2v":
                if not image_file:
                    raise ValueError(f"Clip '{clip_id}' requires imageFile for {engine}")
                img_path = IN_DIR / os.path.basename(str(image_file))
                kwargs["image"] = load_image(str(img_path)).resize((gen_w, gen_h))
            frames = pipe(**kwargs).frames[0]
            export_to_video(frames, str(raw_mp4), fps=gen_fps)

        out_mp4 = OUT_DIR / output_file
        emit_progress(
            {
                "stage": "upscaling",
                "clipIndex": idx + 1,
                "clipTotal": len(clips),
                "clipId": clip_id,
                "outputFile": output_file,
                "nativeAudio": has_native_audio,
            }
        )
        _upscale_and_normalize(raw_mp4, out_mp4, target_w, target_h, target_fps, raw_wav=raw_wav)

        elapsed = round(time.time() - t0, 2)
        results.append(
            {
                "id": clip_id,
                "outputFile": output_file,
                "engine": engine,
                "modelId": model_id,
                "gpuName": gpu_name,
                "genSize": [gen_w, gen_h],
                "targetSize": [target_w, target_h],
                "numFrames": num_frames,
                "genFps": gen_fps,
                "targetFps": target_fps,
                "nativeAudio": has_native_audio,
                "elapsedSec": elapsed,
                "bytes": out_mp4.stat().st_size,
            }
        )
        emit_progress(
            {
                "stage": "done",
                "clipIndex": idx + 1,
                "clipTotal": len(clips),
                "clipId": clip_id,
                "outputFile": output_file,
                "elapsedSec": elapsed,
                "nativeAudio": has_native_audio,
            }
        )
        del frames
        gc.collect()
        torch.cuda.empty_cache()

    RESULTS_PATH.write_text(
        json.dumps(
            {
                "ok": True,
                "engine": engine,
                "modelId": model_id,
                "gpuName": gpu_name,
                "vramGb": round(vram_gb, 1),
                "clips": results,
            },
            indent=2,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
