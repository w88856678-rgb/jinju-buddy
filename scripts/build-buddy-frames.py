"""Build transparent frames for both 25 fps performances in the original stage coordinates.

Usage: python3 scripts/build-buddy-frames.py greeting.mp4 play.mp4 [--quote-source DIR]
       python3 scripts/build-buddy-frames.py --summary-only summary.mp4
For the quote action, DIR contains the original, unbadged buddy-film WebPs
(public/assets at release 9be10fa).
Requires FFmpeg, Pillow, NumPy and OpenCV. Coordinates below are measured in native 512 x 128 LED pixels.
"""
import argparse
import json
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1] / "public"
CELL = 216
COLUMNS = 10
PAGE = 80
FPS = 25

@lru_cache(maxsize=1)
def flower_art():
    root = Path(__file__).resolve().parent / "buddy-art"
    return (json.loads((root / "chest-flower.json").read_text()),
            Image.open(root / "chest-flower.png").convert("RGBA"))

@lru_cache(maxsize=1)
def return_art():
    root = Path(__file__).resolve().parent / "buddy-art"
    return (json.loads((root / "return-flower.json").read_text()),
            Image.open(root / "return-flower.webp").convert("RGBA"))


def return_placement(index):
    track, _ = return_art()
    slot = index - track["firstFrame"]
    if 0 <= slot < len(track["placements"]):
        return track["placements"][slot]


