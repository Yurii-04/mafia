"""The game's GPU work on Modal: talking faces and speech-to-text (Media), voices (Voice).

Two classes, each on its own GPU, so a long speech being synthesized never slows a face render and
the other way round (on one GPU the two together barely kept up with a table).

Media (AVATAR_URL, WHISPER_URL):
    POST /live?persona=<id>     a Voice /tts request (stream=true, pcm16) -> the speech as a talking
                                video, fragmented MP4 streamed while the voice is synthesized: the
                                first second arrives ~3 s after the request (SoulX-FlashHead Lite,
                                Apache-2.0, in this process; the voice comes from Voice.synth)
    POST /render?persona=<id>   speech audio (wav or mp3) -> mp4 (H.264 + AAC), lips in sync, for
                                voices from elsewhere
    GET  /idle?persona=<id>     -> a silent, seamless idle loop (blinks, small head moves), mp4
    POST /inference             -> whisper.cpp's whisper-server /inference: large-v3-turbo (q8_0)
    GET  /warm                  -> 200 once a container is up (starts one if none is); also starts
                                a Voice container in the background

Voice (LLAMA_TTS_URL):
    POST /tts                   -> llama.cpp's llama-server /tts: Fish Audio S2-Pro (Q8_0 GGUF), the same
                                multipart request and (streamed) response as a local llama-server
    GET  /warm                  -> 200 once a container is up

Every request needs `Authorization: Bearer <MEDIA_TOKEN>` (Modal secret `mafia-media`); the game
keeps that token in AVATAR_TOKEN, LLAMA_TTS_API_KEY and WHISPER_API_KEY.

Licenses: S2-Pro weights are under the Fish Audio Research License (non-commercial use only without
a separate agreement with Fish Audio); FlashHead Apache-2.0; Whisper MIT.

Portraits: avatars/portraits/<persona id>.png (git-ignored), baked into the image and prepared before
the GPU memory snapshot, so a new portrait needs a redeploy:

    uvx modal deploy services/media/app.py
    npm run avatars:warm      # builds both snapshots now rather than on the first game (~2-3 min)

A deploy that changes the native build recompiles llama.cpp and whisper.cpp with CUDA: ~2 hours.

Nothing runs between games: containers start on the first request (from the GPU snapshot) and stop
after SCALEDOWN_S without requests, so several games at once simply share containers.
CUDA_ARCH builds llama.cpp and whisper.cpp for Ada GPUs (L40S, L4); another GPU type needs its own.
"""

import os
import pathlib
import queue
import re
import subprocess
import tempfile
import threading
import time

import modal

GPU = os.environ.get("MEDIA_GPU", "L40S")
CUDA_ARCH = "89"
LLAMA_CPP_TAG = "b13298"
WHISPER_CPP_TAG = "v1.9.6"
LLAMA_PORT, WHISPER_PORT = 3040, 3041
# The image builder has no GPU driver, so libcuda.so is missing at link time; it
# is there at run time. Same flags as llama.cpp's own CUDA Dockerfile. NATIVE=OFF
# because the builder's CPU is not the one the container runs on.
NATIVE_FLAGS = "-DGGML_NATIVE=OFF -DCMAKE_EXE_LINKER_FLAGS=-Wl,--allow-shlib-undefined"
CACHE = "/cache"
SCALEDOWN_S = 300
MAX_CONTAINERS = 3
# The repo's avatars/portraits on the deploying machine. Inside the container this file is
# /root/app.py and the image definition is re-evaluated without uploading anything, so any path does.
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
    .apt_install("cmake", "build-essential")
    .run_commands(
        f"git clone --depth 1 --branch {LLAMA_CPP_TAG} https://github.com/ggml-org/llama.cpp /opt/llama.cpp",
        f"cmake -S /opt/llama.cpp -B /opt/llama.cpp/build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON "
        f"-DCMAKE_CUDA_ARCHITECTURES={CUDA_ARCH} -DLLAMA_CURL=OFF -DLLAMA_BUILD_TESTS=OFF {NATIVE_FLAGS}",
        "cmake --build /opt/llama.cpp/build -j$(nproc) --target llama-server",
        f"git clone --depth 1 --branch {WHISPER_CPP_TAG} https://github.com/ggml-org/whisper.cpp /opt/whisper.cpp",
        f"cmake -S /opt/whisper.cpp -B /opt/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON "
        f"-DCMAKE_CUDA_ARCHITECTURES={CUDA_ARCH} -DWHISPER_BUILD_TESTS=OFF {NATIVE_FLAGS}",
        "cmake --build /opt/whisper.cpp/build -j$(nproc) --target whisper-server",
    )
    .run_commands(
        "python -c \"from huggingface_hub import hf_hub_download as d; "
        "[d('moonbox-dev/s2-pro-GGUF', f, local_dir='/models/s2-pro') for f in "
        "('fish-audio-s2-pro-Q8_0.gguf', 'mmproj-fish-audio-s2-pro-BF16.gguf')]; "
        "d('ggerganov/whisper.cpp', 'ggml-large-v3-turbo-q8_0.bin', local_dir='/models/whisper')\"",
        secrets=[modal.Secret.from_name("huggingface")],
    )
    .pip_install("httpx==0.28.1")
    .add_local_dir(PORTRAITS, "/portraits")
)

