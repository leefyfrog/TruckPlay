"""Packs a folder for the setup (crates/installer): python3 tools/setup-files.py <folder> <out>

One zlib stream: how many bytes its files have in all (u64), how many files (u32), then each: its name's length (u32),
its name, its length (u64), its bytes. Numbers little-endian.
"""
import struct
import sys
import zlib
from pathlib import Path

root, out = Path(sys.argv[1]), Path(sys.argv[2])
files = sorted(path for path in root.rglob("*") if path.is_file())
pack = zlib.compressobj(9)
with out.open("wb") as to:
    to.write(pack.compress(struct.pack("<QI", sum(path.stat().st_size for path in files), len(files))))
    for path in files:
        name, data = path.relative_to(root).as_posix().encode(), path.read_bytes()
        to.write(pack.compress(struct.pack("<I", len(name)) + name + struct.pack("<Q", len(data)) + data))
    to.write(pack.flush())
print(len(files), "files,", out.stat().st_size, "bytes")
