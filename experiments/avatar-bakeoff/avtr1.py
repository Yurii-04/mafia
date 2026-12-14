"""AVTR-1 (Avaturn) on Modal for the bake-off.

Needs a Modal secret `huggingface` with HF_TOKEN of an account that accepted the AVTR-1 license
(https://huggingface.co/avaturn-live/avtr-1). The first run downloads the weights and builds
TensorRT engines on the volume (once per GPU type); later runs reuse them.

    uvx modal run experiments/avatar-bakeoff/avtr1.py
"""

from __future__ import annotations

import json
import pathlib
import subprocess
import time

import modal
from common import CACHE, GPU, HERE, GpuMemory, gpu_name, load_inputs, metrics, save_results, unpack

image = (
    modal.Image.from_registry("nvidia/cuda:12.8.1-cudnn-devel-ubuntu22.04", add_python="3.12")
    .apt_install("git", "curl", "ffmpeg", "libgl1", "libglib2.0-0")
    # No GPU while the image builds: tell pixi which CUDA the runtime will have.
    .env({"CONDA_OVERRIDE_CUDA": "12.8", "AVTR1_LOCAL_STORAGE": f"{CACHE}/avtr1"})
    .run_commands(
        "curl -fsSL https://pixi.sh/install.sh | bash",
        "git clone --depth 1 https://github.com/avaturn-live/avtr-1 /opt/avtr1",
        "cd /opt/avtr1 && /root/.pixi/bin/pixi install -e renderer",
    )
    .add_local_file(HERE / "avtr1_driver.py", "/opt/avtr1/bakeoff_driver.py")
    .add_local_python_source("common")
)

app = modal.App("avatar-bakeoff-avtr1")
cache = modal.Volume.from_name("avatar-bakeoff-cache", create_if_missing=True)


@app.function(image=image, gpu=GPU, timeout=3600, volumes={CACHE: cache}, secrets=[modal.Secret.from_name("huggingface")])
def render(portraits: dict[str, bytes], clips: dict[str, bytes]) -> list[dict]:
    def pixi(*args: str) -> None:
        subprocess.run(["/root/.pixi/bin/pixi", "run", "-e", "renderer", "python", *args], cwd="/opt/avtr1", check=True)

    marker = pathlib.Path(CACHE) / "avtr1" / f".engines-{gpu_name().replace(' ', '_')}"
    if not marker.exists():
        t0 = time.perf_counter()
        pixi("scripts/download_artifacts.py")
        pixi("scripts/build_engines.py")
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.write_text(f"built in {time.perf_counter() - t0:.0f} s\n")
        cache.commit()

    work = pathlib.Path("/tmp/work")
    unpack(portraits, work / "portraits")
    unpack(clips, work / "audio")
    with GpuMemory() as mem:
        pixi("bakeoff_driver.py", str(work / "portraits"), str(work / "audio"), str(work / "out"))
    results = []
    for line in (work / "out" / "metrics.jsonl").read_text().splitlines():
        m = json.loads(line)
        results.append(
            metrics(
                m["portrait"],
                m["clip"],
                m["audio_s"],
                m["render_s"],
                first_chunk_s=m["first_chunk_s"],
                load_s=m["load_s"],
                peak_mib=mem.peak_mib,
                video=(work / "out" / f"{m['portrait']}__{m['clip']}.mp4").read_bytes(),
                resolution=m["resolution"],
            )
        )
    return results


@app.local_entrypoint()
def main() -> None:
    portraits, clips = load_inputs()
    save_results("avtr1", render.remote(portraits, clips))
