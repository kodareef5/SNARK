"""Assemble the offline Tek Parasaur review from the final native renders and film."""
import base64
import json
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageChops

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
DEFAULT_OUTPUT = Path.home() / 'Desktop' / 'SNARK-Tek-Parasaur'
DETAILS = [('crest', 'Crest and bill'), ('optic', 'Optics at night'), ('drive', 'Drive assembly'),
           ('saddle', 'Saddle fit'), ('profile', 'Side profile')]
PHOTOS = [('studio', 'Studio portrait', 'Tek-Parasaur-studio.jpg', 'Portable GLB'),
          ('mounted', 'Mounted in game', 'In-game.jpg', 'Gameplay capture')]
CODECS = [('rgba', 'RGBA fallback', 'Uncompressed pixels'), ('bc', 'Desktop BC', 'BC7 color and BC5 normals'),
          ('astc', 'Mobile ASTC', 'Block-compressed color and normals')]


def film_chapters(movie):
    info = subprocess.run(['ffprobe', '-v', 'error', '-show_chapters', '-show_format',
                           '-of', 'json', str(movie)], check=True, capture_output=True, text=True)
    info = json.loads(info.stdout)
    chapters = [{'title': c['tags']['title'], 'start': float(c['start_time']), 'end': float(c['end_time'])}
                for c in info['chapters']]
    if not chapters or any(c['end'] <= c['start'] for c in chapters):
        raise ValueError(f'{movie} needs titled, seekable chapters')
    if abs(chapters[0]['start']) > .05 or abs(chapters[-1]['end'] - float(info['format']['duration'])) > .12:
        raise ValueError(f'{movie} chapters do not cover the film')
    return chapters


def orbit_bounds(stills):
    top = None
    bottom = 0
    for name in sorted(stills.glob('day-*.png')):
        with Image.open(name) as source:
            image = source.convert('RGB')
            width, height = image.size
            background = Image.new('RGB', image.size, image.getpixel((0, 0)))
            box = ImageChops.difference(image, background).getbbox()
            if not box:
                raise ValueError(f'{name} has no visible model')
            top = min(top, box[1]) if top is not None else box[1]
            bottom = max(bottom, box[3])
    margin = round(height * .035)
    return 0, max(0, top - margin), width, min(height, bottom + margin)


def native_archive(output, prefix):
    files = list(output.glob(f'{prefix}.*.tar.zst'))
    if len(files) != 1:
        raise ValueError(f'{output} needs one {prefix} archive')
    return files[0].name


def assemble(stills, output):
    model = json.loads((stills / 'model.json').read_text())
    if not model['levels'] or not model['regions']:
        raise ValueError('The body needs its native levels and dye regions')
    movie, glb = output / 'motion.mp4', output / 'Tek-Parasaur.glb'
    archive = native_archive(output, 'core-creatures-tek_parasaur')
    base = native_archive(output, 'core-creatures-parasaur')
    if not glb.is_file():
        raise FileNotFoundError(glb)
    chapters = film_chapters(movie)
    angles = [f'{look}-{frame:02}' for look in ('day', 'night', 'paint') for frame in range(48)]
    still_names = [name for name, _ in DETAILS]
    still_names += [f'zone-{i}' for i in range(len(model['regions']))]
    still_names += [f'lod-{i}' for i in range(len(model['levels']))]
    still_names += [f'codec-{name}' for name, _, _ in CODECS]
    for name in angles + still_names:
        if not (stills / f'{name}.png').is_file():
            raise FileNotFoundError(stills / f'{name}.png')
    media = output / 'media'
    media.mkdir(parents=True, exist_ok=True)

    orbit_crop = orbit_bounds(stills)

    def convert(entry):
        name, lossless = entry
        file = media / f'{name}.webp'
        with Image.open(stills / f'{name}.png') as source:
            photo = source.convert('RGB')
            if not lossless:
                photo = photo.crop(orbit_crop)
            photo.save(file.with_suffix('.pending'), 'WEBP', lossless=lossless,
                       quality=75 if lossless else 93, method=4)
        os.replace(file.with_suffix('.pending'), file)

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(convert, [(name, False) for name in angles] + [(name, True) for name in still_names]))
    shutil.copyfile(HERE.parent / 'CREDIT.txt', media / 'credits.txt')
    font = ROOT / 'assets/raw/fonts/barlow'
    shutil.copyfile(font / 'OFL.txt', media / 'font-license.txt')
    details = []
    photos = {}
    for key, title, filename, note in PHOTOS:
        if (output / filename).is_file():
            details.append((key, title, note))
            photos[key] = filename
    data = {'model': model, 'chapters': chapters, 'photos': photos, 'details': details + DETAILS, 'codecs': CODECS,
            'files': {'glb': glb.name, 'native': archive, 'base': base, 'motion': movie.name}}
    html = (HERE / 'library.html').read_text()
    html = html.replace('LOCAL_FONT', base64.b64encode((font / 'latin.woff2').read_bytes()).decode())
    html = html.replace('LIBRARY_DATA', json.dumps(data, separators=(',', ':')).replace('<', r'\u003c'))
    page = output / 'library.html'
    page.with_suffix('.pending').write_text(html)
    os.replace(page.with_suffix('.pending'), page)
    return page


if __name__ == '__main__':
    out = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT_OUTPUT
    print(assemble(ROOT / 'var/tek/stills', out))
