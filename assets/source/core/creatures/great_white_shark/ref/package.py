"""Assemble the offline shark review from native renders, the GLB and the local WebGL ride."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED
from PIL import Image

HERE = Path(__file__).resolve().parent
ASSET = HERE.parent
ROOT = ASSET.parents[4]
TITLES = {
    'swim_idle': 'Glide', 'swim': 'Cruise', 'swim_sprint': 'Sprint', 'swim_turn': 'Banked turn',
    'swim_ascend': 'Climb', 'swim_descend': 'Dive', 'attack': 'Bite', 'flinch': 'Hit reaction',
    'swim_surge': 'Surge', 'jump': 'Breach', 'fall': 'Airborne',
    'land_swim': 'Water entry', 'land': 'Beach landing', 'idle': 'Beached',
    'torpor_in': 'Lose balance', 'torpor_idle': 'Unconscious',
    'torpor_eat': 'Taming meal', 'torpor_out_swim': 'Recover', 'death': 'Death',
}


def run(*args):
    subprocess.run(args, check=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def film(renders, model, target):
    clips = {clip['name']: clip for clip in model['clips']}
    if set(TITLES) != set(clips):
        raise ValueError('Each native take needs a chapter.')
    with TemporaryDirectory() as temp:
        scratch = Path(temp)
        frames = 0
        meta = [';FFMETADATA1']
        parts = []
        for index, (name, title) in enumerate(TITLES.items()):
            c = clips[name]
            copies = 2 if c['loop'] and c['frames'] < 78 else 1
            tail = 0 if c['loop'] else 11
            length = copies * c['frames'] + tail
            chapter = scratch / f'{index:02d}.mp4'
            text = f"drawtext=font=DejaVu Sans:text='{title}':fontcolor=white:fontsize=22:x=18:y=h-th-21"
            vf = f"tpad=stop_mode=clone:stop={tail},drawbox=x=0:y=ih-58:w=iw:h=58:color=0x0b242ae8:t=fill,{text}"
            run('ffmpeg', '-v', 'error', '-y', '-stream_loop', str(copies-1), '-i', str(renders / f'{name}.mp4'),
                '-vf', vf, '-frames:v', str(length), '-an', '-c:v', 'libx264', '-threads', '2',
                '-crf', '18', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', str(chapter))
            parts.append("file '" + chapter.name + "'")
            meta += ['[CHAPTER]', 'TIMEBASE=1/30', f'START={frames}', f'END={frames+length}', f'title={title}']
            frames += length
        concat, metadata = scratch / 'shots.txt', scratch / 'titles.txt'
        concat.write_text('\n'.join(parts) + '\n')
        metadata.write_text('\n'.join(meta) + '\n')
        run('ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(concat), '-i', str(metadata),
            '-map', '0:v', '-map_metadata', '1', '-map_chapters', '1', '-c:v', 'copy', '-movflags', '+faststart', str(target))


def package(renders, rides, models, archive, out):
    out.mkdir(parents=True, exist_ok=True)
    media = out / 'media'
    media.mkdir(exist_ok=True)
    model = json.loads((renders / 'review.json').read_text())
    model['rides'] = {name: json.loads((rides / name / 'ride.json').read_text()) for name in ('tek', 'marine')}
    manifest = json.loads((ROOT / 'distribution/release.json').read_text())
    entry = next(a for a in manifest['art']['files'] if a['name'] == 'core-creatures-great_white_shark')
    if archive.name != entry['file'] or digest(archive) != entry['sha256']:
        raise ValueError('The game art must match the release manifest.')
    comparison = json.loads((renders / 'comparison.json').read_text())
    if comparison['current'] != model['nativeSha256'] or comparison['before'] == comparison['current']:
        raise ValueError('Regenerate the profile comparison from the current shield and the previous saddle.')
    model['archive'] = archive.name
    files = []
    def copy(source, name):
        dest = out / name
        shutil.copyfile(source, dest)
        files.append(dest)
    for name in TITLES:
        copy(renders / f'{name}.mp4', f'media/{name}.mp4')
    copy(renders / 'armor-bank.mp4', 'media/armor-bank.mp4')
    native = ['armor-quarter', 'armor-profile', 'armor-keel', 'armor-tail', 'armor-fins', 'armor-before',
              'paint', 'bridle', 'jaw', 'tek-cockpit', 'tek-emitters', 'codec-bc', 'codec-astc', 'codec-rgba']
    native += [f'{mesh}-{index:02d}' for mesh in ('body', 'saddle', 'tek') for index in range(32)]
    native += [f'level-{i}' for i in range(len(model['body']))]
    def still(source, name):
        target = media / f'{name}.webp'
        with Image.open(source) as image:
            image.convert('RGB').save(target, 'WEBP', quality=93, method=4)
        files.append(target)
    for name in native:
        still(renders / f'{name}.png', name)
    for name in model['rides']:
        ride = rides / name
        for view in ['profile', 'controls', 'rider-view', *[f'orbit-{i:02d}' for i in range(24)]]:
            still(ride / f'{view}.png', f'{name}-{view}')
        mounted = media / f'{name}-ride.mp4'
        run('ffmpeg', '-v', 'error', '-y', '-i', str(ride / 'ride.webm'), '-an', '-vf',
            'fps=24,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-threads', '3',
            '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(mounted))
        files.append(mounted)
    for name in ('Great-White-Shark.glb', 'Great-White-Tek-Saddle.glb'):
        copy(models / name, name)
    copy(ASSET / 'CREDIT.txt', 'CREDIT.txt')
    copy(archive, archive.name)
    reel = out / 'Great-White-Shark-motion.mp4'
    film(renders, model, reel)
    files.append(reel)
    html = out / 'library.html'
    html.write_text((HERE / 'library.html').read_text().replace('__SHARK_REVIEW_DATA__', json.dumps(model, separators=(',', ':'))))
    files.append(html)
    readme = out / 'README.txt'
    readme.write_text(f"""SNARK — Great white Tek armor