LLAMA_SERVER = [
    "/opt/llama.cpp/build/bin/llama-server",
    "-m", "/models/s2-pro/fish-audio-s2-pro-Q8_0.gguf",
    "-mm", "/models/s2-pro/mmproj-fish-audio-s2-pro-BF16.gguf",
    "-ngl", "99", "-np", "4", "-c", "16384",  # 4 slots of 4096
    "--host", "127.0.0.1", "--port", str(LLAMA_PORT),
]  # fmt: skip
WHISPER_SERVER = [
    "/opt/whisper.cpp/build/bin/whisper-server",
    "-m", "/models/whisper/ggml-large-v3-turbo-q8_0.bin",
    "--host", "127.0.0.1", "--port", str(WHISPER_PORT),
]  # fmt: skip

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
# A game keeps a few requests open at once (speech videos rendering ahead, a warm-up, dictation);
# FlashHead renders one at a time. Past 8 open requests Modal starts another container.
@modal.concurrent(max_inputs=16, target_inputs=8)
class Media:
    @modal.enter(snap=True)
    def load(self) -> None:
        import sys

        import numpy as np

        # The speech-to-text server loads its model while FlashHead loads; the GPU snapshot then
        # holds both, so a restored container needs no loading at all.
        self.whisper = subprocess.Popen(WHISPER_SERVER)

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
        wait_until_up(f"http://127.0.0.1:{WHISPER_PORT}/", self.whisper)
        self.warm_whisper()

    def warm_whisper(self) -> None:
        """One transcription before the snapshot, so its CUDA kernels are loaded in it."""
        import httpx

        tone = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=2",
             "-ar", "16000", "-ac", "1", "-f", "wav", "-"],
            capture_output=True, check=True,
        ).stdout  # fmt: skip
        httpx.post(
            f"http://127.0.0.1:{WHISPER_PORT}/inference",
            files={"file": ("tone.wav", tone, "audio/wav"), "response_format": (None, "json")},
            timeout=600,
        ).raise_for_status()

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

    def live_video(self, persona: str, rate: int, chunks: "queue.Queue", emit, cancelled: threading.Event) -> None:
        """A speech video made while the speech is still being synthesized: each ~1.1 s of audio
        (one FlashHead step) becomes frames at once, and fragmented MP4 goes to `emit` as it is
        encoded, then None. `chunks` brings the voice as s16le at `rate`, then None (or an error)."""
        from collections import deque

        import numpy as np
        import soxr
        from flash_head.inference import get_audio_embedding, run_pipeline

        resampler = soxr.ResampleStream(rate, self.sr, 1, dtype="float32")
        window = deque([0.0] * self.cached, maxlen=self.cached)
        raw = bytearray()  # the voice as synthesized, for the encoder
        pending = np.zeros(0, np.float32)  # the voice at 16 kHz, not rendered yet
        heard = rendered = 0  # 16 kHz samples received / rendered
        motion = None  # this speech's motion latents, so speeches can take turns on the GPU
        encoder: LiveEncoder | None = None
        raw_sent = frames_sent = 0

        def step(piece, last: bool) -> None:
            nonlocal motion, encoder, raw_sent, frames_sent, rendered
            window.extend(piece.tolist())
            with self.gpu:
                self.pipeline.reset_person_name(persona)
                if motion is not None:
                    self.pipeline.latent_motion_frames = motion
                emb = get_audio_embedding(self.pipeline, np.array(window), self.start_idx, self.end_idx)
                frames = run_pipeline(self.pipeline, emb)[self.motion :].cpu().numpy().astype(np.uint8)
                motion = self.pipeline.latent_motion_frames
            rendered += len(piece)
            if encoder is None:
                encoder = LiveEncoder(frames.shape[2], frames.shape[1], self.fps, rate, emit)
            # Audio first, up to the end of these frames: the muxer then always has both streams.
            upto = len(raw) // 2 if last else min(len(raw) // 2, round(rendered * rate / self.sr))
            encoder.audio(bytes(raw[raw_sent * 2 : upto * 2]))
            raw_sent = upto
            total = -(-heard * self.fps // self.sr) if last else frames_sent + len(frames)
            encoder.video(frames[: total - frames_sent])
            frames_sent = total

        carry = b""  # half a sample: chunks split the stream anywhere
        try:
            while not cancelled.is_set():
                chunk = chunks.get()
                if isinstance(chunk, Exception):
                    raise chunk
                last = chunk is None
                data = carry + (chunk or b"")
                whole = len(data) - len(data) % 2
                carry = data[whole:]
                raw += data[:whole]
                samples = np.frombuffer(data, np.int16, whole // 2).astype(np.float32) / 32768
                resampled = resampler.resample_chunk(samples, last=last)
                heard += len(resampled)
                pending = np.concatenate([pending, resampled])
                if last and len(pending) % self.slice_len:
                    pending = np.concatenate([pending, np.zeros(self.slice_len - len(pending) % self.slice_len, np.float32)])
                while len(pending) >= self.slice_len and not cancelled.is_set():
                    piece, pending = pending[: self.slice_len], pending[self.slice_len :]
                    step(piece, last and len(pending) == 0)
                if last:
                    break
        except Exception as error:  # noqa: BLE001 - reported to the caller, which ends the response
            print(f"[live] {persona}: {error!r}")
            if encoder:
                encoder.kill()
            emit(error)
            return
        if encoder is None or cancelled.is_set():
            if encoder:
                encoder.kill()
            emit(None)
            return
        encoder.audio(bytes(raw[raw_sent * 2 :]))  # whatever the last step did not cover
        encoder.close()

    def idle_video(self, persona: str, seconds: float = 4.0) -> bytes:
        """Silence gives blinks and small head moves; played forwards then backwards it loops seamlessly."""
        import numpy as np

        frames = self.frames(persona, np.zeros(int(self.sr * seconds), np.float32))[: int(self.fps * seconds)]
        frames = np.concatenate([frames, frames[-2:0:-1]])
        with tempfile.TemporaryDirectory() as tmp:
            return self.encode(frames, pathlib.Path(tmp), None, len(frames) / self.fps)

    @modal.asgi_app()
    def web(self):
        from fastapi import HTTPException, Request, Response
        from fastapi.responses import StreamingResponse

        api, check = secured_api()

        def known(persona: str) -> None:
            if persona not in self.personas:
                raise HTTPException(404, f"no portrait for {persona}")

        @api.get("/warm")
        def warm(request: Request) -> dict:
            check(request)
            Voice().ping.spawn()  # the game's first lines need a voice as soon as a face
            return {"personas": sorted(self.personas), "gpu": GPU}

        @api.post("/render")
        async def render(request: Request, persona: str) -> Response:
            check(request)
            known(persona)
            audio = await request.body()
            if not audio:
                raise HTTPException(400, "empty audio")
            t0 = time.perf_counter()
            video = await run_in_thread(self.speech_video, persona, audio)
            headers = {"X-Render-Seconds": f"{time.perf_counter() - t0:.2f}"}
            return Response(video, media_type="video/mp4", headers=headers)

        @api.post("/live")
        async def live(request: Request, persona: str) -> StreamingResponse:
            """A /tts request (stream=true, pcm16) for a speech -> the speech as a talking video,
            fragmented MP4 (LIVE_CODECS) streamed while the voice is still being synthesized."""
            import asyncio
            import queue

            check(request)
            known(persona)
            voice = Voice().synth.remote_gen.aio(await request.body(), request.headers.get("content-type", ""))
            kind = await anext(voice)
            rate = re.search(r"rate=(\d+)", kind)
            if not kind.startswith("audio/pcm") or not rate:
                raise HTTPException(502, f"the voice sent {kind!r}, not pcm16")
            loop = asyncio.get_running_loop()
            chunks: queue.Queue = queue.Queue()
            out: asyncio.Queue = asyncio.Queue()
            cancelled = threading.Event()

            async def feed() -> None:
                try:
                    async for chunk in voice:
                        chunks.put(chunk)
                    chunks.put(None)
                except Exception as error:  # noqa: BLE001 - live_video reports it
                    chunks.put(error)

            feeding = asyncio.create_task(feed())
            threading.Thread(
                target=self.live_video,
                args=(persona, int(rate[1]), chunks, lambda item: loop.call_soon_threadsafe(out.put_nowait, item), cancelled),
                daemon=True,
            ).start()

            async def body():
                try:
                    while (item := await out.get()) is not None:
                        if isinstance(item, Exception):
                            raise item  # breaks the connection: a cut video must not pass for a whole one
                        yield item
                finally:
                    cancelled.set()
                    feeding.cancel()

            return StreamingResponse(body(), media_type="video/mp4", headers={"X-Video-Codecs": LIVE_CODECS})

        @api.get("/idle")
        async def idle(request: Request, persona: str) -> Response:
            check(request)
            known(persona)
            return Response(await run_in_thread(self.idle_video, persona), media_type="video/mp4")

        forward_post(api, check, "/inference", f"http://127.0.0.1:{WHISPER_PORT}/inference")
        return api


@app.cls(
    image=image,
    gpu=GPU,
    secrets=[modal.Secret.from_name("mafia-media")],
    scaledown_window=SCALEDOWN_S,
    max_containers=MAX_CONTAINERS,
    timeout=600,
    enable_memory_snapshot=True,
    experimental_options={"enable_gpu_snapshot": True},
)
# One container voices about one table (~1.5x real time in all): a game keeps up to 2 syntheses
# open (src/server/voice/queue.ts), so past 3 open requests, i.e. a second game, Modal starts
# another container. llama-server runs 4 at once (its slots) and queues the rest.
@modal.concurrent(max_inputs=8, target_inputs=3)
class Voice:
    @modal.enter(snap=True)
    def load(self) -> None:
        import httpx

        self.llama = subprocess.Popen(LLAMA_SERVER)
        wait_until_up(f"http://127.0.0.1:{LLAMA_PORT}/health", self.llama)
        # The first requests load CUDA kernels lazily (a cold first speech took 18-110 s). Run both
        # paths a game uses, plain and with a reference clip, so the snapshot holds them loaded.
        def tts(text: str, **extra) -> bytes:
            fields = {"input": (None, text), "response_format": (None, "wav"), "n_predict": (None, "400")}
            answer = httpx.post(f"http://127.0.0.1:{LLAMA_PORT}/tts", files={**fields, **extra}, timeout=600)
            answer.raise_for_status()
            return answer.content

        ref = tts("Доброе утро, город.")
        tts("Город засыпает.", speaker_ref=("ref.wav", ref, "audio/wav"), speaker_ref_text=(None, "Доброе утро, город."))

    @modal.method()
    def ping(self) -> bool:
        """Media's /warm calls this so a Voice container starts alongside it."""
        return True

    @modal.method()
    def synth(self, body: bytes, content_type: str):
        """A /tts request for Media's live videos: yields the answer's content type, then its audio
        as it is synthesized."""
        import httpx

        with httpx.stream(
            "POST",
            f"http://127.0.0.1:{LLAMA_PORT}/tts",
            content=body,
            headers={"content-type": content_type},
            timeout=httpx.Timeout(None, connect=5),
        ) as answer:
            if answer.status_code != 200:
                raise RuntimeError(f"/tts {answer.status_code}: {answer.read()[:200]!r}")
            yield answer.headers.get("content-type", "")
            yield from answer.iter_raw()

    @modal.asgi_app()
    def web(self):
        from fastapi import Request

        api, check = secured_api()

        @api.get("/warm")
        def warm(request: Request) -> dict:
            check(request)
            return {"gpu": GPU}

        forward_post(api, check, "/tts", f"http://127.0.0.1:{LLAMA_PORT}/tts")
        return api


def secured_api():
    """A FastAPI app without docs pages, and a check that a request carries the shared token."""
    import hmac

    from fastapi import FastAPI, HTTPException, Request

    token = os.environ["MEDIA_TOKEN"]

    def check(request: Request) -> None:
        given = request.headers.get("authorization", "").removeprefix("Bearer ")
        if not hmac.compare_digest(given.encode(), token.encode()):
            raise HTTPException(401)

    return FastAPI(docs_url=None, redoc_url=None, openapi_url=None), check


def forward_post(api, check, path: str, upstream: str) -> None:
    """POST `path` -> `upstream` (a local server): body and content type pass through, the answer
    streams back as it comes."""
    import httpx
    from fastapi import Request
    from fastapi.responses import StreamingResponse
    from starlette.background import BackgroundTask

    client = httpx.AsyncClient(timeout=httpx.Timeout(None, connect=5))

    @api.post(path)
    async def forward(request: Request) -> StreamingResponse:
        check(request)
        sent = await client.send(
            client.build_request(
                "POST",
                upstream,
                content=await request.body(),
                headers={"content-type": request.headers.get("content-type", "")},
            ),
            stream=True,
        )
        return StreamingResponse(
            sent.aiter_raw(),
            status_code=sent.status_code,
            media_type=sent.headers.get("content-type"),
            background=BackgroundTask(sent.aclose),
        )


LIVE_CODECS = "avc1.4D401F, mp4a.40.2"  # what LiveEncoder writes: H.264 Main 3.1, AAC-LC


class LiveEncoder:
    """ffmpeg muxing rgb24 frames and s16le audio, as they come, into fragmented MP4 with a
    keyframe (and so a fragment) every second: what browsers play while it is still arriving.
    Each input has its own writer thread, so a full pipe never stalls the renderer."""

    def __init__(self, width: int, height: int, fps: int, rate: int, emit) -> None:
        import queue

        audio_read, audio_write = os.pipe()
        self.process = subprocess.Popen(
            ["ffmpeg", "-v", "error",
             "-thread_queue_size", "512", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}",
             "-r", str(fps), "-i", "pipe:0",
             "-thread_queue_size", "512", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", f"pipe:{audio_read}",
             "-map", "0:v", "-map", "1:a",
             "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-profile:v", "main", "-level", "3.1",
             "-crf", "20", "-pix_fmt", "yuv420p", "-g", str(fps), "-keyint_min", str(fps), "-sc_threshold", "0",
             "-c:a", "aac", "-b:a", "128k",
             "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-flush_packets", "1", "pipe:1"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            pass_fds=(audio_read,),
        )  # fmt: skip
        os.close(audio_read)
        self.inputs = {"video": queue.Queue(), "audio": queue.Queue()}
        sinks = {"video": self.process.stdin, "audio": os.fdopen(audio_write, "wb")}
        for name, sink in sinks.items():
            threading.Thread(target=self.write, args=(self.inputs[name], sink), daemon=True).start()
        threading.Thread(target=self.read, args=(emit,), daemon=True).start()

    @staticmethod
    def write(items, sink) -> None:
        try:
            while (item := items.get()) is not None:
                sink.write(item)
            sink.close()
        except OSError:
            pass  # ffmpeg is gone (killed, or failed: read() reports it)

    def read(self, emit) -> None:
        while chunk := self.process.stdout.read1(1 << 16):
            emit(chunk)
        code = self.process.wait()
        emit(None if code == 0 else RuntimeError(f"ffmpeg exited with {code}"))

    def video(self, frames) -> None:
        if len(frames):
            self.inputs["video"].put(frames.tobytes())

    def audio(self, pcm: bytes) -> None:
        if pcm:
            self.inputs["audio"].put(pcm)

    def close(self) -> None:
        for items in self.inputs.values():
            items.put(None)

    def kill(self) -> None:
        self.process.kill()
        self.close()


async def run_in_thread(fn, *args):
    import asyncio

    return await asyncio.to_thread(fn, *args)


def wait_until_up(url: str, process: subprocess.Popen, timeout_s: float = 600) -> None:
    import urllib.request

    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"{process.args[0]} exited with {process.returncode}")
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(1)
    raise TimeoutError(f"{url} not up after {timeout_s} s")
