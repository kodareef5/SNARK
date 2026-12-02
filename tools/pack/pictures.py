"""Encode and read one picture mip with Pillow. The caller measures the reconstructed BC blocks."""
import io
import struct
import sys
from PIL import Image


def avif(image, quality):
    out = io.BytesIO()
    image.save(out, "AVIF", quality=quality, speed=6, max_threads=2,
               subsampling="4:0:0" if image.mode == "L" else "4:4:4")
    return out.getvalue()


def pixels(data, alpha, side, normal):
    image = Image.open(io.BytesIO(data))
    if image.size != (side * (2 if normal else 1), side):
        raise ValueError("Wrong AVIF dimensions")
    if normal:
        grey = image.getchannel("R") if image.mode == "RGB" else image.convert("L")
        empty = Image.new("L", (side, side))
        return Image.merge("RGBA", (grey.crop((0, 0, side, side)),
                                    grey.crop((side, 0, 2 * side, side)), empty, empty))
    image = image.convert("RGBA")
    if alpha:
        grey = Image.open(io.BytesIO(alpha)).convert("L")
        if grey.size != (side, side):
            raise ValueError("Wrong alpha dimensions")
        image.putalpha(grey)
    return image


def main():
    mode, role, size = sys.argv[1:4]
    side = int(size)
    normal = role == "normal"
    data = sys.stdin.buffer.read()
    if mode == "read":
        first, = struct.unpack_from("<I", data)
        image, alpha = data[4:4 + first], data[4 + first:]
    else:
        quality = int(sys.argv[4])
        rgba = Image.frombytes("RGBA", (side, side), data)
        if normal:
            plane = Image.new("L", (side * 2, side))
            plane.paste(rgba.getchannel("R"), (0, 0))
            plane.paste(rgba.getchannel("G"), (side, 0))
        else:
            plane = rgba.convert("RGB")
        image = avif(plane, quality)
        alpha = avif(rgba.getchannel("A"), max(quality, 90)) if sys.argv[5] == "alpha" else b""
        sys.stdout.buffer.write(struct.pack("<II", len(image), len(alpha)) + image + alpha)
    sys.stdout.buffer.write(pixels(image, alpha, side, normal).tobytes())


if __name__ == "__main__":
    main()
