"""Генератор синтетических учебных видеозвонков для «Сигнала» (кейсы 4–8).

Все персонажи нарисованы программно (Pillow), реальных лиц нет.
Голоса синтезированы стандартным голосом Windows (System.Speech, Microsoft Irina),
высота тона изменена через ffmpeg; голосов реальных людей нет.

Запуск (Windows, нужны Python 3 с Pillow и numpy, ffmpeg в PATH):
    python tools/make_videos.py            # все кейсы
    python tools/make_videos.py case7      # один кейс
Результат: media/caseN.webm, media/caseN.mp4, media/caseN.jpg
Промежуточные файлы — в tools/_build (в git не попадают).
"""
import hashlib
import json
import math
import random
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFont

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "tools" / "_build"
MEDIA = ROOT / "media"
W, H, FPS, SR = 720, 406, 12, 22050
BAR_Y = 338
FONT = "C:/Windows/Fonts/arial.ttf"
FONT_B = "C:/Windows/Fonts/arialbd.ttf"

# ---------------------------------------------------------------- сценарии
# who: "hr" | "c"; lag — сдвиг движения губ относительно звука (сек, губы раньше звука);
# events: turn — поворот головы, hand — рука перед лицом, freeze — зависание кадра.
CASES = {
    "case4": {
        "bg": "#eadfcf", "floor": "#c9bba5", "sweater": "#6d4f86", "hair": "#3b2a22",
        "skin": "#d7a382", "female": True, "pitch": 1.06,
        "script": [
            {"who": "hr", "text": "Расскажите о последнем проекте."},
            {"who": "c", "text": "Я вела учёт поставок для склада.", "lag": 0.85},
            {"who": "hr", "text": "Какие программы вы использовали?"},
            {"who": "c", "text": "Таблицы и учётную систему.", "lag": 0.85},
        ],
        "poster_at": 0.45,
    },
    "case5": {
        "bg": "#dbe6d5", "floor": "#b2c2ae", "sweater": "#3f5f7a", "hair": "#2b231f",
        "skin": "#c98f6c", "female": False, "pitch": 0.80,
        "script": [
            {"who": "hr", "text": "Почему вы хотите работать у нас?"},
            {"who": "c", "text": "Мне интересна логистика и", "cut": 0.75},
            {"event": "freeze", "dur": 2.3},
            {"who": "c", "text": "Простите, кажется, всё зависло. Вы меня слышите?"},
            {"who": "hr", "text": "Да, слышу. Так почему логистика?"},
            {"who": "c", "text": "Мне нравится наводить порядок в процессах."},
        ],
        "poster_at": 0.30,
    },
    "case6": {
        "bg": "#cfdcdc", "floor": "#a9b9b5", "sweater": "#7b5b45", "hair": "#2f2420",
        "skin": "#d9a98a", "female": True, "pitch": 1.04, "dark": True,
        "script": [
            {"who": "hr", "text": "Добрый вечер! Вас почти не видно."},
            {"who": "c", "text": "Извините, у меня перегорела лампа."},
            {"who": "hr", "text": "Можно сесть ближе к свету?"},
            {"who": "c", "text": "Сейчас не получится, давайте продолжим так."},
        ],
        "poster_at": 0.40,
    },
    "case7": {
        "bg": "#ece3d3", "floor": "#cbbfa8", "sweater": "#2f5d4c", "hair": "#35271f",
        "skin": "#cf9b78", "female": False, "pitch": 0.82, "mask": True,
        "script": [
            {"who": "hr", "text": "Повернитесь, пожалуйста, в профиль."},
            {"event": "turn", "dur": 3.4},
            {"who": "c", "text": "Вот так? Хорошо."},
            {"who": "hr", "text": "Спасибо, можно обратно."},
        ],
        "poster_at": None,  # кадр в середине поворота
    },
    "case8": {
        "bg": "#dbe6d5", "floor": "#b2c2ae", "sweater": "#8a4f4f", "hair": "#4a3226",
        "skin": "#dcab8c", "female": True, "pitch": 1.07, "mask": True,
        "script": [
            {"who": "hr", "text": "Проведите, пожалуйста, рукой перед лицом."},
            {"who": "c", "text": "Конечно."},
            {"event": "hand", "dur": 2.6},
            {"who": "hr", "text": "Спасибо."},
            {"who": "c", "text": "Что-то не так?"},
        ],
        "poster_at": None,  # кадр, где рука перед лицом
    },
}

