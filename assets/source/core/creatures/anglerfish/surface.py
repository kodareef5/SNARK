"""Measure radial sections and follow the facial surface from the shoulder to the lips."""

import io
import json

import numpy as np
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra


class Sculpt:
    def __init__(self, path):
        blob = path.read_bytes()
        end = 20 + int.from_bytes(blob[12:16], 'little')
        doc = json.loads(blob[20:end])
        prim = doc['meshes'][0]['primitives'][0]

        def array(index, dtype, width):
            acc = doc['accessors'][index]
            view = doc['bufferViews'][acc['bufferView']]
            pos = end + 8 + view.get('byteOffset', 0) + acc.get('byteOffset', 0)
            return np.frombuffer(blob, dtype, acc['count'] * width, pos).reshape(-1, width)

        xyz = array(prim['attributes']['POSITION'], '<f4', 3)
        uv = array(prim['attributes']['TEXCOORD_0'], '<f4', 2)
        view = doc['bufferViews'][doc['images'][0]['bufferView']]
        start = end + 8 + view['byteOffset']
        im = np.asarray(Image.open(io.BytesIO(blob[start:start + view['byteLength']])))
        h, w = im.shape[:2]
        rgb = im[(uv[:, 1]*h).astype(int) % h, (uv[:, 0]*w).astype(int) % w]
        r, g, b = rgb.astype(float).T
        mouth = (r > 48) & (r > g*2) & (r > b*1.1) & (xyz[:, 1] < .28) & (xyz[:, 2] > .12)
        self.mouth = xyz[mouth]
        self.teeth = xyz[(r > 130) & (g > 105) & (b > 70) & (r > b*1.08) & (r < g*1.47)
                         & (xyz[:, 1] < .28) & (xyz[:, 1] > .10) & (xyz[:, 2] > .15)]
        self.p, inv = np.unique(xyz.astype(float), axis=0, return_inverse=True)
        self.tri = inv[array(prim['indices'], '<u4', 1)].reshape(-1, 3)
        self.head = self.tri[self.p[self.tri, 2].max(axis=1) > .055]

    def cut(self, tri, distances):
        d = distances[tri]
        tri = tri[(d.max(1) >= 0) & (d.min(1) < 0)]
        edge = np.stack((tri, np.roll(tri, -1, axis=1)), axis=-1)
        edge = edge[(distances[edge[..., 0]] < 0) != (distances[edge[..., 1]] < 0)]
        unique, inverse = np.unique(np.sort(edge, axis=1), axis=0, return_inverse=True)
        a, b = unique.T
        t = distances[a] / (distances[a] - distances[b])
        return self.p[a] * (1-t[:, None]) + self.p[b]*t[:, None], inverse.reshape(-1, 2)

    def ring(self, z, angles):
        p, edges = self.cut(self.tri, self.p[:, 2] - z)
        tails = [-.48, -.43, -.39, -.34, -.29, -.25, -.1, .07]
        low = np.interp(z, tails, [.210, .204, .198, .190, .179, .161, .085, .062])
        high = np.interp(z, tails, [.268, .270, .274, .287, .31, .333, .44, .445])
        cy = np.interp(z, [-.48, -.3, -.12, -.01, .07], [.237, .239, .248, .225, .19])
        ring = []
        for a in angles:
            s, c = np.sin(a), np.cos(a)
            d = p[:, 0]*c + (p[:, 1]-cy)*s
            e = edges[(d[edges[:, 0]] < 0) != (d[edges[:, 1]] < 0)]
            t = (d[e[:, 0]] / (d[e[:, 0]]-d[e[:, 1]]))[:, None]
            hits = p[e[:, 0]]*(1-t) + p[e[:, 1]]*t
            radius = hits[:, 0]*s - (hits[:, 1]-cy)*c
            radius = radius[radius > 0].min()
            if z < -.265:
                radius = min(radius, (cy-low)/max(.001, c), (high-cy)/max(.001, -c))
            if -.18 < z < .04:
                limit = np.interp(z, [-.18,-.14,-.10,-.06,-.03,0,.04], [.109,.132,.154,.177,.189,.192,.187])
                radius = min(radius, limit / max(.001, abs(s)))
            ring.append([radius*s, cy-radius*c, z])
        return np.array(ring)

    def cheek(self, a, ts):
        # Sections just beside the crown trace the skull under the fused lure root.
        a = min(max(a, .00004), np.pi-.105)
        s, c = np.sin(a), np.cos(a)
        d = self.p[:, 0]*c + (self.p[:, 1]-.19)*s
        p, edges = self.cut(self.head, d)
        r = p[:, 0]*s - (p[:, 1]-.19)*c
        rr = np.column_stack((r, p[:, 2]))
        start = np.argmin((p[:, 2]-.07)**2*100 + (r - np.interp(a,[0,np.pi/2,np.pi],[.128,.16,.254]))**2)
        target = self.mouth
        dist = abs(target[:, 0]*c + (target[:, 1]-.19)*s)
        close = target[(dist < .004) & (target[:, 0]*s - (target[:, 1]-.19)*c > .03)]
        # Red gum just behind the outermost lip marks the mouth-side seam.
        front = close[close[:, 2] > np.quantile(close[:, 2], .97)].mean(axis=0)
        finish = np.linalg.norm(p-front, axis=1).argmin()
        def paths(v):
            length = np.linalg.norm(np.diff(p[edges], axis=1)[:, 0], axis=1)
            graph = coo_matrix((length, edges.T), shape=(len(p), len(p)))
            return dijkstra(graph, directed=False, indices=v, return_predecessors=True)
        distance, prev = paths(start)
        if not np.isfinite(distance[finish]):
            finish = np.where(np.isfinite(distance), np.linalg.norm(p-front, axis=1), np.inf).argmin()
        path = [finish]
        while path[-1] != start:
            path.append(prev[path[-1]])
        q = rr[path[::-1]].copy()
        if a > np.pi-.38:
            roof = np.interp(q[:, 1],[.07,.12,.16,.19,.22,.245,.27,.30,.34],[.445,.428,.409,.393,.38,.36,.34,.311,.282])
            q[:, 0] = np.minimum(q[:, 0], (roof-.19)/(-c))
        # Small sculpt ridges transfer to the normal map.
        arclength = np.r_[0, np.linalg.norm(np.diff(q, axis=0), axis=1).cumsum()]
        return np.column_stack([np.interp(ts*arclength[-1], arclength, v) for v in q.T])
