"""AVTR-1 renderer for the bake-off; runs inside the repo's pixi env (see bakeoff.py).

Same chunking as the repo's scripts/generate_offline.py, but loads the pipeline once for every
portrait and clip, takes our own portraits (`portraits_dir`), and writes timings to metrics.jsonl.

    python bakeoff_driver.py <portraits_dir> <audio_dir> <out_dir>
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import soundfile as sf
import soxr
from avtr1_renderer.pipeline import Pipeline
from avtr1_renderer.types import Chunk, RenderOptions

SAMPLE_RATE = 16_000
FPS = 25
BACKGROUND = "plain_white"  # only used for portraits with an alpha channel


def load_mono_16k(path: Path) -> np.ndarray:
    audio, sr = sf.read(str(path), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if sr != SAMPLE_RATE:
        audio = soxr.resample(audio, sr, SAMPLE_RATE, quality="HQ")
    return audio.astype(np.float32)


def slices(audio: np.ndarray, window: int, step: int) -> list[np.ndarray]:
    out = []
    for i in range(max(1, (len(audio) + step - 1) // step)):
        piece = audio[i * step : i * step + window]
        out.append(np.pad(piece, (0, window - len(piece))) if len(piece) < window else piece)
    return out


def main(portraits_dir: Path, audio_dir: Path, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    avatar_ids = sorted(p.stem for p in portraits_dir.glob("*.png"))
    clips = sorted(audio_dir.glob("*.wav"))

    # The pipeline renders at a fixed (H, W), 720x1280 by default, and stretches the portrait to it:
    # keep the portraits' aspect instead, 720 px tall (all portraits share the first one's size).
    import cv2

    ph, pw = cv2.imread(str(portraits_dir / f"{avatar_ids[0]}.png")).shape[:2]
    out_size = (720, round(720 * pw / ph / 2) * 2)

    t0 = time.perf_counter()
    pipeline, registry = Pipeline.from_artifacts(avatar_ids=avatar_ids, portraits_dir=portraits_dir, out_size=out_size)
    load_s = time.perf_counter() - t0

    mg = pipeline._motion_generator
    window = (mg.chunk_size + mg.future_size) * mg.frame_len + mg.audio_shift
    step = mg.chunk_size * mg.frame_len
    options = RenderOptions(pixel_format="yuv_i420", bg_id=BACKGROUND, stream_frames=True)

    with (out_dir / "metrics.jsonl").open("w") as log:
        for avatar_id in avatar_ids:
            avatar = registry[avatar_id]
            h, w = avatar.source.shape[-2:]
            for clip in clips:
                speech = load_mono_16k(clip)
                listen = np.zeros_like(speech)
                out = out_dir / f"{avatar_id}__{clip.stem}.mp4"
                writer = imageio_ffmpeg.write_frames(
                    str(out),
                    size=(w, h),
                    fps=FPS,
                    codec="libx264",
                    pix_fmt_in="yuv420p",
                    pix_fmt_out="yuv420p",
                    quality=8,
                    macro_block_size=1,
                    audio_path=str(clip),
                    audio_codec="aac",
                )
                writer.send(None)
                state, times = None, []
                try:
                    for sp, ls in zip(slices(speech, window, step), slices(listen, window, step)):
                        c0 = time.perf_counter()
                        state, frames = pipeline.process_chunk(avatar, Chunk(audio_speech=sp, audio_listen=ls), state, options)
                        for frame in frames:
                            writer.send(frame.data.tobytes())
                        times.append(time.perf_counter() - c0)
                finally:
                    writer.close()
                record = {
                    "portrait": avatar_id,
                    "clip": clip.stem,
                    "audio_s": len(speech) / SAMPLE_RATE,
                    "render_s": sum(times),
                    "first_chunk_s": times[0],
                    "load_s": load_s,
                    "resolution": f"{w}x{h}",
                }
                log.write(json.dumps(record) + "\n")
                log.flush()
                print(f"{avatar_id} × {clip.stem}: {record['audio_s']:.1f} s in {record['render_s']:.1f} s", flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
