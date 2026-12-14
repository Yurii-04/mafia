"""Cold-start benchmark of the deployed FlashHead Lite variants (flashhead_service.py).

Every call waits for the previous container to stop, so it measures what a game would wait for when
Modal starts from zero: from the call to the first rendered chunk. Snapshot variants need a few cold
starts before Modal has a snapshot to restore, so they get more calls. Ends with one full clip per
variant (speed and a video for checking quality) in outputs/coldstart/.

    uv run --with modal python experiments/avatar-bakeoff/bench_coldstart.py
"""

from __future__ import annotations

import json
import pathlib
import time

import modal

APP = "avatar-flashhead-lite"
HERE = pathlib.Path(__file__).parent
OUT = HERE / "outputs" / "coldstart"
TRIALS = {"LiteEager": 3, "LiteCompiled": 3, "LiteEagerSnap": 5, "LiteCompiledSnap": 5}
SCALEDOWN_WAIT_S = 30  # scaledown_window is 2 s; leave margin for the container to stop


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    log = (OUT / "coldstart.jsonl").open("a")
    for name, trials in TRIALS.items():
        variant = modal.Cls.from_name(APP, name)()
        for trial in range(1, trials + 1):
            t0 = time.perf_counter()
            result = variant.first_chunk.remote()
            row = {"variant": name, "trial": trial, "wall_s": round(time.perf_counter() - t0, 1), **result}
            print(json.dumps(row), flush=True)
            log.write(json.dumps(row) + "\n")
            log.flush()
            time.sleep(SCALEDOWN_WAIT_S)

    wav = (HERE / "inputs" / "audio" / "ru_debate.wav").read_bytes()
    for name in TRIALS:
        result = modal.Cls.from_name(APP, name)().render.remote("khlopets", wav)
        (OUT / f"{name}.mp4").write_bytes(result.pop("video"))
        row = {"variant": name, "clip": "ru_debate", **result}
        print(json.dumps(row), flush=True)
        log.write(json.dumps(row) + "\n")
    log.close()


if __name__ == "__main__":
    main()
