"""Talking faces for AI players: SoulX-FlashHead Lite (Apache-2.0) as a Modal web service.

    POST /render?persona=<id>   body: the speech audio (wav or mp3)  ->  mp4 (H.264 + AAC), lips in sync
    GET  /idle?persona=<id>     ->  a silent, seamless idle loop (blinks, small head moves), mp4
    GET  /warm                  ->  200 once a container is up (starts one if none is)

Every request needs `Authorization: Bearer <MEDIA_TOKEN>` (Modal secret `mafia-media`).

Portraits: avatars/portraits/<persona id>.png (git-ignored), baked into the image and prepared before
the GPU memory snapshot, so a new portrait needs a redeploy:

    uvx modal deploy services/media/avatar.py
    npm run avatars:warm      # builds the snapshot now rather than on the first game (~2-4 min)

Nothing runs between games: containers start on the first request (~5 s from the snapshot) and stop
after SCALEDOWN_S without requests, so several games at once simply share containers.
"""

import os
import pathlib
import subprocess
import tempfile
import threading
import time

import modal

GPU = os.environ.get("AVATAR_GPU", "L40S")
CACHE = "/cache"
SCALEDOWN_S = 300
MAX_CONTAINERS = 3
# The repo's avatars/portraits on the deploying machine. Inside the container this file is
# /root/avatar.py and the image definition is re-evaluated without uploading anything, so any path does.
HERE = pathlib.Path(__file__).resolve()
PORTRAITS = HERE.parents[2] / "avatars" / "portraits" if modal.is_local() else HERE.parent / "portraits"
FLASH_ATTN_WHEEL = (
    "https://github.com/Dao-AILab/flash-attention/releases/download/v2.8.0.post2/"
    "flash_attn-2.8.0.post2+cu12torch2.7cxx11abiTRUE-cp311-cp311-linux_x86_64.whl"
)

image = (
    modal.Image.from_registry("nvidia/cuda:12.8.1-cudnn-devel-ubuntu22.04", add_python="3.11")
    .apt_install("git", "ffmpeg", "libgl1", "libglib2.0-0")
    .pip_install("torch==2.7.1", "torchvision==0.22.1", index_url="https://download.pytorch.org/whl/cu128")
    .run_commands(
        "git clone https://github.com/Soul-AILab/SoulX-FlashHead /opt/flashhead",
        "git -C /opt/flashhead checkout 8ca0f753181ec972eb6eff8455638f0878a74317",
        # mediapipe 0.10.9 has no Python 3.11 wheel; 0.10.21 needs numpy<2, hence opencv 4.11. The
        # nccl pin (multi-GPU only) conflicts with torch 2.7.1; gradio and flask are for the demos.
        "sed -i -e 's/^mediapipe==0.10.9/mediapipe==0.10.21/' -e 's/^opencv-python\\(-headless\\)*>=.*/opencv-python\\1==4.11.0.86/' "
        "-e '/^nvidia-nccl/d' -e '/^gradio/d' -e '/^flask/d' /opt/flashhead/requirements.txt",
        # Newer xfuser needs a newer torch: keep the repo's lower bounds.
        "sed -i -e 's/^xfuser>=/xfuser==/' -e 's/^diffusers>=/diffusers==/' -e 's/^accelerate>=/accelerate==/' "
        "/opt/flashhead/requirements.txt",
        "printf 'torch==2.7.1\\ntorchvision==0.22.1\\nnumpy<2\\n' > /tmp/torch.txt",
        "pip install -r /opt/flashhead/requirements.txt -c /tmp/torch.txt",
        # Separately: resolved together with the repo's requirements, pip backtracks to an old numba.
        "pip install fastapi==0.124.4 -c /tmp/torch.txt",
    )
    .pip_install(FLASH_ATTN_WHEEL)
    .run_commands(
        "python -c \"from huggingface_hub import snapshot_download as d; "
        "d('Soul-AILab/SoulX-FlashHead-1_3B', local_dir='/opt/flashhead/models/SoulX-FlashHead-1_3B'); "
        "d('facebook/wav2vec2-base-960h', local_dir='/opt/flashhead/models/wav2vec2-base-960h')\""
    )
    .env(
        {
            # torch.compile output survives between deploys; the snapshot makes it matter only once.
            "TORCHINDUCTOR_CACHE_DIR": f"{CACHE}/inductor",
            "TRITON_CACHE_DIR": f"{CACHE}/triton",
            # GPU snapshots: xformers would initialise CUDA on import; parallel compile workers can
            # break snapshot creation.
            "XFORMERS_ENABLE_TRITON": "1",
            "TORCHINDUCTOR_COMPILE_THREADS": "1",
        }
    )
    .add_local_dir(PORTRAITS, "/portraits")
)

app = modal.App("mafia-media")
cache = modal.Volume.from_name("mafia-media-cache", create_if_missing=True)