# ---------------------------------------------------------------- звук


def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def tts_batch(items):
    """items: [(text, wav_path)] — синтез голосом Windows."""
    todo = [(t, p) for t, p in items if not Path(p).exists()]
    if not todo:
        return
    job = BUILD / "tts_job.json"
    job.write_text(json.dumps([{"text": t, "path": str(p)} for t, p in todo], ensure_ascii=False), encoding="utf-8")
    ps = BUILD / "tts.ps1"
    ps.write_text(
        "Add-Type -AssemblyName System.Speech\n"
        f"$items = Get-Content -Raw -Encoding UTF8 '{job}' | ConvertFrom-Json\n"
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer\n"
        "$s.SelectVoice('Microsoft Irina Desktop')\n"
        "$s.Rate = 0\n"
        "foreach ($i in $items) {\n"
        "  $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)\n"
        "  $s.SetOutputToWaveFile($i.path, $fmt); $s.Speak($i.text); $s.SetOutputToNull()\n"
        "}\n$s.Dispose()\n",
        encoding="utf-8-sig",
    )
    run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps)])


def load_wav(path):
    with wave.open(str(path)) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    # обрезаем тишину по краям
    idx = np.where(np.abs(a) > 0.01)[0]
    return a[max(idx[0] - 200, 0): idx[-1] + 400] if len(idx) else a


def pitch(src, dst, factor):
    if factor == 1:
        shutil.copy(src, dst)
        return
    run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-af",
         f"asetrate={int(SR * factor)},aresample={SR},atempo={1 / factor:.4f}", str(dst)])


# ---------------------------------------------------------------- рисование
_font_cache = {}


def font(size, bold=False):
    key = (size, bold)
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(FONT_B if bold else FONT, size)
    return _font_cache[key]


def room(d, spec):
    d.rectangle([0, 0, W, BAR_Y], fill=spec["bg"])
    d.rectangle([0, 268, W, BAR_Y], fill=spec["floor"])
    # окно
    d.rectangle([28, 30, 165, 225], fill="#eef3e6", outline="#8aa898", width=5)
    d.polygon([(33, 220), (85, 140), (125, 185), (160, 150), (160, 220)], fill="#a7bfa9")
    d.ellipse([52, 52, 76, 76], fill="#e1b46a")
    d.line([(96, 30), (96, 225)], fill="#8aa898", width=4)
    # полка с книгами
    x = 556
    for h, c in ((44, "#c9a37a"), (36, "#8fae94"), (48, "#e0cfa8"), (30, "#b5c7b0"), (40, "#9b8b74")):
        d.rectangle([x, 100 - h, x + 14, 100], fill=c)
        x += 17
    d.line([(545, 101), (692, 101)], fill="#8aa18f", width=6)


