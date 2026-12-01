from pathlib import Path
import sys
from PIL import Image, ImageDraw
if __name__=="__main__":
    source=Image.open(sys.argv[1]).convert("RGBA")
    dest=Path(__file__).resolve().parent/"static"
    for filename,size in (("icon-192.png",192),("icon-512.png",512),("apple-touch-icon.png",180)):
        tile=Image.new("RGBA",(size,size),"#ffffff")
        mark=source.copy();mark.thumbnail((int(size*.76),int(size*.76)),Image.Resampling.LANCZOS)
        tile.alpha_composite(mark,((size-mark.width)//2,(size-mark.height)//2))
        tile.convert("RGB").save(dest/filename)

    # Windows shortcut: rounded white tile, transparent corners, original mark.
    # Supersampling keeps the rounded silhouette smooth at small icon sizes.
    tile = Image.open(dest/"icon-512.png").convert("RGBA")
    size = tile.width
    scale = 4
    mask = Image.new("L", (size * scale, size * scale), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size * scale - 1, size * scale - 1),
        radius=round(size * scale * .22), fill=255,
    )
    tile.putalpha(mask.resize(tile.size, Image.Resampling.LANCZOS))
    sizes = [(n, n) for n in (16, 24, 32, 48, 64, 128, 256)]
    icon_path = dest/"VOLMAX.ico"
    tile.save(icon_path, sizes=sizes)
    # Fail the package build if any Windows icon frame loses transparency.
    with Image.open(icon_path) as ico:
        assert ico.ico.sizes() == set(sizes)
        for dimensions in sizes:
            frame = ico.ico.getimage(dimensions).convert("RGBA")
            w, h = dimensions
            # Lanczos may leave a tiny alpha halo at 24px (3/255).
            assert max(frame.getpixel(p)[3] for p in ((0, 0), (0, h-1), (w-1, 0), (w-1, h-1))) <= 8
            assert frame.getpixel((dimensions[0]//2, dimensions[1]//2))[3] == 255
