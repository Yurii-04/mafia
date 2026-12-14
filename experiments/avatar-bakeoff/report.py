"""Builds outputs/site/: a comparison page (index.html) with every model's video for the same
portrait and clip side by side, plus a speed table. Videos are re-encoded to 480 px tall so the
whole site stays small enough to publish. Run after the bake-off:
    python3 experiments/avatar-bakeoff/report.py
"""

from __future__ import annotations

import html
import json
import pathlib
import subprocess
from collections import defaultdict
from statistics import mean

OUT = pathlib.Path(__file__).parent / "outputs"
SITE = OUT / "site"

MODELS = {
    "avtr1": ("AVTR-1", "Avaturn · повний кадр, режим простою, ліцензія з некомерційними частинами"),
    "flashhead-lite": ("FlashHead Lite", "Soul AI Lab · Apache-2.0 · квадрат 512×512"),
    "flashhead-pro": ("FlashHead Pro", "те саме, важча модель · орієнтир якості"),
    "musetalk": ("MuseTalk 1.5", "MIT · малює тільки рот, голова нерухома"),
    "musetalk-over-avtr1": ("MuseTalk поверх простою", "рот MuseTalk на 8-секундному кліпі простою AVTR-1"),
}
CLIPS = {
    "ru_bilabial": "RU · Ирина: багато м/п/б, губи мають змикатися",
    "ru_debate": "RU · Андрей: швидка суперечка за столом",
    "ru_emotional": "RU · Елена: емоційно",
    "uk_andriy": "UK · Андрій (ElevenLabs)",
    "uk_iryna": "UK · Ірина (ElevenLabs)",
    "silence": "8 с тиші: як модель «живе» без мови",
}
PORTRAITS = {"khlopets": "Хлопець", "kucheriava": "Кучерява", "pryama": "Пряме волосся"}


def load() -> list[dict]:
    rows = []
    for log in sorted(OUT.glob("*/metrics.jsonl")):
        for line in log.read_text().splitlines():
            row = json.loads(line)
            row["src"] = log.parent / f"{row['portrait']}__{row['clip']}.mp4"
            row["video"] = f"{log.parent.name}/{row['src'].name}"
            rows.append(row)
    return rows


def encode(rows: list[dict]) -> None:
    for r in rows:
        dst = SITE / r["video"]
        if dst.exists() and dst.stat().st_mtime > r["src"].stat().st_mtime:
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(r["src"]), "-vf", "scale=-2:'min(480,ih)'",
             "-c:v", "libx264", "-crf", "24", "-preset", "slow", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(dst)],
            check=True,
        )


def speed_rows(rows: list[dict]) -> str:
    by_model = defaultdict(list)
    for r in rows:
        by_model[r["model"]].append(r)
    out = []
    for model in [m for m in MODELS if m in by_model]:
        rs = by_model[model]
        speech = [r for r in rs if r["clip"] != "silence"]
        rtf = mean(r["realtime_factor"] for r in speech)
        first = [r["first_chunk_s"] for r in rs if r.get("first_chunk_s") is not None]
        load = rs[0].get("load_s")
        warm = rs[0].get("warmup_s")
        start = (load or 0) + (warm or 0)
        note = " *" if rs[0].get("includes_model_load") else ""
        width = min(rtf / 5, 1) * 100
        out.append(
            f"<tr><td><b>{MODELS[model][0]}</b></td>"
            f"<td><div class=bar><i style='width:{width:.0f}%' class={'ok' if rtf >= 1 else 'slow'}></i>"
            f"<span>×{rtf:.2f}{note}</span></div></td>"
            f"<td class=num>{f'{mean(first) * 1000:.0f} мс' if first else '—'}</td>"
            f"<td class=num>{f'{start:.0f} с' if start else '—'}</td>"
            f"<td class=num>{max(r.get('peak_mib', 0) for r in rs) / 1024:.1f} ГБ</td>"
            f"<td>{html.escape(str(rs[0].get('resolution', '')))}</td></tr>"
        )
    return "".join(out)


def grid(rows: list[dict]) -> str:
    present = [m for m in MODELS if any(r["model"] == m for r in rows)]
    cells = {(r["portrait"], r["clip"], r["model"]): r for r in rows}
    sections = []
    for portrait, pname in PORTRAITS.items():
        for clip, cname in CLIPS.items():
            figs = []
            for model in present:
                r = cells.get((portrait, clip, model))
                if not r:
                    continue
                figs.append(
                    f"<figure><figcaption>{MODELS[model][0]}</figcaption>"
                    f"<video src='{r['video']}' controls preload=metadata playsinline></video>"
                    f"<small>{r['audio_s']} с аудіо за {r['render_s']} с</small></figure>"
                )
            sections.append(
                f"<section data-p='{portrait}' data-c='{clip}'><h3><span>{pname} · {cname}</span>"
                "<button class=play>▶ Усі разом</button></h3>"
                f"<div class=row>{''.join(figs)}</div></section>"
            )
    return "".join(sections)


