"""Crops the Blender renders, writes compressed WebP files to public/gifts
and the stacking anchors to src/gifts.json.   python3 art/export.py"""
import json, os
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
R = os.path.join(HERE, "renders")
OUT = os.path.join(ROOT, "public", "gifts")
os.makedirs(OUT, exist_ok=True)
m = json.load(open(os.path.join(R, "manifest.json")))


def crop_save(src, dst, threshold=6, pad=3):
    im = Image.open(os.path.join(R, src)).convert("RGBA")
    a = im.getchannel("A").point(lambda v: 255 if v > threshold else 0)
    x0, y0, x1, y1 = a.getbbox()
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(im.width, x1 + pad), min(im.height, y1 + pad)
    im.crop((x0, y0, x1, y1)).save(os.path.join(OUT, dst), "WEBP", quality=88, method=6, alpha_quality=90)
    return [x0, y0, x1 - x0, y1 - y0]


out = {"pxPerUnit": m["frame"]["pxPerUnit"], "gifts": []}
for name, g in m["gifts"].items():
    entry = {"id": name, "size": g["size"], "bottom": g["bottom"], "top": g["top"], "footprint": g["footprint"]}
    for v in ("bow", "flat"):
        entry[v] = {"src": f"gifts/{name}-{v}.webp", "crop": crop_save(f"{name}-{v}.png", f"{name}-{v}.webp")}
    out["gifts"].append(entry)
p = m["plinths"]["plinth-green"]
out["plinth"] = {"src": "gifts/plinth.webp", "top": p["top"], "radius": p["radius"],
                 "crop": crop_save("plinth-green.png", "plinth.webp", threshold=10, pad=0)}
json.dump(out, open(os.path.join(ROOT, "src", "gifts.json"), "w"), indent=1)
total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
print(f"{len(os.listdir(OUT))} files, {total/1024:.0f} KB")
