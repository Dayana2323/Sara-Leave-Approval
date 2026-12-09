#!/usr/bin/env python3
"""
Build a ~2 minute Sara Leave Approval AI Agent explainer video (MP4).
Uses slide graphics + spoken narration. No live Teams/Zoho calls.
"""

from __future__ import annotations

import asyncio
import math
import os
import subprocess
import tempfile
import wave
from pathlib import Path

import imageio.v2 as imageio
import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
OUT = ROOT / "Sara-Leave-Agent-Demo-2min.mp4"
WIDTH, HEIGHT = 1920, 1080
FPS = 30

# Clear, simple-language script targeting ~2 minutes spoken
SLIDES = [
    {
        "title": "Sara — Leave Approval AI Agent",
        "subtitle": "A simple way to apply for leave in Microsoft Teams",
        "bullets": [
            "About 2 minutes: purpose, usage, and outcome.",
            "Employees ask for leave by chat — not long HR forms.",
            "This video uses simulated sample data only.",
        ],
        "narration": (
            "Hello, and welcome to Sara, the Leave Approval A I Agent. "
            "In the next two minutes, you will learn the purpose of Sara, "
            "how people use it, and what happens after a leave request is sent. "
            "This demonstration is simulated, with fictional sample data only."
        ),
    },
    {
        "title": "Purpose — Why Sara exists",
        "subtitle": "Make leave requests easy for everyone",
        "bullets": [
            "Chat in normal language inside Microsoft Teams.",
            "Example: casual leave on 16 and 17 November.",
            "Managers still approve or reject every request.",
        ],
        "narration": (
            "Purpose: Sara makes leave requests easy. "
            "An employee chats in Microsoft Teams using normal language, "
            "for example: casual leave on the sixteenth and seventeenth of November. "
            "Sara understands the request. Managers still stay in control of approval."
        ),
    },
    {
        "title": "Who uses it?",
        "subtitle": "Employee, manager, and Sara",
        "bullets": [
            "Employee: Palki Sharma (Finance).",
            "Manager: Priya.",
            "Sara: the A I assistant in Teams chat.",
        ],
        "narration": (
            "Who uses it? The employee, like Palki Sharma from Finance, asks for leave. "
            "The manager, Priya, reviews the request. "
            "Sara is the assistant in Teams that guides the process."
        ),
    },
    {
        "title": "How to use Sara",
        "subtitle": "Ask → Confirm → Manager decides → Notify",
        "bullets": [
            "1. Employee sends a leave message in chat.",
            "2. Sara confirms leave type, dates, and balance.",
            "3. Manager approves or rejects.",
            "4. Employee is notified; Zoho record is illustrative in this demo.",
        ],
        "narration": (
            "Usage is simple. First, the employee sends a leave message in chat. "
            "Second, Sara checks the leave type, dates, and balance, then asks for a clear yes before submitting. "
            "Third, the manager approves or rejects. "
            "Fourth, the employee gets a notification. In the real product, leave is stored in Zoho People. "
            "In this demo, the Zoho record is illustrative only."
        ),
    },
    {
        "title": "Example in everyday language",
        "subtitle": "What an employee might say",
        "bullets": [
            "“Casual leave on 16 and 17 November.”",
            "“Sick leave tomorrow.”",
            "“Half-day casual leave, first half.”",
            "“What are my leave types and balance?”",
        ],
        "narration": (
            "Here are simple examples an employee can type. "
            "Casual leave on the sixteenth and seventeenth of November. "
            "Sick leave tomorrow. "
            "Half day casual leave, first half. "
            "Or ask: what are my leave types and balance? "
            "Sara is built to understand these everyday sentences."
        ),
    },
    {
        "title": "Summary",
        "subtitle": "Purpose, usage, and outcome — in simple words",
        "bullets": [
            "Purpose: apply for leave by chatting.",
            "Usage: ask, confirm, manager decides, notify.",
            "Outcome: faster leave flow with fewer H R form steps.",
            "Thank you for watching.",
        ],
        "narration": (
            "To summarize: Sara’s purpose is leave by chat, not long forms. "
            "Usage is ask, confirm, manager decision, then notification. "
            "The outcome is a clearer and faster leave process. "
            "Thank you for watching this Sara Leave Approval A I Agent demonstration."
        ),
    },
]


def get_font(size: int, bold: bool = False):
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Helvetica.ttc",
        "/Library/Fonts/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font, max_width: int):
    words = text.split()
    lines, current = [], ""
    for word in words:
        trial = f"{current} {word}".strip()
        if draw.textlength(trial, font=font) <= max_width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def make_slide(slide: dict) -> Image.Image:
    img = Image.new("RGB", (WIDTH, HEIGHT), "#0f172a")
    draw = ImageDraw.Draw(img)

    # Background accents
    draw.rectangle((0, 0, WIDTH, 12), fill="#5B5FC7")
    draw.ellipse((-200, -200, 520, 520), fill="#1e293b")
    draw.ellipse((1500, 700, 2100, 1300), fill="#172554")

    title_font = get_font(64, bold=True)
    sub_font = get_font(34, bold=False)
    body_font = get_font(36, bold=False)
    badge_font = get_font(24, bold=True)
    foot_font = get_font(22, bold=False)

    # Badge
    badge = "SIMULATED DEMONSTRATION"
    bw = draw.textlength(badge, font=badge_font) + 36
    draw.rounded_rectangle((80, 70, 80 + bw, 120), radius=20, fill="#5B5FC7")
    draw.text((98, 82), badge, font=badge_font, fill="white")

    # Title / subtitle
    draw.text((80, 160), slide["title"], font=title_font, fill="white")
    draw.text((80, 250), slide["subtitle"], font=sub_font, fill="#A5B4FC")

    y = 340
    for bullet in slide["bullets"]:
        lines = wrap_text(draw, "•  " + bullet, body_font, WIDTH - 200)
        for line in lines:
            draw.text((100, y), line, font=body_font, fill="#E2E8F0")
            y += 52
        y += 18

    draw.text(
        (80, HEIGHT - 70),
        "Sara Leave Approval AI Agent  ·  Fictional sample data only",
        font=foot_font,
        fill="#94A3B8",
    )
    return img


