#!/usr/bin/env python3
"""Mux UI screen recording + narration into a ~1.5 minute MP4."""

from __future__ import annotations

import asyncio
import subprocess
from pathlib import Path

import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
WEBM = ASSETS / "ui-capture.webm"
OUT = ROOT / "Sara-Leave-Agent-Demo-Interactive.mp4"

# Spoken over the interactive UI (~90 seconds at +3% rate)
NARRATION = (
    "Welcome to Sara, the Leave Approval A I Agent. "
    "You are watching the same interactive Teams-style demo from the browser. "
    "Purpose: employees apply for leave by chatting, instead of filling long H R forms. "
    "Here, employee Palki Sharma chooses casual leave for the sixteenth and seventeenth of November, "
    "then clicks Send. "
    "Sara understands the leave type and dates, shows employee details, and asks for confirmation. "
    "Palki clicks Yes, submit. "
    "The request is now pending for manager Priya. "
    "We open the Manager view. Priya reviews the leave card, then clicks Approve. "
    "Back in the employee chat, Palki receives the approval notification. "
    "Finally, we open an illustrative Zoho People leave record with approved status. "
    "This demonstration is simulated. No live Teams, Azure, or Zoho connection is used. "
    "Thank you for watching."
)


async def make_narration_mp3(path: Path) -> None:
    import edge_tts

    communicate = edge_tts.Communicate(NARRATION, voice="en-IN-NeerjaNeural", rate="+3%")
    await communicate.save(str(path))


def run(cmd: list[str]) -> None:
    print(">", " ".join(cmd))
    subprocess.run(cmd, check=True)


def media_duration(ffmpeg: str, path: Path) -> float:
    probe = subprocess.run([ffmpeg, "-i", str(path)], capture_output=True, text=True)
    for line in (probe.stderr or "").splitlines():
        if "Duration:" in line:
            part = line.split("Duration:")[1].split(",")[0].strip()
            h, m, s = part.split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return 0.0


def main() -> None:
    if not WEBM.exists():
        raise SystemExit(f"Missing UI capture: {WEBM}")

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    ASSETS.mkdir(parents=True, exist_ok=True)
    mp3 = ASSETS / "ui-narration.mp3"
    wav = ASSETS / "ui-narration.wav"
    video_mp4 = ASSETS / "ui-capture.mp4"

    asyncio.run(make_narration_mp3(mp3))
    run([ffmpeg, "-y", "-i", str(mp3), "-ac", "1", "-ar", "44100", str(wav)])
    run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(WEBM),
            "-an",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "30",
            str(video_mp4),
        ]
    )

    video_dur = media_duration(ffmpeg, video_mp4)
    try:
        info = subprocess.check_output(["afinfo", str(wav)], text=True)
        audio_dur = float(
            [ln for ln in info.splitlines() if "estimated duration" in ln][0]
            .split(":")[-1]
            .strip()
            .split()[0]
        )
    except Exception:
        audio_dur = media_duration(ffmpeg, wav)

    print(f"video={video_dur:.1f}s audio={audio_dur:.1f}s")

    # Keep natural click timing. Only mild speed adjust if far from 1.5 min.
    target = 90.0
    timed_video = ASSETS / "ui-timed.mp4"
    if video_dur <= 0:
        raise SystemExit("Could not read video duration")

    # Prefer keeping clicks natural: clamp speed between 0.85x and 1.25x
    raw_speed = video_dur / target
    speed = min(1.25, max(0.85, raw_speed))
    factor = 1.0 / speed
    print(f"speed={speed:.3f} (setpts factor={factor:.3f})")

    run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(video_mp4),
            "-filter:v",
            f"setpts={factor:.6f}*PTS",
            "-an",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "30",
            str(timed_video),
        ]
    )

    timed_dur = media_duration(ffmpeg, timed_video)
    print(f"timed video={timed_dur:.1f}s")

    # Target ~1.5 minutes. Freeze the last UI frame so narration can finish.
    target = 90.0
    pad_to = max(target, audio_dur + 0.4)
    pad_to = min(95.0, pad_to)
    freeze = max(0.0, pad_to - timed_dur)
    print(f"freeze last frame for {freeze:.1f}s → total {pad_to:.1f}s")

    extended = ASSETS / "ui-extended.mp4"
    if freeze > 0.3:
        run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(timed_video),
                "-vf",
                f"tpad=stop_mode=clone:stop_duration={freeze:.3f}",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-r",
                "30",
                str(extended),
            ]
        )
    else:
        extended = timed_video

    # Pad audio with a touch of silence if needed
    final_audio = ASSETS / "ui-narration-final.wav"
    audio_pad = max(0.0, pad_to - audio_dur)
    if audio_pad > 0.2:
        run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(wav),
                "-af",
                f"apad=pad_dur={audio_pad:.3f}",
                str(final_audio),
            ]
        )
    else:
        final_audio = wav

    run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(extended),
            "-i",
            str(final_audio),
            "-t",
            f"{pad_to:.2f}",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            str(OUT),
        ]
    )
    print("Wrote", OUT, "duration≈", media_duration(ffmpeg, OUT))


if __name__ == "__main__":
    main()
