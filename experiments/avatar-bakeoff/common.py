"""Shared by the bake-off apps (flashhead.py, musetalk_app.py, avtr1.py): input loading, metrics, saving.

Each model is its own Modal app because `modal run` builds every image and resolves every secret
of the app it starts: one file per model keeps a broken or gated model from blocking the others.
"""

from __future__ import annotations

import json
import pathlib
import subprocess
import threading

HERE = pathlib.Path(__file__).parent
GPU = "L40S"
CACHE = "/cache"


# ---------------------------------------------------------------- local side


def load_inputs() -> tuple[dict[str, bytes], dict[str, bytes]]:
    inputs = HERE / "inputs"
    portraits = {p.name: p.read_bytes() for p in sorted((inputs / "portraits").glob("*.png"))}
    clips = {p.name: p.read_bytes() for p in sorted((inputs / "audio").glob("*.wav"))}
    if not portraits or not clips:
        raise SystemExit("Put portraits in inputs/portraits/*.png and run prepare_inputs.sh first")
    print(f"{len(portraits)} portraits x {len(clips)} clips on {GPU}")
    return portraits, clips


def save_results(label: str, results: list[dict]) -> None:
    out = HERE / "outputs" / label
    out.mkdir(parents=True, exist_ok=True)
    with (out / "metrics.jsonl").open("w") as log:
        for r in results:
            (out / f"{r['portrait']}__{r['clip']}.mp4").write_bytes(r.pop("video"))
            log.write(json.dumps({"model": label, **r}, ensure_ascii=False) + "\n")
            print(f"  {r['portrait']} × {r['clip']}: {r['audio_s']} s audio in {r['render_s']} s (×{r['realtime_factor']})")
    print(f"→ {out}")


# ---------------------------------------------------------------- remote side


class GpuMemory:
    """Peak memory of the whole GPU, sampled with nvidia-smi: counts TensorRT and ONNX too."""

    def __init__(self) -> None:
        self.peak_mib = 0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._poll, daemon=True)

    def _poll(self) -> None:
        while not self._stop.is_set():
            out = subprocess.run(
                ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
            ).stdout.strip()
            if out:
                self.peak_mib = max(self.peak_mib, int(out.splitlines()[0]))
            self._stop.wait(0.5)

    def __enter__(self) -> GpuMemory:
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join()


def gpu_name() -> str:
    return subprocess.run(
        ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True
    ).stdout.strip()


def unpack(files: dict[str, bytes], folder: pathlib.Path) -> list[pathlib.Path]:
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, data in sorted(files.items()):
        path = folder / name
        path.write_bytes(data)
        paths.append(path)
    return paths


def wav_seconds(path: pathlib.Path) -> float:
    import wave

    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


def mux(silent: pathlib.Path, audio: pathlib.Path, out: pathlib.Path) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(silent), "-i", str(audio), "-c:v", "copy", "-c:a", "aac", "-shortest", str(out)],
        check=True,
    )


def metrics(portrait: str, clip: str, audio_s: float, render_s: float, **extra: object) -> dict:
    return {
        "portrait": portrait,
        "clip": clip,
        "gpu": gpu_name(),
        "audio_s": round(audio_s, 2),
        "render_s": round(render_s, 2),
        # Above 1 the clip renders faster than it plays.
        "realtime_factor": round(audio_s / render_s, 2) if render_s else None,
        **{k: (round(v, 2) if isinstance(v, float) else v) for k, v in extra.items()},
    }
