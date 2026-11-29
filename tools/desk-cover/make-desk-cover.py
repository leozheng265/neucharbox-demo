# The workbench's cover (assets/images/desk_cover.jpg) from the photo of the event's real desk cover
# (opathon-cover-photo.jpg, 1172 x 1011: navy cloth, the same logo block on each edge, facing out).
# The desk (js/custom/layout.js DESK, 3.2 x 2.0 m) is wider than the photo, so the photo is not stretched: its height
# becomes the desk's depth, its left and right edge strips go to the desk's left and right edges, its middle strip
# (the front and back blocks) to the desk's middle, and the rest is the cloth's own flat navy. Every block keeps its
# size and its distance from its edge; nothing is redrawn.
#   uv run --with pillow python -I tools/desk-cover/make-desk-cover.py   (from the demo repo)
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
SRC = HERE / 'opathon-cover-photo.jpg'
OUT = HERE.parent.parent / 'assets' / 'images' / 'desk_cover.jpg'
DESK_W, DESK_D = 3.2, 2.0
NAVY = (36, 42, 104)          # the cloth, as the photo has it everywhere off the blocks
SIDE = 340                    # the left and right strips: the side blocks end at x 290 and start at 875 (+ margin)
MID = (440, 732)              # the middle strip: the front and back blocks, x 458..713 (+ margin)

src = Image.open(SRC).convert('RGB')
w, h = src.size
W = round(h * DESK_W / DESK_D)
assert W >= w, 'the desk is narrower than the photo: crop instead'
out = Image.new('RGB', (W, h), NAVY)
out.paste(src.crop((0, 0, SIDE, h)), (0, 0))
out.paste(src.crop((w - SIDE, 0, w, h)), (W - SIDE, 0))
mid = src.crop((MID[0], 0, MID[1], h))
out.paste(mid, (round(W / 2 - (w / 2 - MID[0])), 0))  # the photo's centre on the desk's centre
OUT.parent.mkdir(parents=True, exist_ok=True)
out.save(OUT, quality=92, optimize=True, progressive=False)
print(f'{OUT.name}: {W} x {h} px, {DESK_W / W * 1000:.2f} mm a pixel, {OUT.stat().st_size // 1024} KB')
