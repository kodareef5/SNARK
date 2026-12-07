"""Separate rigid castings at the measured joints and close their cuts inside the scan."""
import argparse
import sys
from pathlib import Path

import numpy as np
from scipy.sparse.csgraph import connected_components

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from casting_ends import Enclosure, Interior
from shells import neighbors
from standing_surface import close_sections
from surface_charts import islands


def casting_labels(f, owners, bones, plate):
    a, b, graph = neighbors(f)
    labels = owners.copy()
    eye = np.eye(len(bones), dtype='f4')
    for _ in range(4):
        votes = graph @ eye[labels]
        reassign = (votes.max(1) > .62) & (plate < 0)
        labels[reassign] = votes[reassign].argmax(1)
    for _ in range(3):
        regions = islands(len(f), a, b, labels)
        votes = graph @ eye[labels]
        for region in np.flatnonzero(np.bincount(regions) < 10):
            ids = np.flatnonzero(regions == region)
            score = votes[ids].sum(0)
            score[labels[ids[0]]] = 0
            if score.max() > 0 and plate[ids[0]] < 0:
                labels[ids] = score.argmax()
    for i in np.unique(plate[plate >= 0]):
        labels[plate == i] = list(bones).index(f'plate_{i:02d}')
    return labels


def cast(scratch):
    high = np.load(scratch / 'high.npz')
    low = dict(np.load(scratch / 'exterior.npz'))
    bones = high['bones']
    faces, pp = low['tri'], low['points']
    plate, source = low['face_plate'], low['face_source']
    labels = casting_labels(faces, high['face_owner'][source], bones, plate)
    body = high['tri'][high['face_plate'] < 0]
    sculpt = high['scan']
    assembly = high['assembly_pose']
    print('Closing the cut ends in', len(np.unique(labels)), 'castings', flush=True)
    model = close_sections(pp, low['normals'], faces, labels, low['uv'], low['flank'], pp, bones, assembly,
                           Interior(sculpt, body), Enclosure(sculpt, body), oriented_rims=True)
    extra = len(model['tri'])-len(faces)
    model['face_pad'] = np.r_[low['face_pad'], np.zeros(extra, bool)]
    model['face_plate'] = np.r_[plate, np.full(extra, -1, 'i2')]
    model['face_source'] = np.r_[source, np.full(extra, -1, 'i4')]
    m = assembly[model['joints'][:, 0]]
    model['survey_points'] = (np.einsum('nij,nj->ni', m[:, :, :3], model['points']) + m[:, :, 3]).astype('f4')
    if len(model['tri']) > 32000:
        raise ValueError(f'{len(model["tri"])} triangles exceed the L0 budget')
    for folder in (scratch, HERE):
        np.savez_compressed(folder / 'low0.npz', **model)
    print(len(faces), 'exterior faces and', extra, 'recessed closure faces', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch', type=Path)
    cast(parser.parse_args().scratch)