def person(img, spec, t, st):
    """st: словарь состояния кадра: mouth(bool), turn(0..1), mask_turn, hand_x(None|x), flick(bool)."""
    d = ImageDraw.Draw(img)
    cx = 360
    skin, hair = spec["skin"], spec["hair"]
    turn = st["turn"]
    # туловище
    d.ellipse([cx - 120, 238, cx + 120, 470], fill=spec["sweater"])
    d.rectangle([cx - 17, 205, cx + 17, 252], fill=skin)
    d.polygon([(cx - 30, 244), (cx + 30, 244), (cx, 278)], fill="#efe3cc")
    # голова (при повороте сужается и смещается)
    hw = 52 - 10 * turn
    hx = cx + 6 * turn
    if spec["female"]:
        d.ellipse([hx - hw - 12, 82, hx + hw + 12, 246], fill=hair)
    d.ellipse([hx - hw, 95, hx + hw, 225], fill=skin)
    if turn > 0.15:  # ухо со стороны затылка
        ex = hx - hw + 4
        d.ellipse([ex - 9, 148, ex + 7, 176], fill=skin, outline="#b98366")
    d.pieslice([hx - hw - 4, 82, hx + hw + 4, 172], 180, 360, fill=hair)

    def features(dx_turn, layer_draw):
        fx = hx + 30 * dx_turn
        squeeze = 1 - 0.35 * dx_turn
        eo = 17 * squeeze
        # глаза и брови
        for s in (-1, 1):
            ex = fx + s * eo
            layer_draw.line([(ex - 6, 148), (ex + 6, 148)], fill="#2b211d", width=3)
            layer_draw.line([(ex - 8, 138), (ex + 7, 136)], fill=hair, width=3)
        # нос
        nx = fx + 8 * dx_turn
        layer_draw.line([(nx, 152), (nx - 4, 174), (nx + 4, 176)], fill="#a46f52", width=2)
        # рот
        if st["mouth"]:
            layer_draw.ellipse([fx - 9, 187, fx + 9, 203], fill="#6b2f2a")
        else:
            layer_draw.line([(fx - 11, 195), (fx + 11, 195)], fill="#7a3b33", width=3)
        return fx

    if spec.get("mask"):
        # «маска» лица: отдельный овал с черта­ми, который запаздывает за головой
        mt = st["mask_turn"]
        fx = hx + 30 * mt
        mw = 40 - 6 * mt
        overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay)
        tone = tuple(int(skin.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))
        tone = tuple(min(255, c + 9) for c in tone)
        od.ellipse([fx - mw, 120, fx + mw, 214], fill=tone + (255,))
        if st["flick"] and (abs(mt - turn) > 0.04 or st["hand_x"] is not None):
            od.ellipse([fx - mw - 3, 117, fx + mw + 3, 217], outline=(250, 235, 220, 170), width=2)
        features(mt, od)
        st["_mask_layer"] = overlay
        if st["hand_x"] is None:
            img.alpha_composite(overlay)
    else:
        features(turn, d)

    if st["hand_x"] is not None:
        hand(img, st["hand_x"], skin)
        if spec.get("mask"):
            # ошибка подмены: черты лица остаются поверх руки
            ov = st["_mask_layer"]
            if st["flick"]:
                ov = ov.copy()
                ov.putalpha(ov.getchannel("A").point(lambda a: int(a * 0.75)))
            img.alpha_composite(ov)


def hand(img, x, skin):
    d = ImageDraw.Draw(img)
    col = "#" + "".join(f"{max(0, int(skin.lstrip('#')[i:i + 2], 16) - 18):02x}" for i in (0, 2, 4))
    d.rounded_rectangle([x - 38, 150, x + 38, 250], radius=18, fill=col)
    for i, (dx, h) in enumerate(((-30, 58), (-12, 70), (6, 66), (22, 52))):
        d.rounded_rectangle([x + dx, 150 - h + 20, x + dx + 14, 175], radius=7, fill=col)
    d.rounded_rectangle([x + 34, 185, x + 58, 205], radius=9, fill=col)
    d.rectangle([x - 30, 245, x + 30, 338], fill=col)