def main() -> None:
    rows = load()
    encode(rows)
    models_list = "".join(
        f"<li><b>{name}</b> — {html.escape(desc)}</li>" for key, (name, desc) in MODELS.items()
        if any(r["model"] == key for r in rows)
    )
    filters = "".join(f"<button data-p='{k}'>{v}</button>" for k, v in PORTRAITS.items())
    clip_filters = "".join(f"<button data-c='{k}'>{v.split(':')[0]}</button>" for k, v in CLIPS.items())
    page = f"""<!DOCTYPE html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Порівняння аватарів</title>
<meta name="claude:search" content="Side-by-side comparison of open-weight talking-head models rendering the same portraits and Russian and Ukrainian speech. Each row plays every model's video for one portrait and one audio clip, with a table of render speed, start-up time and GPU memory. A lip-sync bake-off.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Red+Hat+Display:wght@800&family=Red+Hat+Text:wght@400;600&display=swap" rel="stylesheet">
<style>
:root{{color-scheme:dark;--bg:#0b1433;--panel:#121d47;--ink:#eef1ff;--mute:#a9b3dc;--ok:#4fc1c6;--slow:#e8452c;--acc:#f7e463}}
*{{box-sizing:border-box;min-width:0}}
body{{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 "Red Hat Text",system-ui,sans-serif;overflow-x:clip}}
main{{max-width:1240px;margin:0 auto;padding:28px 18px 60px}}
h1{{font:800 clamp(32px,5vw,48px)/1.05 "Red Hat Display",sans-serif;margin:0 0 10px}}
h2{{font:800 24px/1.2 "Red Hat Display",sans-serif;margin:36px 0 10px}}
p,li{{max-width:70ch;color:var(--mute)}} b{{color:var(--ink)}}
.scroll{{overflow-x:auto}}
table{{border-collapse:collapse;width:100%;min-width:640px}}
th,td{{padding:8px 10px;text-align:left;border-bottom:1px solid #26336b}} th{{color:var(--mute);font-weight:600;font-size:14px}}
.num{{text-align:right;font-variant-numeric:tabular-nums}}
.bar{{position:relative;height:26px;background:#1a275c;border-radius:4px;min-width:160px}}
.bar i{{position:absolute;inset:0 auto 0 0;border-radius:4px}} .bar i.ok{{background:var(--ok)}} .bar i.slow{{background:var(--slow)}}
.bar span{{position:relative;padding-left:8px;line-height:26px;font-weight:600;color:#0b1433;mix-blend-mode:normal}}
.bar:has(i.slow) span{{color:var(--ink)}}
.filters{{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}}
button{{font:600 14px "Red Hat Text",sans-serif;min-height:40px;padding:6px 14px;border-radius:8px;border:1px solid #33427f;background:var(--panel);color:var(--ink);cursor:pointer}}
button[aria-pressed=true]{{background:var(--acc);color:#0b1433;border-color:var(--acc)}}
button:focus-visible{{outline:2px solid var(--acc);outline-offset:2px}}
section{{margin:26px 0;padding-top:4px}} section[hidden]{{display:none}}
h3{{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;font-size:17px;margin:0 0 10px}}
.row{{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:12px}}
figure{{margin:0;background:var(--panel);border-radius:10px;padding:8px}}
figcaption{{font-weight:600;margin:0 0 6px}} small{{color:var(--mute);font-size:13px}}
video{{width:100%;aspect-ratio:1;object-fit:contain;background:#000;border-radius:6px;display:block}}
</style></head><body><main>
<h1>Які губи краще говорять російською</h1>
<p>Ті самі портрети й ті самі фрази голосами з гри, кожна модель на одній GPU (NVIDIA L40S на Modal).
Дивись: чи змикаються губи на м/п/б, чи встигає рот за швидкою мовою, чи лишається обличчя тим самим, наскільки живий кліп тиші.</p>
<ul>{models_list}</ul>
<h2>Швидкість</h2>
<div class=scroll><table><thead><tr><th>Модель</th><th>Швидше за реальний час</th><th>Перший шматок</th><th>Холодний старт</th><th>Пам'ять GPU</th><th>Кадр</th></tr></thead>
<tbody>{speed_rows(rows)}</tbody></table></div>
<p>Смуга заповнена до ×5. Вище ×1 кліп готовий раніше, ніж закінчиться звук. Холодний старт — завантаження й компіляція при першому запуску контейнера.
* MuseTalk запускався окремим процесом на кожен кліп, тож його час включає завантаження моделей; його режим реального часу швидший.</p>
<h2>Відео</h2>
<div class=filters role=group aria-label="Портрет"><button data-p='' aria-pressed=true>Усі портрети</button>{filters}</div>
<div class=filters role=group aria-label="Фраза"><button data-c='' aria-pressed=true>Усі фрази</button>{clip_filters}</div>
{grid(rows)}
</main>
<script>
{{
  const state = {{p: '', c: ''}};
  const apply = () => document.querySelectorAll('section[data-p]').forEach(s => {{
    s.hidden = (state.p && s.dataset.p !== state.p) || (state.c && s.dataset.c !== state.c);
  }});
  document.querySelectorAll('.filters button').forEach(b => b.addEventListener('click', () => {{
    const key = 'p' in b.dataset ? 'p' : 'c';
    state[key] = b.dataset[key];
    b.parentElement.querySelectorAll('button').forEach(o => o.setAttribute('aria-pressed', o === b));
    apply();
  }}));
  document.querySelectorAll('button.play').forEach(b => b.addEventListener('click', () => {{
    document.querySelectorAll('video').forEach(v => v.pause());
    b.closest('section').querySelectorAll('video').forEach((v, i) => {{
      v.currentTime = 0; v.muted = i > 0; v.play().catch(() => {{}});
    }});
  }}));
}}
</script>
</body></html>"""
    SITE.mkdir(parents=True, exist_ok=True)
    (SITE / "index.html").write_text(page)
    size = sum(f.stat().st_size for f in SITE.rglob("*") if f.is_file())
    print(f"{len(rows)} videos, {size / 2**20:.1f} MiB → {SITE / 'index.html'}")


if __name__ == "__main__":
    main()