@app.cls(
    image=image,
    gpu=GPU,
    volumes={CACHE: cache},
    secrets=[modal.Secret.from_name("mafia-media")],
    scaledown_window=SCALEDOWN_S,
    max_containers=MAX_CONTAINERS,
    timeout=600,
    enable_memory_snapshot=True,
    experimental_options={"enable_gpu_snapshot": True},
)
# Requests overlap (a warm-up while a clip renders); the GPU work itself runs one at a time. Beyond
# two waiting requests Modal starts another container.
@modal.concurrent(max_inputs=4, target_inputs=2)
class Avatar:
    @modal.enter(snap=True)
    def load(self) -> None:
        import sys

        import numpy as np

        os.chdir("/opt/flashhead")  # the repo reads its yaml config by relative path
        sys.path.insert(0, "/opt/flashhead")
        from flash_head.inference import get_base_data, get_infer_params, get_pipeline

        self.pipeline = get_pipeline(
            world_size=1,
            ckpt_dir="models/SoulX-FlashHead-1_3B",
            wav2vec_dir="models/wav2vec2-base-960h",
            model_type="lite",
        )
        get_base_data(self.pipeline, cond_image_path_or_dir="/portraits", base_seed=42, use_face_crop=False)
        self.personas = {p.stem for p in pathlib.Path("/portraits").glob("*.png")}
        p = get_infer_params()
        self.sr, self.fps, frame_num, self.motion = p["sample_rate"], p["tgt_fps"], p["frame_num"], p["motion_frames_num"]
        self.slice_len = (frame_num - self.motion) * self.sr // self.fps
        self.cached = self.sr * p["cached_audio_duration"]
        self.end_idx = p["cached_audio_duration"] * self.fps
        self.start_idx = self.end_idx - frame_num
        self.gpu = threading.Lock()
        # Compiles the model (minutes on a cold cache) so the snapshot holds the compiled kernels.
        self.frames(sorted(self.personas)[0], np.zeros(self.sr * 2, np.float32))
        cache.commit()

    def frames(self, persona: str, speech):
        """The repo's streaming loop (generate_video.py, audio_encode_mode=stream) -> uint8 frames."""
        from collections import deque

        import numpy as np
        from flash_head.inference import get_audio_embedding, run_pipeline

        if len(speech) % self.slice_len:
            speech = np.concatenate([speech, np.zeros(self.slice_len - len(speech) % self.slice_len, np.float32)])
        window = deque([0.0] * self.cached, maxlen=self.cached)
        out = []
        with self.gpu:
            self.pipeline.reset_person_name(persona)
            for piece in speech.reshape(-1, self.slice_len):
                window.extend(piece.tolist())
                emb = get_audio_embedding(self.pipeline, np.array(window), self.start_idx, self.end_idx)
                out.append(run_pipeline(self.pipeline, emb)[self.motion :].cpu().numpy().astype(np.uint8))
        return np.concatenate(out)

    def encode(self, frames, work: pathlib.Path, audio: pathlib.Path | None, seconds: float) -> bytes:
        """H.264 (+ AAC from the original audio, at its own quality), cut to the audio's length."""
        h, w = frames.shape[1:3]
        out = work / "out.mp4"
        cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
               "-r", str(self.fps), "-i", "-"]  # fmt: skip
        if audio:
            cmd += ["-i", str(audio), "-map", "0:v", "-map", "1:a", "-c:a", "aac", "-b:a", "128k"]
        cmd += ["-t", f"{seconds:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)]  # fmt: skip
        subprocess.run(cmd, input=frames.tobytes(), check=True)
        return out.read_bytes()

    def speech_video(self, persona: str, audio: bytes) -> bytes:
        import numpy as np

        with tempfile.TemporaryDirectory() as tmp:
            work = pathlib.Path(tmp)
            source = work / "speech"
            source.write_bytes(audio)
            pcm = subprocess.run(
                ["ffmpeg", "-v", "error", "-i", str(source), "-f", "f32le", "-ac", "1", "-ar", str(self.sr), "-"],
                capture_output=True,
                check=True,
            ).stdout
            speech = np.frombuffer(pcm, np.float32)
            return self.encode(self.frames(persona, speech), work, source, len(speech) / self.sr)

    def idle_video(self, persona: str, seconds: float = 4.0) -> bytes:
        """Silence gives blinks and small head moves; played forwards then backwards it loops seamlessly."""
        import numpy as np

        frames = self.frames(persona, np.zeros(int(self.sr * seconds), np.float32))[: int(self.fps * seconds)]
        frames = np.concatenate([frames, frames[-2:0:-1]])
        with tempfile.TemporaryDirectory() as tmp:
            return self.encode(frames, pathlib.Path(tmp), None, len(frames) / self.fps)

    @modal.asgi_app()
    def web(self):
        import hmac

        from fastapi import FastAPI, HTTPException, Request, Response

        api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        token = os.environ["MEDIA_TOKEN"]

        def check(request: Request, persona: str | None = None) -> None:
            given = request.headers.get("authorization", "").removeprefix("Bearer ")
            if not hmac.compare_digest(given.encode(), token.encode()):
                raise HTTPException(401)
            if persona is not None and persona not in self.personas:
                raise HTTPException(404, f"no portrait for {persona}")

        @api.get("/warm")
        def warm(request: Request) -> dict:
            check(request)
            return {"personas": sorted(self.personas), "gpu": GPU}

        @api.post("/render")
        async def render(request: Request, persona: str) -> Response:
            check(request, persona)
            audio = await request.body()
            if not audio:
                raise HTTPException(400, "empty audio")
            t0 = time.perf_counter()
            video = await run_in_thread(self.speech_video, persona, audio)
            headers = {"X-Render-Seconds": f"{time.perf_counter() - t0:.2f}"}
            return Response(video, media_type="video/mp4", headers=headers)

        @api.get("/idle")
        async def idle(request: Request, persona: str) -> Response:
            check(request, persona)
            return Response(await run_in_thread(self.idle_video, persona), media_type="video/mp4")

        return api


async def run_in_thread(fn, *args):
    import asyncio

    return await asyncio.to_thread(fn, *args)
