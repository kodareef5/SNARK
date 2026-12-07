"""Use the art toolkit's Bun triangle queries for plate motion and the concealed socket pads."""
import json
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np


class MotionQueries:
    def __init__(self):
        self.worker = subprocess.Popen(['bun', str(Path(__file__).with_name('motion_worker.ts'))],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.serial = 0

    def command(self, args, *buffers):
        header = json.dumps(args, separators=(',', ':'), allow_nan=False).encode()
        stream = self.worker.stdin
        stream.write(struct.pack('<I', len(header)))
        stream.write(header)
        for buf in buffers:
            stream.write(memoryview(buf).cast('B'))
        stream.flush()

    def receive(self, size, dtype):
        count = int(size)*np.dtype(dtype).itemsize
        b = self.worker.stdout.read(count)
        if len(b) != count:
            raise RuntimeError('The Bun clearance worker stopped before returning its result')
        return np.frombuffer(b, dtype=dtype)

    def __del__(self):
        if hasattr(self, 'worker'):
            self.worker.stdin.close()
            self.worker.wait()
            self.worker.stdout.close()


class Mesh:
    def __init__(self, queries, points, faces):
        if not len(faces):
            raise ValueError('Clearance checks need a nonempty mesh')
        ids, local = np.unique(faces, return_inverse=True)
        self.points = np.ascontiguousarray(points[ids], dtype='<f8')
        self.posed = None
        self.queries = queries
        self.id = queries.serial
        queries.serial += 1
        faces = np.ascontiguousarray(local, dtype='<i4').reshape(-1,3)
        self.faces = faces
        queries.command(['new', self.id, self.points.size, faces.size], self.points, faces)

    def __del__(self):
        if hasattr(self, 'id') and not sys.is_finalizing() and self.queries.worker.poll() is None:
            self.queries.command(['release', self.id])

    def pose(self, matrix):
        self.queries.command(['pose', self.id, np.asarray(matrix).ravel().tolist()])

    def deform(self, points):
        self.posed = np.ascontiguousarray(points, dtype='<f8')
        self.queries.command(['deform', self.id, self.posed.size], self.posed)

    def inside(self, point, up):
        self.queries.command(['inside', self.id, point.tolist(), up.tolist()])
        return bool(self.queries.receive(1, 'u1')[0])

    def depth(self, points, up, reach=1.):
        points = np.ascontiguousarray(points, dtype='<f8')
        self.queries.command(['depth', self.id, len(points), up.tolist(), reach], points)
        result = self.queries.receive(len(points), '<f8')
        if not np.isfinite(result).all():
            raise ValueError('A rim ray missed the surrounding armour')
        return result

    def distance(self, other, limit=100.):
        self.queries.command(['distance', self.id, other.id, float(limit) if np.isfinite(limit) else None])
        return self.queries.receive(1, '<f8')[0]

    def series(self, other, poses, limits):
        poses = np.ascontiguousarray(poses, dtype='<f8')
        limits = np.ascontiguousarray(limits, dtype='<f8')
        self.queries.command(['series', self.id, other.id, len(poses)], poses, limits)
        return self.queries.receive(len(poses), '<f8')

    def start_grid(self, low, step, dims):
        self.queries.command(['grid', self.id, low.tolist(), step, dims.tolist()])

    def include_pose(self):
        self.queries.command(['step', self.id])

    def finish_grid(self, dims):
        self.queries.command(['finish', self.id])
        n = np.prod(dims)
        return (self.queries.receive(n, 'u1').reshape(dims), self.queries.receive(n, 'u1').reshape(dims),
                self.queries.receive(dims[2]*dims[0], '<f8').reshape(dims[2], dims[0]))
