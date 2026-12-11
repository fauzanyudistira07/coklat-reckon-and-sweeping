from __future__ import annotations

import io
import math
import subprocess
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import AsyncGenerator

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

MEDIA_DIR = Path(__file__).resolve().parent.parent / "media"
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
WIB = timezone(timedelta(hours=7))


def _get_font(size: int = 14) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ):
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except Exception:
                pass
    return ImageFont.load_default()


def render_tactical_frame(
    camera_id: str,
    iff_class: str = "NON_ANGGOTA",
    confidence: float = 0.89,
    lat: float = -6.208742,
    lon: float = 106.845615,
    frame_idx: int = 0,
    width: int = 640,
    height: int = 360,
    event_id: str = "LIVE",
) -> Image.Image:
    """Render a realistic tactical bodycam or aerial drone frame with HUD & AI BBox."""
    is_drone = camera_id.startswith("drone")
    bg_color = (9, 22, 30) if is_drone else (12, 24, 32)
    img = Image.new("RGB", (width, height), bg_color)
    draw = ImageDraw.Draw(img)

    # Simulated urban alley / aerial grid perspective
    if is_drone:
        # Aerial rooftop / street block grid
        offset_x = int(math.sin(frame_idx * 0.08) * 18)
        offset_y = int((frame_idx * 3) % 48)
        for x in range(-48, width + 48, 48):
            draw.line([(x + offset_x, 0), (x + offset_x, height)], fill=(19, 43, 54), width=1)
        for y in range(-48, height + 48, 48):
            draw.line([(0, y + offset_y), (width, y + offset_y)], fill=(19, 43, 54), width=1)

        # Simulated buildings/alleys
        draw.rectangle([70 + offset_x, 55, 220 + offset_x, 165], fill=(15, 34, 45), outline=(35, 59, 70))
        draw.rectangle([380 + offset_x, 80, 560 + offset_x, 220], fill=(15, 34, 45), outline=(35, 59, 70))
        draw.rectangle([160 + offset_x, 210, 320 + offset_x, 320], fill=(16, 38, 50), outline=(35, 59, 70))
        # Road corridor
        draw.rectangle([250 + offset_x, 0, 350 + offset_x, height], fill=(11, 27, 36))
        draw.line([(300 + offset_x, 0), (300 + offset_x, height)], fill=(35, 59, 70), width=2)
    else:
        # First-person bodycam corridor perspective
        horizon_y = int(height * 0.44 + math.sin(frame_idx * 0.25) * 4)
        bob_x = int(math.cos(frame_idx * 0.22) * 5)
        cx = width // 2 + bob_x
        draw.rectangle([0, 0, width, horizon_y], fill=(11, 25, 36))
        draw.rectangle([0, horizon_y, width, height], fill=(14, 29, 39))
        # Perspective alley walls
        draw.polygon([(0, 0), (cx - 110, horizon_y - 25), (cx - 110, horizon_y + 45), (0, height)], fill=(17, 37, 49), outline=(35, 59, 70))
        draw.polygon([(width, 0), (cx + 110, horizon_y - 25), (cx + 110, horizon_y + 45), (width, height)], fill=(17, 37, 49), outline=(35, 59, 70))
        # Distant streetlights
        for sx in (cx - 75, cx + 75):
            draw.ellipse([sx - 4, horizon_y - 30, sx + 4, horizon_y - 22], fill=(184, 242, 29))

    # Moving person silhouette + IFF bounding box
    if iff_class == "NON_ANGGOTA":
        box_color = (229, 107, 93)  # Coral / Red
        label_text = f"NON-ANGGOTA {int(confidence * 100)}%"
    elif iff_class == "AMBIGU":
        box_color = (251, 191, 36)  # Amber
        label_text = f"SEMI_AUTO {int(confidence * 100)}%"
    else:
        box_color = (52, 211, 153)  # Emerald Green
        label_text = f"ANGGOTA IFF {int(confidence * 100)}%"

    px = int(width * 0.48 + math.sin(frame_idx * 0.12) * 32)
    py = int(height * 0.52 + math.cos(frame_idx * 0.1) * 14)
    bw, bh = (40, 52) if is_drone else (54, 108)

    # Thermal/low-light signature silhouette (soft concentric glow)
    draw.ellipse([px - 18, py - bh // 2 + 8, px + 18, py + bh // 2 - 8], fill=(35, 59, 70))
    draw.ellipse([px - 10, py - bh // 2 + 14, px + 10, py + bh // 2 - 14], fill=(110, 138, 152))
    draw.ellipse([px - 6, py - bh // 2 + 10, px + 6, py - bh // 2 + 22], fill=(210, 228, 236))

    # Corner-bracket bounding box
    x1, y1, x2, y2 = px - bw // 2, py - bh // 2, px + bw // 2, py + bh // 2
    c = 10
    for (ax, ay, bx, by) in [
        (x1, y1, x1 + c, y1), (x1, y1, x1, y1 + c),
        (x2, y1, x2 - c, y1), (x2, y1, x2, y1 + c),
        (x1, y2, x1 + c, y2), (x1, y2, x1, y2 - c),
        (x2, y2, x2 - c, y2), (x2, y2, x2, y2 - c),
    ]:
        draw.line([(ax, ay), (bx, by)], fill=box_color, width=2)

    # Subtle horizontal scanlines
    for sy in range(28, height - 26, 4):
        draw.line([(0, sy), (width, sy)], fill=(6, 15, 21), width=1)

    font_sm = _get_font(12)
    font_xs = _get_font(11)

    # Label badge above bbox
    draw.rectangle([x1, max(28, y1 - 20), x1 + 150, max(46, y1 - 2)], fill=box_color)
    draw.text((x1 + 5, max(30, y1 - 18)), label_text, fill=(7, 26, 34), font=font_xs)

    # Crosshair center
    cx, cy = width // 2, height // 2
    draw.line([(cx - 12, cy), (cx + 12, cy)], fill=(56, 189, 248), width=1)
    draw.line([(cx, cy - 12), (cx, cy + 12)], fill=(56, 189, 248), width=1)

    # Top HUD bar
    draw.rectangle([0, 0, width, 26], fill=(7, 26, 34))
    ts_str = datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S WIB")
    cam_label = f"{camera_id.upper()} | {'DRONE A3 TELEMETRY' if is_drone else 'RECODA 4G BWC'} | {event_id}"
    draw.text((10, 6), cam_label, fill=(184, 242, 29), font=font_sm)
    draw.text((width - 172, 6), ts_str, fill=(247, 250, 251), font=font_xs)

    # Bottom telemetry bar
    draw.rectangle([0, height - 24, width, height], fill=(7, 26, 34))
    draw.ellipse([10, height - 16, 18, height - 8], fill=(229, 107, 93))
    draw.text((24, height - 18), f"REC  LAT {lat:.6f}  LON {lon:.6f}  FRIGATE AI", fill=(147, 169, 180), font=font_xs)

    return img


def _resolve_sample_video(camera_id: str) -> Path | None:
    samples_dir = MEDIA_DIR / "samples"
    mapping = {
        "drone-a3": "drone-corridor-patrol.mp4",
        "agent-01": "bodycam-agent-01.mp4",
        "agent-02": "bodycam-agent-02.mp4",
        "agent-03": "bodycam-agent-03.mp4",
    }
    fname = mapping.get(camera_id.lower(), "drone-corridor-patrol.mp4")
    p = samples_dir / fname
    return p if p.exists() else None


def ensure_snapshot(
    event_id: str,
    camera_id: str,
    iff_class: str,
    confidence: float,
    lat: float,
    lon: float,
) -> Path:
    snap_path = MEDIA_DIR / f"{event_id}.jpg"
    if snap_path.exists():
        return snap_path
    sample = _resolve_sample_video(camera_id)
    if sample is not None:
        try:
            ff = imageio_ffmpeg.get_ffmpeg_exe()
            seek_sec = 4 + (abs(hash(event_id)) % 24)
            subprocess.run(
                [ff, "-y", "-ss", str(seek_sec), "-i", str(sample), "-frames:v", "1", "-q:v", "4", str(snap_path)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=8,
            )
            if snap_path.exists() and snap_path.stat().st_size > 1024:
                return snap_path
        except Exception:
            pass
    img = render_tactical_frame(
        camera_id=camera_id,
        iff_class=iff_class,
        confidence=confidence,
        lat=lat,
        lon=lon,
        frame_idx=abs(hash(event_id)) % 40,
        event_id=event_id.upper(),
    )
    img.save(snap_path, format="JPEG", quality=88)
    return snap_path


def ensure_clip_mp4(
    event_id: str,
    camera_id: str,
    iff_class: str,
    confidence: float,
    lat: float,
    lon: float,
) -> Path:
    clip_path = MEDIA_DIR / f"{event_id}.mp4"
    if clip_path.exists() and clip_path.stat().st_size > 1024:
        return clip_path

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    sample = _resolve_sample_video(camera_id)
    if sample is not None:
        try:
            seek_sec = 3 + (abs(hash(event_id)) % 20)
            subprocess.run(
                [ffmpeg_exe, "-y", "-ss", str(seek_sec), "-t", "4", "-i", str(sample), "-c", "copy", "-movflags", "+faststart", str(clip_path)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=12,
            )
            if clip_path.exists() and clip_path.stat().st_size > 1024:
                return clip_path
        except Exception:
            pass
    width, height, fps, total_frames = 640, 360, 10, 30

    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{width}x{height}",
        "-r", str(fps),
        "-i", "-",
        "-an",
        "-vcodec", "libx264",
        "-pix_fmt", "yuv420p",
        "-preset", "ultrafast",
        "-movflags", "+faststart",
        str(clip_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    assert proc.stdin is not None
    seed_offset = abs(hash(event_id)) % 50
    for idx in range(total_frames):
        frame = render_tactical_frame(
            camera_id=camera_id,
            iff_class=iff_class,
            confidence=confidence,
            lat=lat,
            lon=lon,
            frame_idx=seed_offset + idx,
            width=width,
            height=height,
            event_id=event_id.upper(),
        )
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    proc.wait(timeout=20)
    return clip_path


async def mjpeg_generator(camera_id: str) -> AsyncGenerator[bytes, None]:
    idx = 0
    while True:
        img = render_tactical_frame(
            camera_id=camera_id,
            iff_class="NON_ANGGOTA" if camera_id == "drone-a3" else "ANGGOTA",
            confidence=0.91 if camera_id == "drone-a3" else 0.96,
            frame_idx=idx,
            width=480,
            height=270,
            event_id="LIVE",
        )
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=75)
        jpg = buf.getvalue()
        yield (
            b"--frame\r\n"
            b"Content-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
        )
        idx += 1
        await __import__("asyncio").sleep(0.15)


def ensure_avatar_jpg(person_id: str, initials: str, team_unit: str = "ALPHA") -> Path:
    avatar_path = MEDIA_DIR / f"avatar_{person_id}.jpg"
    if avatar_path.exists() and avatar_path.stat().st_size > 256:
        return avatar_path

    size = 160
    img = Image.new("RGB", (size, size), (10, 30, 39))
    draw = ImageDraw.Draw(img)

    # Tactical subtle vignette & portrait silhouette
    accent = (184, 242, 29) if team_unit == "ALPHA" else ((56, 189, 248) if team_unit == "BRAVO" else (52, 211, 153))
    draw.rectangle([0, 0, size, size], fill=(10, 30, 39))
    draw.rectangle([4, 4, size - 5, size - 5], outline=(35, 59, 70), width=2)
    draw.ellipse([48, 28, 112, 92], fill=(24, 52, 66), outline=accent, width=2)
    draw.pieslice([26, 98, 134, 178], start=180, end=360, fill=(24, 52, 66), outline=accent, width=2)

    font = _get_font(24)
    draw.text((62, 48), initials[:2].upper(), fill=(247, 250, 251), font=font)
    draw.rectangle([0, size - 22, size, size], fill=(7, 26, 34))
    font_sm = _get_font(11)
    draw.text((12, size - 17), f"UNIT {team_unit[:6]}", fill=accent, font=font_sm)
    img.save(avatar_path, format="JPEG", quality=90)
    return avatar_path


def save_uploaded_avatar(person_id: str, raw_bytes: bytes) -> Path:
    avatar_path = MEDIA_DIR / f"avatar_{person_id}.jpg"
    img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    img.thumbnail((320, 320))
    img.save(avatar_path, format="JPEG", quality=90)
    return avatar_path


def save_recorded_target_clip(
    event_id: str,
    webm_bytes: bytes,
    snapshot_bytes: bytes | None = None,
) -> tuple[Path, Path | None]:
    """Persist uploaded browser MediaRecorder WebM clip as faststart H.264 MP4 + snapshot JPG."""
    webm_path = MEDIA_DIR / f"{event_id}.webm"
    mp4_path = MEDIA_DIR / f"{event_id}.mp4"
    snap_path = MEDIA_DIR / f"{event_id}.jpg"

    webm_path.write_bytes(webm_bytes)

    if snapshot_bytes and len(snapshot_bytes) > 128:
        snap_path.write_bytes(snapshot_bytes)

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-i", str(webm_path),
        "-an",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-preset", "ultrafast",
        "-r", "15",
        "-movflags", "+faststart",
        str(mp4_path),
    ]
    res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
    if res.returncode != 0 or not mp4_path.exists() or mp4_path.stat().st_size < 1024:
        # Fallback if browser sent something ffmpeg could not transcode cleanly
        return webm_path, snap_path if snap_path.exists() else None

    if not snap_path.exists():
        # Extract first clear frame from MP4 as thumbnail
        subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-i", str(mp4_path),
                "-frames:v", "1",
                "-q:v", "3",
                str(snap_path),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )

    return mp4_path, snap_path if snap_path.exists() else None

