"""Compose a constant-rate film with at most two scenes open and optional local music."""

import datetime as dt
import json
import subprocess
import threading
from collections.abc import Generator, Iterator
from contextlib import closing, contextmanager, suppress
from functools import cache
from itertools import cycle
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

from . import video
from .contracts import Locale, VideoCut, VideoMusic, YearVideoIn, YearVideoSceneOut
from .errors import AppError

FPS = 25
INTRO_FRAMES = 3 * FPS
INTRO_TITLES = {"es": "Nuestro año", "en": "Our year", "pt": "O nosso ano"}
END_FADE = 12
HALF_DISSOLVE = 5
MATTE = "#33283e"
# Vite serves public/ in development and copies it into dist/ for the container.
MUSIC_DIR = Path("frontend/dist/music")
if not MUSIC_DIR.is_dir():
    MUSIC_DIR = Path("frontend/public/music")

# Start/end scale and total travel as fractions of the frame, mirrored in montage.ts.
Move = tuple[float, float, float, float]
PHOTO_MOVES: tuple[Move, ...] = (
    (0.96, 1, 0, 0),
    (0.94, 0.94, 0.06, 0),
    (1, 0.96, 0, 0),
    (0.94, 0.94, 0, -0.06),
    (0.94, 0.94, -0.06, 0),
    (0.94, 0.94, 0, 0.06),
)
MONTHS = {
    "es": "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre",
    "en": "January February March April May June July August September October November December",
    "pt": "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro",
}
Size = tuple[int, int]
Frames = Generator[Image.Image, None, None]


def frame_count(count: int, cut: VideoCut, *, intro: bool = False) -> int:
    """Keep in step with admin/yearVideo/montage.ts."""
    seconds = count * 3 if cut == "highlights" or count <= 40 else max(120, count * 2)
    return seconds * FPS + (INTRO_FRAMES if intro and count else 0)


def dimensions(resolution: int) -> Size:
    return resolution * 16 // 9, resolution


def date_text(day: dt.date, locale: Locale) -> str:
    month = MONTHS[locale].split()[day.month - 1]
    separator = " " if locale == "en" else " de "
    return separator.join((str(day.day), month, str(day.year)))


