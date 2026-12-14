"""SoulX-FlashHead (Lite / Pro, Apache-2.0) on Modal for the bake-off.

    uvx modal run experiments/avatar-bakeoff/flashhead.py --model lite
    uvx modal run experiments/avatar-bakeoff/flashhead.py --model pro

"""

from __future__ import annotations

import pathlib
import time

import modal
from common import CACHE, GPU, GpuMemory, load_inputs, metrics, mux, save_results, unpack

FLASH_ATTN_WHEEL = (
    "https://github.com/Dao-AILab/flash-attention/releases/download/v2.8.0.post2/"
    "flash_attn-2.8.0.post2+cu12torch2.7cxx11abiTRUE-cp311-cp311-linux_x86_64.whl"
)

base_image = (
    modal.Image.from_registry("nvidia/cuda:12.8.1-cudnn-devel-ubuntu22.04", add_python="3.11")
    .apt_install("git", "ffmpeg", "libgl1", "libglib2.0-0")
    .pip_install("torch==2.7.1", "torchvision==0.22.1", index_url="https://download.pytorch.org/whl/cu128")
    .run_commands(
        "git clone --depth 1 https://github.com/Soul-AILab/SoulX-FlashHead /opt/flashhead",
        # mediapipe 0.10.9 (imported for the optional face crop) has no Python 3.11 wheel on Modal's
        # mirror, and 0.10.21 needs numpy<2, so opencv drops below 4.12; the nccl pin (multi-GPU only)
        # conflicts with torch 2.7.1; gradio and flask are for demos.
        "sed -i -e 's/^mediapipe==0.10.9/mediapipe==0.10.21/' -e 's/^opencv-python\\(-headless\\)*>=.*/opencv-python\\1==4.11.0.86/' "
        "-e '/^nvidia-nccl/d' -e '/^gradio/d' -e '/^flask/d' /opt/flashhead/requirements.txt",
        # Lower bounds pinned to the repo's era: newer xfuser needs a newer torch than 2.7.1.
        "sed -i -e 's/^xfuser>=/xfuser==/' -e 's/^diffusers>=/diffusers==/' -e 's/^accelerate>=/accelerate==/' "
        "/opt/flashhead/requirements.txt",
        "printf 'torch==2.7.1\\ntorchvision==0.22.1\\nnumpy<2\\n' > /tmp/torch.txt",
        "pip install -r /opt/flashhead/requirements.txt -c /tmp/torch.txt",
    )
    .pip_install(FLASH_ATTN_WHEEL)
    .run_commands(
        "python -c \"from huggingface_hub import snapshot_download as d; "
        "d('Soul-AILab/SoulX-FlashHead-1_3B', local_dir='/opt/flashhead/models/SoulX-FlashHead-1_3B'); "
        "d('facebook/wav2vec2-base-960h', local_dir='/opt/flashhead/models/wav2vec2-base-960h')\""
    )
    # torch.compile results survive between runs on the volume.
    .env({"TORCHINDUCTOR_CACHE_DIR": f"{CACHE}/inductor", "TRITON_CACHE_DIR": f"{CACHE}/triton"})
)
image = base_image.add_local_python_source("common")

app = modal.App("avatar-bakeoff-flashhead")
cache = modal.Volume.from_name("avatar-bakeoff-cache", create_if_missing=True)


@app.function(image=image, gpu=GPU, timeout=3600, volumes={CACHE: cache})
def render(model_type: str, portraits: dict[str, bytes], clips: dict[str, bytes]) -> list[dict]:
    import os
    import sys
    from collections import deque

    os.chdir("/opt/flashhead")  # the repo reads its yaml config by relative path
    sys.path.insert(0, "/opt/flashhead")
    import imageio
    import librosa
    import numpy as np
    import torch
    from flash_head.inference import get_audio_embedding, get_base_data, get_infer_params, get_pipeline, run_pipeline

    work = pathlib.Path("/tmp/work")
    portrait_paths = unpack(portraits, work / "portraits")
    clip_paths = unpack(clips, work / "audio")

    started = time.perf_counter()
    pipeline = get_pipeline(
        world_size=1,
        ckpt_dir="models/SoulX-FlashHead-1_3B",
        wav2vec_dir="models/wav2vec2-base-960h",
        model_type=model_type,
    )
    get_base_data(pipeline, cond_image_path_or_dir=str(work / "portraits"), base_seed=42, use_face_crop=False)
    load_s = time.perf_counter() - started

    p = get_infer_params()
    sr, fps, frame_num, motion = p["sample_rate"], p["tgt_fps"], p["frame_num"], p["motion_frames_num"]
    slice_len = (frame_num - motion) * sr // fps
    cached = sr * p["cached_audio_duration"]
    end_idx = p["cached_audio_duration"] * fps
    start_idx = end_idx - frame_num

    def run(person: str, speech: np.ndarray) -> tuple[list, list[float]]:
        """The repo's streaming loop (generate_video.py, audio_encode_mode=stream), timed per chunk."""
        pipeline.reset_person_name(person)
        if len(speech) % slice_len:
            speech = np.concatenate([speech, np.zeros(slice_len - len(speech) % slice_len, np.float32)])
        window = deque([0.0] * cached, maxlen=cached)
        frames, times = [], []
        for piece in speech.reshape(-1, slice_len):
            torch.cuda.synchronize()
            t0 = time.perf_counter()
            window.extend(piece.tolist())
            emb = get_audio_embedding(pipeline, np.array(window), start_idx, end_idx)
            video = run_pipeline(pipeline, emb)[motion:]
            torch.cuda.synchronize()
            times.append(time.perf_counter() - t0)
            frames.append(video.cpu())
        return frames, times

    # The first call compiles (torch.compile max-autotune): keep it out of the per-clip numbers.
    t0 = time.perf_counter()
    run(portrait_paths[0].stem, np.zeros(sr * 2, np.float32))
    warmup_s = time.perf_counter() - t0
    cache.commit()

    results = []
    for portrait in portrait_paths:
        for clip in clip_paths:
            speech, _ = librosa.load(str(clip), sr=sr, mono=True)
            with GpuMemory() as mem:
                frames, times = run(portrait.stem, speech)
            out = work / f"{portrait.stem}__{clip.stem}.mp4"
            silent = work / f"{portrait.stem}__{clip.stem}.silent.mp4"
            with imageio.get_writer(str(silent), fps=fps, codec="h264", ffmpeg_params=["-bf", "0"]) as w:
                for chunk in frames:
                    for frame in chunk.numpy().astype(np.uint8):
                        w.append_data(frame)
            mux(silent, clip, out)
            results.append(
                metrics(
                    portrait.stem,
                    clip.stem,
                    len(speech) / sr,
                    sum(times),
                    first_chunk_s=times[0],
                    load_s=load_s,
                    warmup_s=warmup_s,
                    peak_mib=mem.peak_mib,
                    video=out.read_bytes(),
                    resolution="512x512",
                )
            )
    return results


@app.local_entrypoint()
def main(model: str = "lite") -> None:
    portraits, clips = load_inputs()
    save_results(f"flashhead-{model}", render.remote(model, portraits, clips))
