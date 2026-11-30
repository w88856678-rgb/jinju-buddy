"""Pack original-resolution poses for large displays. Run after build-buddy-frames.py.

Usage: python3 scripts/build-buddy-detail.py greeting.mp4 standby.mp4 summary.mp4
Requires FFmpeg, Pillow, NumPy and OpenCV for offline asset preparation.
"""
import argparse
import importlib.util
import json
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

spec = importlib.util.spec_from_file_location("buddy_art", Path(__file__).with_name("build-buddy-frames.py"))
art = importlib.util.module_from_spec(spec)
spec.loader.exec_module(art)
assets = art.ROOT / "assets"
columns, per_page = 6, 24


def decoded(source, count, size, crop=None):
    command = ["ffmpeg", "-v", "error", "-i", str(source)]
    if crop:
        command += ["-vf", crop]
    with subprocess.Popen(command + ["-pix_fmt", "rgb24", "-f", "rawvideo", "-"], stdout=subprocess.PIPE) as video:
        for index in range(count):
            data = video.stdout.read(size[0] * size[1] * 3)
            if len(data) != size[0] * size[1] * 3:
                raise ValueError(f"Missing frame {index} in {source}")
            yield Image.frombytes("RGB", size, data)
        if video.stdout.read(1) or video.wait():
            raise ValueError(f"Unexpected film length in {source}")


@lru_cache(maxsize=2)
def sheet(name):
    return Image.open(assets / name).convert("RGBA")


def tile(image, index, cols, width, height):
    left, top = index % cols * width, index // cols * height
    return image.crop((left, top, left + width, top + height))


def original_cutout(rgb_image, silhouette):
    # Guide the approved matte with the original RGB edges. Keep the source pixels
    # inside the silhouette, including the visor and the gaps around Buddy's arms.
    rgb = np.asarray(rgb_image)
    prior = cv2.resize(np.asarray(silhouette), rgb_image.size, interpolation=cv2.INTER_CUBIC).astype("float32") / 255
    guide = rgb.max(axis=2).astype("float32") / 255
    def mean(array):
        return cv2.blur(array, (7, 7))
    edge, matte = mean(guide), mean(prior)
    slope = (mean(guide * prior) - edge * matte) / (np.maximum(0, mean(guide * guide) - edge * edge) + .0008)
    coverage = np.clip(mean(slope) * guide + mean(matte - slope * edge), 0, 1)
    kernel = np.ones((3, 3), "uint8")
    inside = cv2.erode((prior >= .997).astype("uint8"), kernel).astype(bool)
    outside = cv2.dilate((prior > .01).astype("uint8"), kernel) == 0
    coverage = np.maximum(coverage, guide)
    coverage[inside], coverage[outside] = 1, 0
    alpha = np.rint(coverage * 255).astype("uint8")
    straight = np.clip(np.rint(rgb * (255 / np.maximum(alpha, 1).astype("float32"))[:, :, None]), 0, 255).astype("uint8")
    straight[alpha == 0] = 0
    return Image.fromarray(np.dstack((straight, alpha)))


def greeting_poses(source, positions):
    for index, rgb in enumerate(decoded(source, len(positions), (2048, 512))):
        rgb = art.match_handheld_flower(rgb, index)
        left = positions[index] * 2
        rgb = rgb.crop((left, 64, left + 384, 448))
        old = sheet(f"buddy-hello-{index // 40}.webp")
        matte = tile(old, index % 40, 8, 192, 192).getchannel("A")
        yield art.wear_flower(original_cutout(rgb, matte), "hello", index, positions[index])


def encode_standby_loop(frames):
    # A cached native loop removes per-page downloads during the long standby.
    # The alpha plane must be encoded too, for every stage background.
    with tempfile.TemporaryDirectory(dir=assets) as tmp:
        output = Path(tmp) / "buddy-standby-native-v1.webm"
        command = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pixel_format", "rgba",
                   "-video_size", "432x432", "-framerate", "25", "-i", "-", "-an",
                   "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "14", "-b:v", "0",
                   "-g", "25", "-row-mt", "1", "-threads", "4", "-cpu-used", "4",
                   "-auto-alt-ref", "0", "-metadata:s:v", "alpha_mode=1", str(output)]
        with subprocess.Popen(command, stdin=subprocess.PIPE) as writer:
            for frame in frames:
                writer.stdin.write(frame.tobytes())
                yield frame
            writer.stdin.close()
            if writer.wait():
                raise RuntimeError("Could not encode native standby loop")
        output.replace(assets / output.name)


def pack(name, frames):
    # The 4x quote sheet has already been encoded. Split it without a second lossy pass.
    encoding = {"lossless": True, "method": 4} if name == "film" else {"quality": 94, "method": 4}
    if name in ("play", "summary"):
        encoding = {"quality": 96, "method": 4}
    for index, pose in enumerate(frames):
        slot = index % per_page
        width, height = pose.size
        if slot == 0:
            atlas = Image.new("RGBA", (columns * width, per_page // columns * height))
        atlas.paste(pose, (slot % columns * width, slot // columns * height))
        path = assets / f"buddy-{name}-hd-{index // per_page}.webp"
        if slot == per_page - 1:
            atlas.save(path, **encoding)
        if name == "play" and index == 0:
            pose.save(assets / "buddy-play-hd-poster.webp", quality=96)
    if slot != per_page - 1:
        atlas.crop((0, 0, atlas.width, (slot // columns + 1) * height)).save(path, **encoding)
    if name == "summary":
        pose.save(assets / "buddy-summary-hd-hold.webp", quality=96)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("greeting", "standby", "summary"):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    meta = json.loads((art.ROOT / "buddy-frames.js").read_text().split("export const film = ")[1].strip().removesuffix(";"))
    cv2.setNumThreads(1)
    pack("film", (tile(sheet("buddy-film-4x.webp"), i, 10, 408, 368) for i in range(100)))
    pack("hello", greeting_poses(args.greeting, meta["greeting"]["x"]))
    pack("play", encode_standby_loop(art.standby_poses(args.standby)))
    pack("summary", art.summary_poses(args.summary))