@cache
def font(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype("DejaVuSans-Bold.ttf", size)


def wrap(text: str, face: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines = []
    while text:
        end = len(text)
        while end > 1 and face.getlength(text[:end]) > width:
            end -= 1
        if end < len(text) and text[end] != " ":
            boundary = text.rfind(" ", 0, end)
            if boundary > 0:
                end = boundary
        lines.append(text[:end].strip())
        text = text[end:].lstrip()
    return lines


class Caption:
    """A separate, stationary layer: the two titles never dissolve into one another."""

    def __init__(self, scene: YearVideoSceneOut, options: YearVideoIn, size: Size) -> None:
        width, height = size
        # Leave room for the full 120-character title even with wide, unbreakable words.
        long_title = len(scene.title) > 88
        title = font(round(width * (0.035 if long_title else 0.041)))
        small = font(round(width * 0.030))
        margin = round(width * 0.05)
        lines = wrap(scene.title, title, width - 2 * margin)
        step = round(width * (0.041 if long_title else 0.05))
        block = step * len(lines) + (round(width * 0.045) if options.dates else 0)
        card = scene.cover is None
        self.layer = Image.new("RGBA", (width, block + 3 * margin), (15, 9, 23, 0))
        if not card:
            mask = Image.new("L", self.layer.size, 163)
            shade = Image.linear_gradient("L").point(lambda v: max(0, v - 51) * 0.8)
            mask.paste(shade.resize((width, 2 * margin)))
            self.layer.putalpha(mask)
        self.top = (height - block) // 2 - 2 * margin if card else height - self.layer.height
        draw = ImageDraw.Draw(self.layer)
        x, y = (width // 2 if card else margin), 2 * margin
        anchor = "mt" if card else "lt"
        for line in lines:
            draw.text((x, y), line, "white", title, anchor=anchor)
            y += step
        if options.dates:
            draw.text((x, y + step // 8), date_text(scene.date, options.locale), "white", small, anchor=anchor)

    def over(self, image: Image.Image, opacity: float = 1) -> Image.Image:
        result = image.copy()
        mask = self.layer.getchannel("A")
        if opacity < 1:
            mask = mask.point(lambda v: v * opacity)
        result.paste(self.layer, (0, self.top), mask)
        return result


def display_image(folder: Path) -> Image.Image:
    try:
        with Image.open(folder / "display.webp", formats=["WEBP"]) as source:
            return source.convert("RGBA")
    except (OSError, ValueError):
        raise AppError("year_video_media") from None


def backdrop(picture: Image.Image, size: Size) -> Image.Image:
    """Blur an enlarged cover once per scene, including the poster behind a moving clip."""
    small = ImageOps.fit(picture, (160, 90), Image.Resampling.BILINEAR, bleed=0.1)
    base = Image.new("RGB", small.size, MATTE)
    base.paste(small, mask=small)
    blurred = base.filter(ImageFilter.GaussianBlur(8))
    saturated = ImageEnhance.Color(blurred).enhance(1.25)
    return ImageEnhance.Brightness(saturated).enhance(0.8).resize(size, Image.Resampling.BILINEAR)


def opening(
    media_dir: Path, scenes: list[YearVideoSceneOut], options: YearVideoIn, black: Image.Image
) -> Frames:
    """Bookend the title with the first and last processed covers of this cut, never the clips."""
    width, height = black.size
    covers = [scene.cover.id for scene in scenes if scene.cover]
    if len(covers) > 1:
        covers = [covers[0], covers[-1]]
    card = ImageOps.colorize(Image.linear_gradient("L").resize(black.size), "#392644", "#7a344e")
    single = len(covers) == 1
    side = round(width * (0.30 if single else 0.21))
    rim = round(width * 0.01)
    for i, cover_id in enumerate(covers):
        picture = display_image(media_dir / str(cover_id))
        if not i:
            card = Image.blend(card, backdrop(picture, black.size), 0.30)
        photo = ImageOps.fit(picture, (side, side), Image.Resampling.LANCZOS)
        paper = Image.new("RGBA", (side + 2 * rim, side + 5 * rim), "#fff8ec")
        paper.paste(photo, (rim, rim), photo)
        print_photo = paper.rotate(-6 if single or i else 6, Image.Resampling.BICUBIC, expand=True)
        center = 0.72 if single else (0.84 if i else 0.16)
        x, y = round(center * width - print_photo.width / 2), (height - print_photo.height) // 2
        shadow = Image.new("L", black.size)
        shadow.paste(print_photo.getchannel("A"), (x, y + rim))
        card.paste((24, 12, 32), mask=shadow.filter(ImageFilter.GaussianBlur(rim)).point(lambda v: v * 0.35))
        card.paste(print_photo, (x, y), print_photo)

    draw = ImageDraw.Draw(card)
    x = round(width * (0.29 if single else 0.5))
    gold = "#ffcf8a"
    y = round(height * 0.27)
    for sign in (-1, 1):
        draw.line((x + sign * width * 0.04, y, x + sign * width * 0.10, y), gold, max(1, round(width * 0.002)))
    draw.text((x, y), "\N{BLACK HEART SUIT}", gold, font(round(width * 0.05)), anchor="mm")
    draw.text((x, height * 0.41), INTRO_TITLES[options.locale], "#fff8ec", font(round(width * 0.046)), anchor="mm")
    draw.text((x, height * 0.62), str(options.year), "#fff8ec", font(round(width * 0.13)), anchor="mm")
    for remaining in range(INTRO_FRAMES, 0, -1):
        if options.fades and remaining < END_FADE:
            yield Image.blend(black, card, remaining / END_FADE)
        else:
            yield card


def stills(picture: Image.Image, background: Image.Image, length: int, move: Move | None) -> Frames:
    photo = ImageOps.contain(picture, background.size, Image.Resampling.LANCZOS)
    start, end, dx, dy = move or (1, 1, 0, 0)
    scaled = photo
    frame = None
    for i in range(length):
        if move or frame is None:
            t = i / (length - 1)
            progress = t * t * (3 - 2 * t)
            scale = start + (end - start) * progress
            size = (max(1, round(photo.width * scale)), max(1, round(photo.height * scale)))
            if scaled.size != size:
                scaled = photo.resize(size, Image.Resampling.BILINEAR)
            offset = (
                round((background.width - scaled.width) / 2 + background.width * dx * (progress - 0.5)),
                round((background.height - scaled.height) / 2 + background.height * dy * (progress - 0.5)),
            )
            frame = background.copy()
            frame.paste(scaled, offset, scaled)
        yield frame


def soundtrack(music: VideoMusic | None, seconds: int) -> list[str]:
    if music is None:
        return ["-map", "0:v:0", "-an"]
    # The only audio input is the selected bundled track. Reset timestamps across MP3 loops.
    return [
        "-stream_loop", "-1", "-i", str(MUSIC_DIR / f"{music}.mp3"),
        "-map", "0:v:0", "-map", "1:a:0", "-t", str(seconds),
        "-af", f"asetpts=N/SR/TB,afade=t=in:d=0.4,afade=t=out:st={seconds - 1}:d=1",
        "-c:a", "aac", "-b:a", video.AUDIO_BITRATE,
    ]


class Renderer:
    """One worker-thread render. Cancellation also interrupts a blocked pipe read or write."""

    def __init__(self) -> None:
        self.done = 0
        self.finalizing = False
        self.no_space = False
        self.stopped = threading.Event()
        self.lock = threading.Lock()
        self.processes: set[subprocess.Popen[bytes]] = set()

    def stop(self) -> None:
        self.stopped.set()
        with self.lock:
            for process in self.processes:
                process.kill()

    @contextmanager
    def process(
        self, args: list[str], *, write: bool = False, probe: bool = False
    ) -> Iterator[subprocess.Popen[bytes]]:
        command = [video.tool("ffprobe")] if probe else [
            video.tool("ffmpeg"), "-nostdin", "-filter_threads", "1",
        ]
        with self.lock:
            if self.stopped.is_set():
                raise AppError("year_video_failed")
            process = subprocess.Popen(
                [*video.lower_priority(), *command, "-v", "error", *args],
                stdin=subprocess.PIPE if write else subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT if write else subprocess.DEVNULL,
            )
            self.processes.add(process)
        reader = None
        try:
            if write:
                reader = threading.Thread(target=self.progress, args=(process,), daemon=True)
                reader.start()
            yield process
        finally:
            with self.lock:
                self.processes.remove(process)
                if process.poll() is None:
                    process.kill()
            process.wait()
            if reader:
                reader.join()
            if process.stdin:
                with suppress(BrokenPipeError):
                    process.stdin.close()
            if process.stdout:
                process.stdout.close()

    def clip(self, source: Path, background: Image.Image, length: int) -> Frames:
        width, height = background.size
        filters = (
            f"fps={FPS}:start_time=0:eof_action=pass,"
            f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"format=rgba,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black@0"
        )
        with self.process([
            "-xerror", "-threads", "1", "-i", str(source), "-map", "0:v:0",
            "-vf", filters, "-frames:v", str(length), "-threads:v", "1", "-pix_fmt", "rgba",
            "-f", "rawvideo", "pipe:1",
        ]) as process:
            assert process.stdout is not None
            previous = None
            frame_size = width * height * 4
            for i in range(length):
                data = process.stdout.read(frame_size)
                if not data or i == length - 1:
                    if process.wait() != 0:
                        raise AppError("year_video_media")
                if data:
                    if len(data) != frame_size:
                        raise AppError("year_video_media")
                    layer = Image.frombytes("RGBA", background.size, data)
                    previous = background.copy()
                    previous.paste(layer, mask=layer)
                if previous is None:
                    raise AppError("year_video_media")
                yield previous

    def pictures(
        self, media_dir: Path, scene: YearVideoSceneOut, size: Size, length: int, moves: Iterator[Move] | None
    ) -> Frames:
        cover = scene.cover
        if cover is None:
            card = Image.new("RGB", size, MATTE)
            for _ in range(length):
                yield card
            return
        folder = media_dir / str(cover.id)
        picture = display_image(folder)
        background = backdrop(picture, size)
        if cover.kind == "video":
            yield from self.clip(folder / "video.mp4", background, length)
        else:
            yield from stills(picture, background, length, next(moves) if moves else None)

    def frames(
        self, media_dir: Path, scenes: list[YearVideoSceneOut], options: YearVideoIn
    ) -> Frames:
        size = dimensions(options.resolution)
        count = len(scenes)
        total = frame_count(count, options.cut)
        half = HALF_DISSOLVE if options.fades else 0
        moves = cycle(PHOTO_MOVES) if options.motion else None
        black = Image.new("RGB", size)
        if options.intro and scenes:
            yield from opening(media_dir, scenes, options, black)
        previous = current = None
        old_caption = None
        try:
            for i, scene in enumerate(scenes):
                start, end = i * total // count, (i + 1) * total // count
                lead, tail = half if i else 0, half if i + 1 < count else 0
                current = self.pictures(media_dir, scene, size, end - start + lead + tail, moves)
                caption = Caption(scene, options, size)
                # Each neighbour supplies five extra frames, inside the existing running time.
                if previous is not None and old_caption is not None:
                    for offset in range(-lead, lead):
                        frame = Image.blend(next(previous), next(current), (offset + half) / (2 * half))
                        label = old_caption if offset < 0 else caption
                        yield label.over(frame, abs(offset) / half)
                    previous.close()
                last = None
                for at in range(start + lead, end - tail):
                    image = next(current)
                    if image is not last:
                        labelled = caption.over(image)
                        last = image
                    distance = min(at, total - 1 - at)
                    if options.fades and distance < END_FADE:
                        yield Image.blend(black, labelled, distance / END_FADE)
                    else:
                        yield labelled
                previous, old_caption = current, caption
        finally:
            if current is not None:
                current.close()
            if previous is not None:
                previous.close()

    def progress(self, process: subprocess.Popen[bytes]) -> None:
        assert process.stdout is not None
        for line in process.stdout:
            if b"No space left on device" in line:
                self.no_space = True
            key, _, value = line.strip().partition(b"=")
            if key == b"frame" and value.strip().isdigit():
                self.done = int(value)

    def render(
        self, media_dir: Path, scenes: list[YearVideoSceneOut], options: YearVideoIn, target: Path
    ) -> None:
        width, height = dimensions(options.resolution)
        total = frame_count(len(scenes), options.cut, intro=options.intro)
        partial = target.with_suffix(".partial")
        video.tool("ffprobe")
        timer = threading.Timer(max(video.MIN_CONVERSION_SECONDS, total / FPS * video.CONVERSION_FACTOR), self.stop)
        timer.start()
        try:
            with self.process([
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}",
                "-r", str(FPS), "-i", "pipe:0", *soundtrack(options.music, total // FPS), "-sn", "-dn",
                "-map_metadata", "-1", "-map_chapters", "-1", "-c:v", "libx264",
                "-threads", "2", "-preset", "veryfast", "-crf", str(video.CRF),
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-progress", "pipe:1",
                "-f", "mp4", str(partial),
            ], write=True) as process:
                assert process.stdin is not None
                last = None
                with closing(self.frames(media_dir, scenes, options)) as frames:
                    for frame in frames:
                        if frame is not last:
                            data = frame.tobytes()
                            last = frame
                        process.stdin.write(data)
                process.stdin.close()
                if process.wait() != 0:
                    raise AppError("year_video_failed")
            self.finalizing = True
            with self.process(["-show_streams", "-of", "json", str(partial)], probe=True) as probe:
                output, _ = probe.communicate(timeout=video.PROBE_TIMEOUT)
                if probe.returncode != 0:
                    raise AppError("year_video_failed")
                verify(output, (width, height), total, music=options.music is not None)
            if not self.stopped.is_set():
                video.publish(partial, target)
            else:
                raise AppError("year_video_failed")
        except (AppError, BrokenPipeError):
            if self.no_space:
                raise AppError("year_video_space") from None
            raise
        finally:
            timer.cancel()
            partial.unlink(missing_ok=True)


def verify(report: bytes, size: Size, total: int, *, music: bool = False) -> None:
    streams = json.loads(report).get("streams", [])
    if len(streams) != (2 if music else 1):
        raise AppError("year_video_failed")
    if music:
        audio = streams[1]
        duration = video.number(audio.get("duration"))
        if (
            audio.get("codec_type") != "audio" or audio.get("codec_name") != "aac"
            or duration is None or abs(duration * FPS - total) > 1
        ):
            raise AppError("year_video_failed")
    stream = streams[0]
    if (
        stream.get("codec_name") != "h264" or stream.get("pix_fmt") != "yuv420p"
        or (stream.get("width"), stream.get("height")) != size
        or video.rate(stream.get("avg_frame_rate")) != FPS
        or int(stream.get("nb_frames", 0)) != total
        or abs(float(stream.get("duration", 0)) * FPS - total) > 1
    ):
        raise AppError("year_video_failed")