def chrome(d, who, text, freeze_badge=False):
    label = "УЧЕБНЫЙ ЗВОНОК"
    f = font(13, True)
    tw = d.textlength(label, font=f)
    d.rounded_rectangle([12, 8, 12 + tw + 18, 32], radius=7, fill="#18302a")
    d.text((21, 12), label, font=f, fill="white")
    d.rectangle([0, BAR_Y, W, H], fill="#16302a")
    if text:
        name = "HR" if who == "hr" else "Кандидат"
        d.text((20, BAR_Y + 22), f"{name}  /  {text}", font=font(17), fill="#f2f5ef")
    if freeze_badge:
        f2 = font(13, True)
        lab = "Нестабильное соединение"
        tw = d.textlength(lab, font=f2)
        d.rounded_rectangle([W - tw - 46, 8, W - 12, 32], radius=7, fill="#5b3b1d")
        d.text((W - tw - 24, 12), lab, font=f2, fill="#ffe3b8")
        d.arc([W - tw - 40, 14, W - tw - 28, 26], 200, 340, fill="#ffe3b8", width=2)


def darken(img, rng):
    scene = img.crop((0, 0, W, BAR_Y)).convert("RGB")
    scene = ImageEnhance.Brightness(scene).enhance(0.24)
    a = np.asarray(scene).astype(np.int16)
    a = np.clip(a + rng.normal(0, 7, a.shape[:2])[..., None], 0, 255).astype(np.uint8)
    img.paste(Image.fromarray(a).convert("RGBA"), (0, 0))


# ---------------------------------------------------------------- сборка кейса


