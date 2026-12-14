"""FlashHead Lite speed on cheaper GPUs: one warm render of ru_debate, with and without torch.compile.

    uvx modal run experiments/avatar-bakeoff/bench_gpu.py --gpus L4,A10G
"""


import json
import pathlib

import modal
from flashhead_service import CACHE, Lite, cache
from flashhead_service import image as service_image

image = service_image.add_local_python_source("flashhead_service")

app = modal.App("avatar-gpu-bench")


@app.cls(image=image, gpu="L40S", volumes={CACHE: cache}, timeout=1800)
class Bench(Lite):
    compile_model: bool = modal.parameter(default=True)

    @modal.enter()
    def start(self) -> None:
        self.setup()
        cache.commit()

    @modal.method()
    def speed(self, wav: bytes) -> dict:
        import subprocess

        result = self.render.local("khlopets", wav)
        result.pop("video")
        gpu = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.used", "--format=csv,noheader"], capture_output=True, text=True
        ).stdout.strip()
        return {**result, "gpu": gpu}


@app.local_entrypoint()
def main(gpus: str = "L4,A10G") -> None:
    wav = (pathlib.Path(__file__).parent / "inputs" / "audio" / "ru_debate.wav").read_bytes()
    calls = [
        (gpu, compiled, Bench.with_options(gpu=gpu)(compile_model=compiled).speed.spawn(wav))
        for gpu in gpus.split(",")
        for compiled in (False, True)
    ]
    for gpu, compiled, call in calls:
        try:
            print(json.dumps({"gpu": gpu, "compiled": compiled, **call.get()}), flush=True)
        except Exception as error:  # noqa: BLE001 - report and go on with the other GPUs
            print(json.dumps({"gpu": gpu, "compiled": compiled, "error": repr(error)[:400]}), flush=True)