def match_handheld_flower(frame, index):
    # Registered native patches from the approved mascot's handheld flower.
    # Their write mask includes the exposed plate at the former petal edges.
    placement = return_placement(index)
    if placement is None:
        return frame
    track, atlas = return_art()
    x, y, _ = placement
    slot = index - track["firstFrame"]
    width, height = track["cell"]
    left, top = slot % track["columns"] * width, slot // track["columns"] * height
    patch = atlas.crop((left, top, left + width, top + height))
    if frame.size == (1024, 256):
        patch = patch.resize((width // 2, height // 2), Image.Resampling.BOX)
        x, y = x // 2, y // 2
    elif frame.size != (2048, 512):
        raise ValueError("Expected the native or half-size greeting plate")
    frame.paste(patch.convert("RGB"), (x, y), patch.getchannel("A"))
    return frame


def write_greeting_movie(source, target, count, source_size=(2048, 512)):
    # The standalone source URL also serves the corrected prop. Leave a supplied
    # camera original intact and replace the published file only after both codecs finish.
    if Path(source).resolve() == target.resolve():
        return
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        out = Path(tmp) / "greeting.mp4"
        scale = [] if source_size == (2048, 512) else ["-vf", "scale=2048:512:flags=lanczos"]
        decode = ["ffmpeg", "-v", "error", "-i", str(source), *scale, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
        encode = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size",
                  "2048x512", "-framerate", str(FPS), "-i", "-", "-an", "-c:v", "libx264", "-preset",
                  "fast", "-crf", "12", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)]
        with subprocess.Popen(decode, stdout=subprocess.PIPE) as raw, subprocess.Popen(encode, stdin=subprocess.PIPE) as video:
            for index in range(count):
                data = raw.stdout.read(2048 * 512 * 3)
                if len(data) != 2048 * 512 * 3:
                    raise ValueError(f"Missing greeting frame {index}")
                if return_placement(index) is not None:
                    data = match_handheld_flower(Image.frombytes("RGB", (2048, 512), data), index).tobytes()
                video.stdin.write(data)
            video.stdin.close()
            if raw.stdout.read(1) or raw.wait() or video.wait():
                raise RuntimeError("Could not export the corrected greeting")
        out.replace(target)


def wear_flower(frame, motion, index, crop_left=None):
    # The stamp for each source pose follows the sweater and includes hand occlusion.
    # Composite it before packing so playback needs only its original draw call.
    meta, atlas = flower_art()
    track = meta["motions"][motion]
    position = track["positions"][index]
    if position is None:
        return frame
    slot = track["first"] + index
    cell = meta["cell"]
    sx = slot % meta["columns"] * cell
    sy = slot // meta["columns"] * cell
    scale = frame.width / track["width"]
    size = round(cell * scale / 2)
    x, y = position
    if motion == "hello" and crop_left is not None:
        placement = return_placement(index)
        if placement is not None:
            x += placement[2] - crop_left  # Keep the brooch in stage coordinates as the prop widens its crop.
    x, y = round(x * scale), round(y * scale)
    stamp = atlas.crop((sx, sy, sx + cell, sy + cell)).resize((size, size), Image.Resampling.LANCZOS)
    patch = frame.crop((x, y, x + size, y + size))
    rgb = Image.composite(stamp.convert("RGB"), patch.convert("RGB"), stamp.getchannel("A"))
    rgb.putalpha(patch.getchannel("A"))
    frame.paste(rgb, (x, y))
    return frame

def native_frames(path, count, width, height, left, top):
    command = ["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"crop={width}:{height}:{left}:{top}",
               "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as video:
        for index in range(count):
            data = video.stdout.read(width * height * 3)
            if len(data) != width * height * 3:
                raise ValueError(f"Missing frame {index} in {path}")
            yield Image.frombytes("RGB", (width, height), data)
        if video.stdout.read(1) or video.wait():
            raise ValueError(f"Unexpected length or decode error in {path}")


def cutout(im):
    # Identify the black filming plate at camera resolution. When the flower
    # touches the visor, background pixels can become a closed island for one frame.
    rgb = np.asarray(im)
    value = rgb.max(axis=2)
    kernel = np.ones((3, 3), np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats((value <= 32).astype(np.uint8), connectivity=8)
    black = value <= 5
    core = cv2.erode(black.astype(np.uint8), kernel).astype(bool)
    black_count = np.bincount(labels[black], minlength=count)
    has_core = np.bincount(labels[core], minlength=count) > 0
    area = stats[:, cv2.CC_STAT_AREA]
    plate = (area >= 18) & has_core & (black_count >= area * .33)
    border = np.concatenate((labels[0], labels[-1], labels[:, 0], labels[:, -1]))
    plate[border] = True
    plate[0] = False  # Non-dark pixels use label zero, even at a crop boundary.
    solid = (~plate[labels]).astype(np.uint8)
    inside = cv2.erode(solid, kernel).astype(bool)
    rim = cv2.dilate(solid, kernel).astype(bool)
    # Only estimate partial coverage in the one-pixel rim. A genuinely dark
    # visor or shaded petal inside the silhouette retains its original opacity.
    neighbor = np.maximum(cv2.dilate(value, np.ones((5, 5), np.uint8)), 40)
    cover = np.minimum(1, value.astype(np.float32) / neighbor)
    cover[inside] = 1
    cover[~rim | ((solid == 0) & black)] = 0
    alpha = np.rint(cover * 255).astype(np.uint8)
    # Recover straight RGB from the black plate, then restore a little native
    # luma detail inside the subject. Limit the adjustment to avoid edge halos.
    straight = rgb.astype(np.float32) / np.maximum(cover[:, :, None], 1 / 255)
    luma = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    detail = luma - cv2.GaussianBlur(luma, (0, 0), .95)
    detail = np.clip(detail * .62, -8, 8)
    detail[(np.abs(detail) < 1) | ~inside] = 0
    straight = np.rint(straight + detail[:, :, None]).clip(0, 255).astype(np.uint8)
    straight[alpha == 0] = 0
    return Image.fromarray(np.dstack((straight, alpha)))


def standby_poses(path):
    for index, frame in enumerate(native_frames(path, 453, 432, 432, 0, 16)):
        yield wear_flower(cutout(frame), "play", index)


def summary_poses(path):
    for frame in native_frames(path, 125, 448, 400, 16, 64):
        yield cutout(frame)


def pack_standby(poses):
    for index, native in enumerate(poses):
        frame = native.resize((CELL, CELL), Image.Resampling.LANCZOS)
        slot = index % PAGE
        if slot == 0:
            rows = (min(PAGE, 453 - index) + COLUMNS - 1) // COLUMNS
            sheet = Image.new("RGBA", (COLUMNS * CELL, rows * CELL))
        sheet.paste(frame, (slot % COLUMNS * CELL, slot // COLUMNS * CELL))
        if index == 0:
            frame.save(ROOT / "assets/buddy-play-poster.webp", quality=95)
        if slot == PAGE - 1 or index == 452:
            sheet.save(ROOT / f"assets/buddy-play-{index//PAGE}.webp", quality=91, method=4)


def greeting_cutout(im):
    r, g, b = im.split()
    bright = ImageChops.lighter(ImageChops.lighter(r, g), b)
    edges = bright.point(lambda p: 255 if p > 38 else 0)
    ImageDraw.floodfill(edges, (0, 0), 128)
    # The black plate also shows through closed gaps between flower, arms and
    # body. Keep shaded visor pixels; only remove islands with a solid black core.
    core = bright.point(lambda v: 255 if v < 6 else 0).filter(ImageFilter.MinFilter(3))
    while True:
        seeds = ImageChops.darker(core, edges.point(lambda v: 255 if v == 0 else 0))
        box = seeds.getbbox()
        if not box:
            break
        x = next(i for i in range(box[0], box[2]) if seeds.getpixel((i, box[1])))
        ImageDraw.floodfill(edges, (x, box[1]), 64)
        component = edges.point(lambda v: 255 if v == 64 else 0)
        hist = bright.histogram(component)
        is_plate = sum(hist) >= 24 and sum(hist[:6]) >= sum(hist) * .4
        edges.paste(128 if is_plate else 255, mask=component)
    hard = edges.point(lambda v: 0 if v == 128 else 255)
    # Limit decontamination to the silhouette, including motion-blurred edges.
    core_alpha = hard.filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(.55))
    rim = hard.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(.65))
    coverage = bright.point(lambda v: min(255, round(v * 255 / 100)))
    alpha = ImageChops.lighter(core_alpha, ImageChops.multiply(rim, coverage))
    return Image.merge("RGBa", (r, g, b, alpha)).convert("RGBA")


def pack_greeting(path, count):
    # The LED master is sampled at 2x, like the idle actor. Preserve the measured
    # horizontal position of each frame as Buddy crosses the 4:1 stage.
    scale, width, height = 2, 1024, 256
    cell, top, columns, per_page = 192, 32, 8, 40
    positions = []
    cmd = ["ffmpeg", "-v", "error", "-i", path, "-vf", f"scale={width}:{height}:flags=area",
           "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as process:
        for index in range(count):
            raw = process.stdout.read(width * height * 3)
            if len(raw) != width * height * 3:
                raise ValueError("Missing greeting frame " + str(index))
            im = match_handheld_flower(Image.frombytes("RGB", (width, height), raw), index)
            red, green, blue = im.split()
            bright = ImageChops.lighter(ImageChops.lighter(red, green), blue)
            bounds = bright.point(lambda v: 255 if v >= 16 else 0).getbbox()
            left = max(0, bounds[0] - 4)
            if bounds[2] > left + cell - 3 or bounds[1] < top + 2 or bounds[3] > top + cell - 2:
                raise ValueError(f"Greeting pose outside its cell at frame {index}")
            positions.append(left)
            tile = greeting_cutout(im.crop((left, top, left + cell, top + cell)))
            tile = wear_flower(tile, "hello", index, left)
            slot = index % per_page
            if slot == 0:
                rows = (min(per_page, count - index) + columns - 1) // columns
                page = Image.new("RGBA", (columns * cell, rows * cell))
            page.paste(tile, ((slot % columns) * cell, (slot // columns) * cell))
            if slot == per_page - 1 or index == count - 1:
                page.save(ROOT / f"assets/buddy-hello-{index // per_page}.webp", quality=89, method=4)
        if process.wait():
            raise RuntimeError("Could not decode greeting")
    return dict(scale=scale, cell=cell, top=top, columns=columns, perPage=per_page, version="return-flower-1", x=positions)


def pack_summary(source):
    # Keep the original 25 fps and stage registration, including the flower on the sweater.
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=width,height,r_frame_rate,nb_frames", "-of", "json", source
    ]))["streams"][0]
    if (info["width"], info["height"], info["r_frame_rate"], info["nb_frames"]) != (2048, 512, "25/1", "125"):
        raise ValueError("Expected the 125-frame 2048 x 512 summary master")
    width, height = 224, 200
    count = int(info["nb_frames"])
    sheet = Image.new("RGBA", (COLUMNS * width, ((count + COLUMNS - 1) // COLUMNS) * height))
    for index, native in enumerate(summary_poses(source)):
        frame = native.resize((width, height), Image.Resampling.LANCZOS)
        sheet.paste(frame, (index % COLUMNS * width, index // COLUMNS * height))
    sheet.save(ROOT / "assets/buddy-summary.webp", quality=93, method=4)
    frame.save(ROOT / "assets/buddy-summary-hold.webp", quality=94, method=4)


def pack_quote(source):
    target = ROOT / "assets"
    if source.resolve() == target.resolve():
        raise ValueError("Use the clean source sheets in a separate directory")
    for scale in (1, 2, 4):
        name = f"buddy-film-{scale}x.webp"
        sheet = Image.open(source / name).convert("RGBA")
        width, height = sheet.width // 10, sheet.height // 10
        for index in range(100):
            x, y = index % 10 * width, index // 10 * height
            pose = sheet.crop((x, y, x + width, y + height))
            sheet.paste(wear_flower(pose, "film", index), (x, y))
        sheet.save(target / name, quality=91, method=4)
    poster = "buddy-film-poster.webp"
    still = Image.open(source / poster).convert("RGBA")
    wear_flower(still, "film", 0).save(target / poster, quality=94, method=4)


def build(wave, play):
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=nb_frames,r_frame_rate,width,height", "-of", "json", wave
    ]))["streams"][0]
    if info["r_frame_rate"] != "25/1" or info["width"] != info["height"] * 4:
        raise ValueError("Expected the original 4:1, 25 fps greeting")
    original = ROOT / "assets/buddy-greeting.mp4"
    write_greeting_movie(wave, original, int(info["nb_frames"]), (info["width"], info["height"]))
    greeting = pack_greeting(wave, int(info["nb_frames"]))
    pack_standby(standby_poses(play))
    metadata = dict(frameMs=1000//FPS, cell=CELL, columns=COLUMNS, perPage=PAGE,
                    playFrames=453, waveFrames=len(greeting["x"]), greeting=greeting)
    (ROOT / "buddy-frames.js").write_text(
        "// Generated by scripts/build-buddy-frames.py from the two approved films.\n"
        + "export const film = " + json.dumps(metadata, separators=(", ", ": ")) + ";\n"
    )

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wave", nargs="?")
    parser.add_argument("play", nargs="?")
    parser.add_argument("--quote-source", type=Path, help="Directory with the original quote sheets and poster")
    parser.add_argument("--summary-only", type=Path, help="Build only the summary performance from its original film")
    args = parser.parse_args()
    if args.summary_only and not (args.wave or args.play or args.quote_source):
        pack_summary(args.summary_only)
    elif args.wave and args.play and not args.summary_only:
        if args.quote_source:
            pack_quote(args.quote_source)
        build(args.wave, args.play)
    else:
        parser.error("Supply greeting.mp4 and play.mp4, or --summary-only summary.mp4")
