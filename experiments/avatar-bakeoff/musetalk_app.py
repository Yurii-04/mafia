"""MuseTalk 1.5 (MIT, Whisper audio encoder) on Modal for the bake-off: redraws only the mouth.
Not named musetalk.py: Modal puts this file on the path, where it would shadow the repo's package.

    uvx modal run experiments/avatar-bakeoff/musetalk_app.py
    uvx modal run experiments/avatar-bakeoff/musetalk_app.py --base flashhead-lite

`--base <model>` lip-syncs over that model's silent clip (`<portrait>__silence.mp4`) instead of the
still portrait: the "idle loop + mouth only" variant.
"""

from __future__ import annotations

import pathlib
import subprocess
import time

import modal
from common import GPU, HERE, GpuMemory, load_inputs, metrics, save_results, unpack, wav_seconds

image = (
    modal.Image.from_registry("nvidia/cuda:11.8.0-cudnn8-devel-ubuntu22.04", add_python="3.11")
    .apt_install("git", "ffmpeg", "libgl1", "libglib2.0-0", "curl")
    .pip_install("torch==2.0.1", "torchvision==0.15.2", "torchaudio==2.0.2", index_url="https://download.pytorch.org/whl/cu118")
    .run_commands("git clone --depth 1 https://github.com/TMElyralab/MuseTalk /opt/musetalk")
    .pip_install(
        "diffusers==0.30.2",
        "accelerate==0.28.0",
        "numpy==1.23.5",
        "opencv-python==4.9.0.80",
        "soundfile==0.12.1",
        "transformers==4.39.2",
        "huggingface_hub==0.30.2",
        "librosa==0.11.0",
        "einops==0.8.1",
        "gdown",
        "requests",
        "imageio[ffmpeg]",
        "omegaconf",
        "ffmpeg-python",
        "setuptools<70",  # openmim still imports pkg_resources
    )
    # Later installs (mim, xtcocotools) would pull numpy 2, which the pinned opencv/torch cannot load.
    .run_commands("echo 'numpy==1.23.5' > /etc/pip-constraints.txt")
    .env({"PIP_CONSTRAINT": "/etc/pip-constraints.txt"})
    .run_commands(
        "pip install -U openmim",
        "mim install mmengine",
        'mim install "mmcv==2.0.1"',
        'mim install "mmdet==3.1.0"',
        # mmpose needs chumpy, whose setup.py imports pip: build it outside pip's isolated env.
        "pip install wheel && pip install --no-build-isolation chumpy==0.70",
        'mim install "mmpose==1.1.0"',
    )
    .run_commands(
        "cd /opt/musetalk && python -c \"from huggingface_hub import hf_hub_download as d; "
        "[d('TMElyralab/MuseTalk', f, local_dir='models') for f in ('musetalkV15/musetalk.json', 'musetalkV15/unet.pth')]; "
        "[d('stabilityai/sd-vae-ft-mse', f, local_dir='models/sd-vae') for f in ('config.json', 'diffusion_pytorch_model.bin')]; "
        "[d('openai/whisper-tiny', f, local_dir='models/whisper') for f in ('config.json', 'pytorch_model.bin', 'preprocessor_config.json')]; "
        "d('yzd-v/DWPose', 'dw-ll_ucoco_384.pth', local_dir='models/dwpose')\"",
        "mkdir -p /opt/musetalk/models/face-parse-bisent",
        "cd /opt/musetalk && gdown 154JgKpzCPW82qINcVieuPH3fZ2e0P812 -O models/face-parse-bisent/79999_iter.pth",
        "curl -L https://download.pytorch.org/models/resnet18-5c106cde.pth -o /opt/musetalk/models/face-parse-bisent/resnet18-5c106cde.pth",
    )
    .add_local_python_source("common")
)

app = modal.App("avatar-bakeoff-musetalk")


@app.function(image=image, gpu=GPU, timeout=3600)
def render(sources: dict[str, bytes], clips: dict[str, bytes]) -> list[dict]:
    """One CLI run per clip, as the repo works: render_s includes loading the models (several
    seconds), so its real-time factor understates the repo's realtime_inference path."""
    work = pathlib.Path("/tmp/work")
    source_paths = unpack(sources, work / "sources")
    for source in source_paths:
        if source.suffix == ".png":  # libx264 needs even sides; our portraits are 1312x1199
            even = source.with_suffix(".even.png")
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(source), "-vf", "crop=trunc(iw/2)*2:trunc(ih/2)*2", str(even)],
                check=True,
            )
            even.replace(source)
    clip_paths = unpack(clips, work / "audio")
    results = []
    for source in source_paths:
        for clip in clip_paths:
            name = f"{source.stem}__{clip.stem}"
            config = work / f"{name}.yaml"
            config.write_text(f'task_0:\n  video_path: "{source}"\n  audio_path: "{clip}"\n  result_name: "{name}.mp4"\n')
            with GpuMemory() as mem:
                t0 = time.perf_counter()
                run = subprocess.run(
                    [
                        "python", "-m", "scripts.inference",
                        "--inference_config", str(config),
                        "--result_dir", str(work / "results"),
                        "--unet_model_path", "./models/musetalkV15/unet.pth",
                        "--unet_config", "./models/musetalkV15/musetalk.json",
                        "--version", "v15",
                        "--use_float16",
                    ],
                    cwd="/opt/musetalk",
                    capture_output=True,
                    text=True,
                )
                render_s = time.perf_counter() - t0
            out = work / "results" / "v15" / f"{name}.mp4"
            if not out.exists():
                raise RuntimeError(f"MuseTalk made no video for {name}:\n{run.stdout[-3000:]}\n{run.stderr[-3000:]}")
            results.append(
                metrics(
                    source.stem,
                    clip.stem,
                    wav_seconds(clip),
                    render_s,
                    includes_model_load=True,
                    peak_mib=mem.peak_mib,
                    video=out.read_bytes(),
                    resolution="as input (mouth region 256x256)",
                )
            )
    return results


@app.local_entrypoint()
def main(base: str = "") -> None:
    portraits, clips = load_inputs()
    sources = portraits
    if base:
        sources = {}
        for name in portraits:
            stem = pathlib.Path(name).stem
            idle = HERE / "outputs" / base / f"{stem}__silence.mp4"
            if not idle.exists():
                raise SystemExit(f"No {idle}: render {base} first")
            sources[f"{stem}.mp4"] = idle.read_bytes()
    save_results(f"musetalk-over-{base}" if base else "musetalk", render.remote(sources, clips))
