"""Draws the Windows icon from the phone icon's shapes (res/drawable/ic_fg.xml)."""
import cairocffi as c, math, os
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); N = 512
sf = c.ImageSurface(c.FORMAT_ARGB32, N, N); x = c.Context(sf); r = 104
for a, b, s in ((N - r, r, -90), (N - r, N - r, 0), (r, N - r, 90), (r, r, 180)): x.arc(a, b, r, math.radians(s), math.radians(s + 90))
x.close_path(); x.set_source_rgb(0x16 / 255, 0x21 / 255, 0x3A / 255); x.fill()
k = N / 68; x.scale(k, k); x.translate(-20, -20)
for col, p in (('FFC72C', '33,29 75,29 75,51 33,57'), ('4FA3E0', '33,61 51,58.4 47,79 33,79'), ('FFFFFF', '55,57.8 75,55 75,79 51,79')):
    x.set_source_rgb(*[int(col[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    [x.line_to(*map(float, q.split(','))) for q in p.split()]; x.close_path(); x.fill()
sf.write_to_png(here + '/icon.png'); Image.open(here + '/icon.png').save(here + '/icon.ico', sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
