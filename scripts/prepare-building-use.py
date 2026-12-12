"""Join OSM building tags to exact metre-quantized street outlines in the central 12 km."""

# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.3.2"]
# ///
import collections
import gzip
import hashlib
import json
import math
import re
import sys
from pathlib import Path

import osmium

source = Path(sys.argv[1])
assert (
    hashlib.file_digest(source.open("rb"), "sha256").hexdigest()
    == "81e69e480c753e8cd253b09015b13707e09eb61ed24dac7b66ec1bf0f991ea2c"
)
root = Path(__file__).resolve().parents[1] / "public/assets/streets-v1"
index = json.loads((root / "index.json").read_bytes())
size = index["size"]
m = math.pi / 180 * 6371000
east = m * math.cos(math.radians(30.7))


def signature(vertices):
    # Preserve edge adjacency, independent of the winding and start node.
    return frozenset(
        tuple(sorted((vertices[i - 1], v))) for i, v in enumerate(vertices)
    )


def category(tags):
    use = tags["building"]
    if use in ("apartments", "residential", "dormitory"):
        return "r"
    if use in ("house", "bungalow", "terrace", "detached"):
        return "h"
    if use == "retail" or tags.get("shop") == "mall":
        return "m"
    if use in ("commercial", "office", "hotel"):
        return "o"
    if use in ("roof", "carport", "shed", "warehouse", "industrial"):
        return "s"
    return "-"


matches = {}
for way in osmium.FileProcessor(source).with_locations():
    if not isinstance(way, osmium.osm.Way) or "building" not in way.tags:
        continue
    if not way.is_closed() or len(way.nodes) < 4:
        continue
    if not (103.98 < way.nodes[0].lon < 104.15 and 30.58 < way.nodes[0].lat < 30.74):
        continue
    key = signature([
        (round((n.lon - 104) * east), round((30.7 - n.lat) * m))
        for n in list(way.nodes)[:-1]
    ])
    # Ignore ambiguous outlines. The upstream numeric height parser omits e.g. 约60米.
    height = re.fullmatch(r"约(\d{1,3})米", way.tags.get("height", ""))
    matches[key] = None if key in matches else (
        category(way.tags), int(height[1]) if height else 0, way.id
    )

result = {}
counts = collections.Counter()
for key, (offset, length) in index["tiles"].items():
    i, j = map(int, key.split(","))
    if not (0 <= i < 10 and -1 <= j < 9):
        continue
    with (root / f"{i // 8}_{j // 8}.pack").open("rb") as file:
        file.seek(offset)
        rows = json.loads(gzip.decompress(file.read(length)))
    uses, heights = [], {}
    for kind, _, attr, rings in rows:
        if kind != "b":
            continue
        ring = rings[0]
        outline = signature([
            (x + i * size, z + j * size) for x, z in zip(ring[::2], ring[1::2])
        ])
        use, h, osm_id = matches.get(outline) or ("-", 0, 0)
        if attr[1] == 0 and 1 <= h < 650:
            heights[len(uses)] = h
            print(key, len(uses), osm_id, h)
        uses.append(use)
        counts[use] += 1
    result[key] = ["".join(uses), heights]

payload = json.dumps(result, separators=(",", ":")).encode()
(root / "building-use.gzdata").write_bytes(gzip.compress(payload, mtime=0))
print(counts)
