"""Packs the Himalaya of the closing scene into two small images. Run once; the results are committed.

  pip install rasterio numpy pillow scipy
  python scripts/compile-terrain.py <folder with the two Copernicus GLO-30 tiles>

Tiles: https://copernicus-dem-30m.s3.amazonaws.com/ (Copernicus_DSM_COG_10_N28_00_E083_00_DEM and ..._E084_00_DEM)

The terrain is resampled into the wedge seen by the camera. Heights are split into a small exact base and an
8-bit remainder, so the large image can be compressed like a photograph without steps in the ridges.
"""
import json, sys
from pathlib import Path
import numpy as np
import rasterio
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

LAT, LON, AZIMUTH = 28.300, 83.835, 17.0          # camera, looking up the Modi valley to Machapuchare
WIDTH, ROWS, DEPTH = 1024, 1024, 41000.0          # samples across, samples away, metres away
NEAR, SPREAD = 1600.0, 0.66                       # half width of the wedge in metres: NEAR + SPREAD * z
BASE = 192                                        # the exact base is BASE x BASE

folder, out = Path(sys.argv[1]), Path(__file__).parent.parent / "public" / "images"
dem = np.hstack([rasterio.open(next(folder.glob(f"*{tile}*.tif"))).read(1) for tile in ("E083", "E084")]).astype(np.float32)

v, u = np.mgrid[0:ROWS, 0:WIDTH]
z = v / (ROWS - 1) * DEPTH
x = (u / (WIDTH - 1) * 2 - 1) * (NEAR + SPREAD * z)
turn = np.radians(AZIMUTH)
east, north = x * np.cos(turn) + z * np.sin(turn), z * np.cos(turn) - x * np.sin(turn)
lat = LAT + north / 110850.0
lon = LON + east / (111320.0 * np.cos(np.radians(LAT)))
height = map_coordinates(dem, [(29 - lat) * 3600, (lon - 83) * 3600], order=3, mode="nearest")

smooth = gaussian_filter(height, 2.5)
grid = np.linspace(0, ROWS - 1, BASE)
base = np.round(map_coordinates(smooth, np.meshgrid(grid, grid, indexing="ij"), order=1)).astype(int)
spots = np.linspace(0, BASE - 1, ROWS)
back = map_coordinates(base.astype(float), np.meshgrid(spots, spots, indexing="ij"), order=1)
rest = height - back
low, high = np.floor(rest.min()), np.ceil(rest.max())
Image.fromarray(np.dstack([base >> 8, base & 255, np.zeros_like(base)]).astype(np.uint8)).save(out / "himalaya-base.png", optimize=True)
image = Image.fromarray(np.round((rest - low) / (high - low) * 255).astype(np.uint8))
image.save(out / "himalaya-detail.webp", quality=99, method=6)
again = np.asarray(Image.open(out / "himalaya-detail.webp").convert("L")).astype(float) / 255 * (high - low) + low + back
print(json.dumps({"low": low, "high": high, "ground": float(height[0, WIDTH // 2]), "error_m": float(np.abs(again - height).mean()),
                  "bytes": [(out / f"himalaya-{n}").stat().st_size for n in ("base.png", "detail.webp")]}))