def build(case_id):
    spec = CASES[case_id]
    work = BUILD / case_id
    if work.exists():
        shutil.rmtree(work)
    (work / "frames").mkdir(parents=True)
    rng = np.random.default_rng(7)

    # 1) синтез реплик
    lines = [s for s in spec["script"] if "text" in s]
    raw = [(s["text"], BUILD / "tts" / f"{hashlib.md5(s["text"].encode()).hexdigest()[:12]}.wav") for s in lines]
    (BUILD / "tts").mkdir(parents=True, exist_ok=True)
    tts_batch(raw)

    # 2) таймлайн
    t, segs, audio = 0.6, [], np.zeros(int(SR * 40), dtype=np.float32)
    for s in spec["script"]:
        if "event" in s:
            segs.append({"kind": s["event"], "start": t, "end": t + s["dur"]})
            if s["event"] == "freeze":  # треск в канале
                n = int(SR * s["dur"])
                crack = (rng.random(n) < 0.002).astype(np.float32) * rng.normal(0, 0.25, n).astype(np.float32)
                audio[int(t * SR): int(t * SR) + n] += crack
            t += s["dur"] + 0.3
            continue
        src = BUILD / "tts" / f"{hashlib.md5(s["text"].encode()).hexdigest()[:12]}.wav"
        voiced = work / f"v{len(segs)}.wav"
        pitch(src, voiced, 1.0 if s["who"] == "hr" else spec["pitch"])
        clip = load_wav(voiced)
        if s.get("cut"):
            clip = clip[: int(len(clip) * s["cut"])]
        dur = len(clip) / SR
        i0 = int(t * SR)
        audio[i0: i0 + len(clip)] += clip * (0.9 if s["who"] == "hr" else 1.0)
        segs.append({"kind": "line", "who": s["who"], "text": s["text"], "start": t, "end": t + dur,
                     "lag": s.get("lag", 0.0), "env": clip})
        t += dur + 0.55
    total = t + 0.4
    audio = audio[: int(total * SR)]
    audio = np.clip(audio / max(0.01, np.abs(audio).max()) * 0.85, -1, 1)
    with wave.open(str(work / "audio.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((audio * 32767).astype(np.int16).tobytes())

    def line_at(tt):
        for s in segs:
            if s["kind"] == "line" and s["start"] <= tt < s["end"] + 0.35:
                return s
        return None

    def speaking(tt):
        for s in segs:
            if s["kind"] == "line" and s["who"] == "c":
                a, b = s["start"] - s["lag"], s["end"] - s["lag"]
                if a <= tt < b:
                    k = int((tt - a) * SR + s["lag"] * 0)  # огибающая собственной реплики
                    env = s["env"]
                    pos = int((tt - a) / (b - a) * len(env))
                    win = env[max(0, pos - 600): pos + 600]
                    return float(np.abs(win).mean()) > 0.03
        return False

    def turn_at(tt):
        for s in segs:
            if s["kind"] == "turn" and s["start"] - 0.1 <= tt <= s["end"] + 4.5:
                a, b = s["start"], s["end"] + 1.8  # держим профиль во время ответа
                if tt < a + 0.9:
                    return max(0.0, (tt - a) / 0.9)
                if tt < b:
                    return 1.0
                return max(0.0, 1 - (tt - b) / 0.9)
        return 0.0

    def hand_at(tt):
        for s in segs:
            if s["kind"] == "hand" and s["start"] <= tt <= s["end"]:
                p = (tt - s["start"]) / (s["end"] - s["start"])
                return int(130 + p * 470)
        return None

    def frozen(tt):
        for s in segs:
            if s["kind"] == "freeze" and s["start"] <= tt < s["end"]:
                return s
        return None

    # 3) кадры
    n_frames = int(total * FPS)
    last, poster, poster_score = None, None, -1
    pyr = random.Random(3)
    for i in range(n_frames):
        tt = i / FPS
        fz = frozen(tt)
        if fz is not None and last is not None:
            frame = last.copy()
            if frozen(tt - 1 / FPS) is None:  # первый кадр зависания: размытие и «квадраты»
                scene = frame.crop((0, 0, W, BAR_Y)).convert("RGB")
                scene = scene.resize((W // 10, BAR_Y // 10), Image.BILINEAR).resize((W, BAR_Y), Image.NEAREST)
                frame.paste(scene.convert("RGBA"), (0, 0))
                last = frame.copy()
            d = ImageDraw.Draw(frame)
            chrome(d, None, None, freeze_badge=True)
        else:
            frame = Image.new("RGBA", (W, H))
            d = ImageDraw.Draw(frame)
            room(d, spec)
            tr = turn_at(tt)
            st = {
                "mouth": speaking(tt) and int(tt * 7) % 2 == 0,
                "turn": tr,
                "mask_turn": turn_at(tt - 0.42) * 0.55 if spec.get("mask") else tr,
                "hand_x": hand_at(tt),
                "flick": i % 2 == 0,
            }
            person(frame, spec, tt, st)
            if spec.get("dark"):
                darken(frame, rng)
            ln = line_at(tt)
            d = ImageDraw.Draw(frame)
            chrome(d, ln["who"] if ln else None, ln["text"] if ln else None)
            last = frame
            # обложка — нейтральный кадр, чтобы не подсказывать ответ до просмотра
            neutral = st["hand_x"] is None and st["turn"] == 0 and st["mask_turn"] == 0
            score = -abs(tt / total - 0.3) if neutral else -99
            if score > poster_score:
                poster_score, poster = score, frame.copy()
        frame.convert("RGB").save(work / "frames" / f"{i:04d}.png")

    # 4) кодирование
    MEDIA.mkdir(exist_ok=True)
    frames = str(work / "frames" / "%04d.png")
    au = str(work / "audio.wav")
    run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", frames, "-i", au,
         "-c:v", "libvpx-vp9", "-b:v", "180k", "-pix_fmt", "yuv420p", "-c:a", "libopus", "-b:a", "48k",
         "-shortest", str(MEDIA / f"{case_id}.webm")])
    run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", frames, "-i", au,
         "-c:v", "libx264", "-preset", "slow", "-crf", "28", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "48k",
         "-movflags", "+faststart", "-shortest", str(MEDIA / f"{case_id}.mp4")])
    poster.convert("RGB").save(MEDIA / f"{case_id}.jpg", quality=82)
    print(f"{case_id}: {total:.1f} s, {n_frames} кадров")


if __name__ == "__main__":
    BUILD.mkdir(parents=True, exist_ok=True)
    ids = sys.argv[1:] or list(CASES)
    for cid in ids:
        build(cid)
