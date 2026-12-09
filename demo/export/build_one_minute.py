#!/usr/bin/env python3
"""
Build a ~1 minute interactive demo video:
- 10s introductory page + explanation
- UI clicks paced to narration segments
- Trim any silent/plain ending (cut to narration end)
"""

from __future__ import annotations

import asyncio
import json
import subprocess
import wave
from pathlib import Path

import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
OUT = ROOT / "Sara-Leave-Agent-Demo-Interactive.mp4"
RECORD_SCRIPT = ROOT / "record_ui.cjs"
WEBM = ASSETS / "ui-capture.webm"

# Scene-synced narration. Keep language simple.
# Conversation block (intro → full chat reveal) targets ~50 seconds.
SEGMENTS = [
    {
        "key": "intro",
        "target": 10.0,
        "text": (
            "Welcome to Sara, the Leave Approval A I Agent. "
            "Apply for leave by chat in Teams, not long forms. Simulated demo."
        ),
    },
    {
        "key": "employeeBeforeSend",
        "target": 5.0,
        "text": "Palki chooses casual leave for sixteen and seventeen November.",
    },
    {
        "key": "afterSend",
        "target": 12.0,
        "text": (
            "She clicks Send. Watch the Teams chat: Sara understands the request, "
            "shows employee details, and asks for confirmation."
        ),
    },
    {
        "key": "afterConfirm",
        "target": 8.0,
        "text": "Palki clicks Yes, submit. The leave is submitted to manager Priya.",
    },
    {
        "key": "showConversation",
        "target": 10.0,
        "text": (
            "Here is the full Teams conversation. Older messages scroll up, "
            "so you can see the complete chat with Sara."
        ),
    },
    {
        "key": "managerBeforeApprove",
        "target": 6.0,
        "text": "Manager view: Priya reviews the leave, then clicks Approve.",
    },
    {
        "key": "afterApprove",
        "target": 3.0,
        "text": "Approved.",
    },
    {
        "key": "employeeNotify",
        "target": 8.0,
        "text": (
            "Back in Teams chat, Palki receives the approval notification from Sara. "
            "You can see it clearly in the conversation."
        ),
    },
    {
        "key": "zoho",
        "target": 4.0,
        "text": "Illustrative Zoho record: approved. Thank you.",
    },
]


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


def wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


async def synth_segment(text: str, mp3: Path, rate: str = "+8%") -> None:
    import edge_tts

    communicate = edge_tts.Communicate(text, voice="en-IN-NeerjaNeural", rate=rate)
    await communicate.save(str(mp3))


def pad_or_trim_wav(src: Path, dst: Path, target_sec: float) -> None:
    with wave.open(str(src), "rb") as wf:
        rate = wf.getframerate()
        channels = wf.getnchannels()
        width = wf.getsampwidth()
        frames = wf.readframes(wf.getnframes())
        current = wf.getnframes() / float(rate)

    target_frames = int(target_sec * rate)
    current_frames = len(frames) // (channels * width)
    if current_frames < target_frames:
        silence = b"\x00" * (target_frames - current_frames) * channels * width
        frames = frames + silence
    else:
        frames = frames[: target_frames * channels * width]

    with wave.open(str(dst), "wb") as out:
        out.setnchannels(channels)
        out.setsampwidth(width)
        out.setframerate(rate)
        out.writeframes(frames)


async def build_narration(ffmpeg: str) -> dict[str, float]:
    ASSETS.mkdir(parents=True, exist_ok=True)
    part_wavs = []
    scene_seconds = {}

    for i, seg in enumerate(SEGMENTS, start=1):
        mp3 = ASSETS / f"seg_{i:02d}.mp3"
        raw_wav = ASSETS / f"seg_{i:02d}_raw.wav"
        wav = ASSETS / f"seg_{i:02d}.wav"
        rate = "+12%" if seg["key"] == "intro" else "+8%"
        await synth_segment(seg["text"], mp3, rate=rate)
        run([ffmpeg, "-y", "-i", str(mp3), "-ac", "1", "-ar", "44100", str(raw_wav)])
        natural = wav_duration(raw_wav)
        # Never cut speech. Pad with silence to the scene target when needed.
        if seg["key"] == "intro":
            # Keep intro page + explanation at 10 seconds (speech must fit)
            if natural > 10.0:
                raise SystemExit(
                    f"Intro narration is {natural:.2f}s; shorten text to fit 10 seconds."
                )
            hold = 10.0
        else:
            hold = max(seg["target"], natural + 0.25)
        pad_or_trim_wav(raw_wav, wav, hold)
        scene_seconds[seg["key"]] = round(hold, 3)
        part_wavs.append(wav)
        print(f"{seg['key']}: speech={natural:.2f}s hold={hold:.2f}s")

    # Concatenate all segment wavs
    full = ASSETS / "ui-narration.wav"
    params = None
    chunks = []
    for p in part_wavs:
        with wave.open(str(p), "rb") as wf:
            if params is None:
                params = wf.getparams()
            chunks.append(wf.readframes(wf.getnframes()))
    with wave.open(str(full), "wb") as out:
        out.setparams(params)
        for c in chunks:
            out.writeframes(c)

    total = wav_duration(full)
    print(f"Total narration: {total:.2f}s")
    # If a bit over 62s, leave it; final mux will trim to audio end (no silent tail)
    (ASSETS / "scene_seconds.json").write_text(json.dumps(scene_seconds, indent=2))
    return scene_seconds


def record_ui_with_env(scene_seconds: dict[str, float]) -> None:
    import os

    env = os.environ.copy()
    env["SCENE_SECONDS"] = json.dumps(scene_seconds)
    env.setdefault(
        "PLAYWRIGHT_BROWSERS_PATH",
        "/var/folders/v9/rnf4gww145lbqp6h64329vbm0000gq/T/cursor-sandbox-cache/7736abd84cccb33d3d269455ba3c7b4f/playwright",
    )
    print(">", "node", str(RECORD_SCRIPT))
    subprocess.run(["node", str(RECORD_SCRIPT)], check=True, env=env)


def mux(ffmpeg: str) -> None:
    video_mp4 = ASSETS / "ui-capture.mp4"
    wav = ASSETS / "ui-narration.wav"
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

    vdur = media_duration(ffmpeg, video_mp4)
    adur = wav_duration(wav)
    print(f"video={vdur:.2f}s audio={adur:.2f}s")

    # Do NOT globally speed/slow the video — that desyncs post-confirm clicks.
    # Scenes are already wall-clock matched to narration. Only trim to audio end.
    # If video is slightly longer (UI chrome), cut to narration.
    # If video is slightly shorter, freeze last frame until audio ends.
    extended = ASSETS / "ui-extended.mp4"
    freeze = max(0.0, adur - vdur)
    if freeze > 0.15:
        run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(video_mp4),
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
        source = extended
    else:
        source = video_mp4

    run(
        [
            ffmpeg,
            "-y",
            "-i",
            str(source),
            "-i",
            str(wav),
            "-t",
            f"{adur:.3f}",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
            "-movflags",
            "+faststart",
            str(OUT),
        ]
    )
    final_dur = media_duration(ffmpeg, OUT)
    print(f"Wrote {OUT} duration≈{final_dur:.2f}s (no global speed change)")


def main() -> None:
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    scene_seconds = asyncio.run(build_narration(ffmpeg))
    record_ui_with_env(scene_seconds)
    if not WEBM.exists():
        raise SystemExit(f"Missing {WEBM}")
    mux(ffmpeg)


if __name__ == "__main__":
    main()
