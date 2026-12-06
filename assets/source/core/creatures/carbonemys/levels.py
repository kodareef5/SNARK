"""Build three of the delivery's fitted meshes on the close rig with their native UVs."""
from pathlib import Path

import model
from rig import Source


def build():
    folder = Path(__file__).resolve().parent / 'lods'
    for level, donor in enumerate(('03', '06', '09'), start=1):
        model.build(Source(folder / f'{donor}.glb'), f'carbonemys_body_LOD{level}', f'razorback_{donor}')


if __name__ == '__main__':
    build()
