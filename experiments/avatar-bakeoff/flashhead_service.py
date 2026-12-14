"""FlashHead Lite as a deployed Modal service, in four start-up variants, to measure cold start:

    LiteCompiled      torch.compile (the repo's default), compile cache on the volume
    LiteEager         no torch.compile
    LiteCompiledSnap  torch.compile, then a GPU memory snapshot of the warmed-up container
    LiteEagerSnap     no torch.compile, GPU memory snapshot

Snapshots exist only for deployed apps, and Modal takes them on the first cold starts:
    uvx modal deploy experiments/avatar-bakeoff/flashhead_service.py
    uv run --with modal python experiments/avatar-bakeoff/bench_coldstart.py
"""

from __future__ import annotations

import pathlib
import time

import modal
from common import CACHE, GPU, mux
from flashhead import base_image

image = (
    base_image.env(
        {
            # GPU snapshots: xformers otherwise initialises CUDA while importing, and parallel
            # inductor compile workers can break snapshot creation.
            "XFORMERS_ENABLE_TRITON": "1",
            "TORCHINDUCTOR_COMPILE_THREADS": "1",
        }
    )
    .add_local_dir(pathlib.Path(__file__).parent / "inputs" / "portraits", "/portraits")
    .add_local_python_source("common", "flashhead")
)

app = modal.App("avatar-flashhead-lite")
cache = modal.Volume.from_name("avatar-bakeoff-cache", create_if_missing=True)
# scaledown_window=2: containers stop right after a call, so every benchmark call is a cold start.
OPTIONS = dict(image=image, gpu=GPU, volumes={CACHE: cache}, timeout=1800, scaledown_window=2)
SNAPSHOT = dict(enable_memory_snapshot=True, experimental_options={"enable_gpu_snapshot": True})


class Lite:
    compile_model = True

    def setup(self) -> None:
        import os
        import sys

        t0 = time.perf_counter()
        os.chdir("/opt/flashhead")  # the repo reads its yaml config by relative path
        sys.path.insert(0, "/opt/flashhead")
        import numpy as np

        import flash_head.src.pipeline.flash_head_pipeline as fhp

        fhp.COMPILE_MODEL = fhp.COMPILE_VAE = self.compile_model
        from flash_head.inference import get_base_data, get_infer_params, get_pipeline

        self.pipeline = get_pipeline(
            world_size=1,
            ckpt_dir="models/SoulX-FlashHead-1_3B",
            wav2vec_dir="models/wav2vec2-base-960h",
            model_type="lite",
        )
        get_base_data(self.pipeline, cond_image_path_or_dir="/portraits", base_seed=42, use_face_crop=False)
        self.people = sorted(p.stem for p in pathlib.Path("/portraits").glob("*.png"))
        p = get_infer_params()
        self.sr, self.fps, frame_num, self.motion = p["sample_rate"], p["tgt_fps"], p["frame_num"], p["motion_frames_num"]
        self.slice_len = (frame_num - self.motion) * self.sr // self.fps
        self.cached = self.sr * p["cached_audio_duration"]
        self.end_idx = p["cached_audio_duration"] * self.fps
        self.start_idx = self.end_idx - frame_num
        self.load_s = time.perf_counter() - t0

        t0 = time.perf_counter()
        self.run(self.people[0], np.zeros(self.sr * 2, np.float32))  # compiles, if compiling
        self.warmup_s = time.perf_counter() - t0
        self.ready_at = time.time()

    def run(self, person: str, speech):
        """The repo's streaming loop (generate_video.py, audio_encode_mode=stream), timed per chunk."""
        from collections import deque

        import numpy as np
        import torch
        from flash_head.inference import get_audio_embedding, run_pipeline

        self.pipeline.reset_person_name(person)
        if len(speech) % self.slice_len:
            speech = np.concatenate([speech, np.zeros(self.slice_len - len(speech) % self.slice_len, np.float32)])
        window = deque([0.0] * self.cached, maxlen=self.cached)
        frames, times = [], []
        for piece in speech.reshape(-1, self.slice_len):
            torch.cuda.synchronize()
            t0 = time.perf_counter()
            window.extend(piece.tolist())
            emb = get_audio_embedding(self.pipeline, np.array(window), self.start_idx, self.end_idx)
            frames.append(run_pipeline(self.pipeline, emb)[self.motion :].cpu())
            torch.cuda.synchronize()
            times.append(time.perf_counter() - t0)
        return frames, times

    def report(self) -> dict:
        return {
            "load_s": round(self.load_s, 2),
            "warmup_s": round(self.warmup_s, 2),
            # How long ago the model became ready: large when restored from an older snapshot.
            "ready_age_s": round(time.time() - self.ready_at, 1),
        }

    @modal.method()
    def first_chunk(self) -> dict:
        """One chunk (~1 s of video): what a game waits for before the first frame."""
        import numpy as np

        _, times = self.run(self.people[0], np.zeros(self.slice_len, np.float32))
        return {**self.report(), "chunk_s": round(times[0], 3)}

    @modal.method()
    def render(self, person: str, wav: bytes) -> dict:
        import imageio
        import librosa
        import numpy as np

        work = pathlib.Path("/tmp/work")
        work.mkdir(exist_ok=True)
        clip = work / "clip.wav"
        clip.write_bytes(wav)
        speech, _ = librosa.load(str(clip), sr=self.sr, mono=True)
        frames, times = self.run(person, speech)
        silent, out = work / "silent.mp4", work / "out.mp4"
        with imageio.get_writer(str(silent), fps=self.fps, codec="h264", ffmpeg_params=["-bf", "0"]) as w:
            for chunk in frames:
                for frame in chunk.numpy().astype(np.uint8):
                    w.append_data(frame)
        mux(silent, clip, out)
        audio_s = len(speech) / self.sr
        return {
            **self.report(),
            "audio_s": round(audio_s, 2),
            "render_s": round(sum(times), 2),
            "realtime_factor": round(audio_s / sum(times), 2),
            "video": out.read_bytes(),
        }


@app.cls(**OPTIONS)
class LiteCompiled(Lite):
    @modal.enter()
    def start(self) -> None:
        self.setup()
        cache.commit()  # keep the compile cache for the next cold start


@app.cls(**OPTIONS)
class LiteEager(Lite):
    compile_model = False

    @modal.enter()
    def start(self) -> None:
        self.setup()


@app.cls(**OPTIONS, **SNAPSHOT)
class LiteCompiledSnap(Lite):
    @modal.enter(snap=True)
    def start(self) -> None:
        self.setup()


@app.cls(**OPTIONS, **SNAPSHOT)
class LiteEagerSnap(Lite):
    compile_model = False

    @modal.enter(snap=True)
    def start(self) -> None:
        self.setup()