Open library.html in a web browser. If you downloaded the review ZIP, extract it first.
Armor opens on the new shield in three-quarter view. Compare profiles to wipe between
the previous saddle and revised plates at the same scale and swim frame. Armored turn
shows the moving fin and tail guards. Ride has the two mounted game recordings, the
hands and boots, and the driving camera. Motion has the native shark actions.
Materials compares the distance meshes and three texture formats served by the game.

The two GLBs each embed the body, chosen saddle, materials, skeleton and actions.
Great-White-Shark-motion.mp4 is the chaptered reel. The review page also lets you
pause and step each action one frame at a time.

The single game art upload for the public art release is
{archive.name}
SHA-256 {entry['sha256']}

The private branch is creatures/great-white-tek-saddle. Its content and runtime changes
are required to use the new creature. The marine saddle unlocks at level 40 at a smithy. The Tek
saddle is a level-95 upgrade at the Tek workstation. Learn its engram and put
Element shards in the shark’s inventory to fire a plasma bolt with secondary attack. An unconscious wild shark tames on prime or raw meat.
Hold W and aim to swim, Shift to sprint, Space to rise, primary attack to bite
and E to mount or dismount. The shark breathes underwater. Its rider needs air.

Original art and license are in CREDIT.txt.
""")
    files.append(readme)
    review = out.parent / f'{out.name}-Review.zip'
    stage = review.with_suffix('.partial')
    with ZipFile(stage, 'w', compression=ZIP_DEFLATED, compresslevel=3) as z:
        for path in sorted(files):
            z.write(path, path.relative_to(out))
    stage.replace(review)
    with ZipFile(review) as z:
        if z.testzip() or len(z.namelist()) != len(files):
            raise ValueError('The review ZIP failed verification.')
    print(review, len(files), 'files', review.stat().st_size, 'bytes')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    for arg in ('renders', 'rides', 'models', 'archive', 'out'):
        cli.add_argument(arg, type=Path)
    package(**vars(cli.parse_args()))