async def synthesize_edge(text: str, out_mp3: Path) -> bool:
    try:
        import edge_tts

        # Clear Indian English female voice
        communicate = edge_tts.Communicate(text, voice="en-IN-NeerjaNeural", rate="+3%")
        await communicate.save(str(out_mp3))
        return out_mp3.exists() and out_mp3.stat().st_size > 1000
    except Exception as exc:
        print(f"edge-tts failed: {exc}")
        return False


def synthesize_say(text: str, out_aiff: Path) -> bool:
    # Fred is a built-in voice that works offline without downloaded assets
    cmd = ["say", "-v", "Fred", "-r", "175", "-o", str(out_aiff), text]
    subprocess.run(cmd, check=True)
    return out_aiff.exists() and out_aiff.stat().st_size > 1000


def audio_duration_seconds(path: Path) -> float:
    # Prefer afinfo on macOS
    try:
        out = subprocess.check_output(["afinfo", str(path)], text=True)
        for line in out.splitlines():
            if "estimated duration" in line:
                return float(line.split(":")[-1].strip().split()[0])
    except Exception:
        pass
    # WAV fallback
    if path.suffix.lower() == ".wav":
        with wave.open(str(path), "rb") as wf:
            return wf.getnframes() / float(wf.getframerate())
    return 8.0


def convert_to_wav(src: Path, dst: Path) -> None:
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [ffmpeg, "-y", "-i", str(src), "-ac", "1", "-ar", "44100", str(dst)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def concat_wavs(paths: list[Path], out_path: Path) -> float:
    """Simple PCM wav concatenation; all inputs must share format."""
    frames = []
    params = None
    for p in paths:
        with wave.open(str(p), "rb") as wf:
            if params is None:
                params = wf.getparams()
            frames.append(wf.readframes(wf.getnframes()))
    assert params is not None
    with wave.open(str(out_path), "wb") as out:
        out.setparams(params)
        for f in frames:
            out.writeframes(f)
    with wave.open(str(out_path), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


async def build():
    ASSETS.mkdir(parents=True, exist_ok=True)
    slide_images = []
    wav_parts = []
    durations = []

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for idx, slide in enumerate(SLIDES, start=1):
            print(f"Slide {idx}/{len(SLIDES)}: {slide['title']}")
            img = make_slide(slide)
            img_path = ASSETS / f"slide_{idx:02d}.png"
            img.save(img_path)
            slide_images.append(img_path)

            raw = tmp_path / f"narration_{idx:02d}.mp3"
            aiff = tmp_path / f"narration_{idx:02d}.aiff"
            wav = tmp_path / f"narration_{idx:02d}.wav"

            ok = await synthesize_edge(slide["narration"], raw)
            src = raw if ok else None
            if not ok:
                print("  Falling back to macOS say (Fred)")
                synthesize_say(slide["narration"], aiff)
                src = aiff

            convert_to_wav(src, wav)
            dur = audio_duration_seconds(wav)
            # short pause between slides
            dur = max(dur + 0.35, 5.0)
            durations.append(dur)
            wav_parts.append(wav)
            print(f"  narration ~{dur:.1f}s")

        # Build full audio with short silence pads already baked via duration hold
        full_wav = tmp_path / "full.wav"
        # Re-write parts with trailing silence to match durations
        padded = []
        for wav, dur in zip(wav_parts, durations):
            with wave.open(str(wav), "rb") as wf:
                rate = wf.getframerate()
                channels = wf.getnchannels()
                sampwidth = wf.getsampwidth()
                data = wf.readframes(wf.getnframes())
                current = wf.getnframes() / float(rate)
            need = max(0.0, dur - current)
            silence = b"\x00" * int(need * rate) * channels * sampwidth
            out_p = tmp_path / f"pad_{wav.name}"
            with wave.open(str(out_p), "wb") as out:
                out.setnchannels(channels)
                out.setsampwidth(sampwidth)
                out.setframerate(rate)
                out.writeframes(data + silence)
            padded.append(out_p)

        total_audio = concat_wavs(padded, full_wav)
        print(f"Total audio duration: {total_audio:.1f}s")

        # Write video frames
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        writer = imageio.get_writer(
            str(OUT),
            fps=FPS,
            codec="libx264",
            quality=8,
            macro_block_size=1,
            ffmpeg_log_level="error",
        )

        try:
            for img_path, dur in zip(slide_images, durations):
                frame = imageio.imread(img_path)
                n_frames = max(1, int(math.ceil(dur * FPS)))
                for _ in range(n_frames):
                    writer.append_data(frame)
        finally:
            writer.close()

        # Mux audio + video
        muxed = ROOT / "Sara-Leave-Agent-Demo-2min.mp4"
        tmp_video = tmp_path / "video_only.mp4"
        # imageio already wrote OUT; move then remux
        if OUT.exists():
            OUT.replace(tmp_video)

        cmd = [
            ffmpeg,
            "-y",
            "-i",
            str(tmp_video),
            "-i",
            str(full_wav),
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-shortest",
            str(muxed),
        ]
        subprocess.run(cmd, check=True)
        print(f"Wrote {muxed}")
        return muxed


if __name__ == "__main__":
    path = asyncio.run(build())
    print(path)
