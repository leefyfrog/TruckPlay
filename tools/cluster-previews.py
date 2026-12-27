"""The cluster themes' pictures for the page's preview screen (ui/public/cluster-themes), from the cluster's own drawing:

    mkdir -p /tmp/themes
    THEMES_RAW=/tmp/themes cargo test --release -p truckplay-cluster theme_previews -- --ignored
    python3 tools/cluster-previews.py /tmp/themes ui/public/cluster-themes
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

SIZE = (640, 240)
FRAME = SIZE[0] * SIZE[1] * 4
# As `theme_previews` draws them: 30 of the sweep, 16 of driving off, 10 of a notification (the 6th all the way out).
DURATIONS = [50] * 30 + [60] * 15 + [500] + [60] * 5 + [2200] + [60] * 4


def make(raw: Path, out: Path) -> None:
    data = raw.read_bytes()
    frames = [Image.frombytes("RGBA", SIZE, data[at : at + FRAME]).convert("RGB") for at in range(0, len(data), FRAME)]
    assert len(frames) == len(DURATIONS), (raw, len(frames))
    name = raw.name.removesuffix(".raw")
    frames[0].save(out / f"{name}.webp", save_all=True, append_images=frames[1:], duration=DURATIONS, loop=1, quality=68, method=6)
    frames[51].save(out / f"{name}.still.webp", quality=86, method=6)


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as pool:
        list(pool.map(make, sorted(source.glob("*.raw")), [target] * 99))
