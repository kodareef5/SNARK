"""Paint wounds in the tangent planes of landmarks on the posed coat."""

import numpy as np


# The centres and outward directions come from rays cast against the finished skin.
# Each brush has a first stage, kind, centre, normal, half-length and half-width in mm, and angle.
MARKS = (
    (1, 'rake',  (.153,-.170,.370), ( .91, .28, .11), 52, 27, -43),
    (1, 'bite',  (.066, .110,.395), ( .95, .12,-.29), 34, 19,  24),
    (1, 'graze', (.144,-.180,.180), ( .93, .23,-.21), 24, 11, -67),
    (1, 'graze', (-.049,-.284,.447),(-.66,-.56, .49), 29, 15,  35),
    (1, 'bite',  (-.091,-.218,.375),(-.99,-.06,-.03), 32, 20, -27),
    (1, 'rake',  (-.081, .180,.405),(-.91,-.31, .27), 44, 23,  14),
    (1, 'graze', (-.092, .211,.250),(-.98, .13, .08), 20, 10, -78),
    (2, 'bite',  (.132,-.280,.453), ( .97,-.14,-.13), 28, 19,  64),
    (2, 'graze', (.148, .260,.290), ( .97, .09, .21), 37, 20, -48),
    (2, 'rake',  (.123,-.177,.454), ( .80, .22, .55), 32, 16, -22),
    (2, 'rake',  (-.049,.088,.350), (-.80, .40,-.43), 40, 16, -30),
    (2, 'graze', (-.079,-.239,.185),(-.97, .23,-.02), 29, 12,  58),
    (2, 'graze', (.036, .171,.516), ( .31,-.04, .95), 28, 15, -12),
    (3, 'rake',  (.211,-.348,.490), ( .84, .34,-.42), 31, 18, -48),
    (3, 'graze', (.145,-.440,.563), (-.17,-.90, .40), 20,  9, -44),
    (3, 'bite',  (.121, .230,.415), ( .88,-.07, .46), 28, 19, -48),
    (3, 'graze', (-.066,-.190,.462),(-.87, .03, .49), 23, 13,  19),
)


def noise(x, y, seed):
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x-ix, y-iy
    fx, fy = fx*fx*(3-2*fx), fy*fy*(3-2*fy)

    def value(dx, dy):
        h = np.sin((ix+dx)*127.1 + (iy+dy)*311.7 + seed*17.3) * 43758.5453
        return h - np.floor(h)

    a = value(0, 0)*(1-fx) + value(1, 0)*fx
    b = value(0, 1)*(1-fx) + value(1, 1)*fx
    return a*(1-fy) + b*fy


def rake(u, v, variation, cheek):
    cuts = np.zeros_like(u)
    edges = np.zeros_like(u)
    stain = np.zeros_like(u)
    for tine, (at, extent, lead) in enumerate([(-.54,.79,-.07), (.04,1.,.08), (.55,.62,.06)]):
        if cheek and tine == 1:
            continue
        along = (u-lead) / extent
        taper = np.sqrt(np.clip(1-along**2, 0, 1))
        arc = at + (.19+.055*tine)*(along**2 - .35) + variation*.14*along + .08*along*tine
        d = (v-arc) / (.075 + .094*taper)
        length = np.clip((1.02-abs(along))*10, 0, 1)
        cuts = np.maximum(cuts, np.exp(-1.2*d*d) * length)
        edges = np.maximum(edges, np.exp(-.5*(d-.73)**2) * length*.86)
        stain = np.maximum(stain, np.exp(-.14*(d+.6)**2) * length)
    return cuts, edges, stain


def bite(u, v, variation):
    cut = np.zeros_like(u)
    skin = np.zeros_like(u)
    stain = np.zeros_like(u)
    # Two opposing canine impressions anchor shorter, uneven incisor nicks.
    for x, y, radius in [(-.53,-.35,.98), (.51,-.31,.87), (-.35,.38,.70),
                         (.32,.45,.80), (-.14,-.54,.43), (.12,-.54,.38)]:
        dx = (u-x) / (.18*radius)
        dy = (v-y + variation*.13*(u-x)) / (.25*radius)
        r2 = dx*dx+dy*dy
        cut = np.maximum(cut, np.exp(-r2))
        skin = np.maximum(skin, np.exp(-.70*(np.sqrt(r2)-1.12)**2)*.80)
        stain = np.maximum(stain, np.exp(-.15*(.9*dx*dx+(dy+.48)**2)))
    return cut, skin, stain


def graze(u, v, grain, tufts, lobe):
    fibre = v - .22*np.sin(u*2.7) + .33*lobe
    # A rubbed strip breaks into bare skin, intact hairs and a crust on the torn edge.
    width = .74-.31*u+.14*np.sin(u*6.8)
    body = np.clip((width-abs(fibre))*3.6, 0, 1)
    body *= np.clip((1-abs(u+.17*fibre))*7 + 2.4*lobe, 0, 1)
    wipe = 1-.92*np.exp(-((fibre+.12+.23*u)/.29)**2)*np.clip((u+.9)*2,0,1)
    skin = body*wipe*np.clip(.80+.53*(grain-.5)+.34*tufts, 0, 1)
    crust = np.exp(-((fibre+.50-.23*u)/.29)**4)*np.clip((.49-u)*3,0,1)
    cut = body*crust*np.clip(.91+.38*lobe+.25*tufts,0,1)
    drag = np.exp(-((fibre-.33)/.18)**2 - ((u-.71)/.58)**2)
    stain = np.maximum(body*.83*wipe, drag*(.49+.29*grain))
    return cut, skin, stain


def mix(a, b, amount):
    return a + (b-a)*amount[:, None]


def paint(pos, normal, base, role):
    alpha = np.zeros(len(pos), np.uint8)
    rgb = np.zeros_like(base)
    for seed, (stage, kind, centre, face, length, breadth, angle) in enumerate(MARKS, 1):
        delta = pos-centre
        distance = np.einsum('ij,ij->i', delta, delta)
        direction = np.asarray(face) / np.linalg.norm(face)
        use = (role == 'coat') & (distance < (.0015*max(length,breadth)+.008)**2)
        use &= np.einsum('ij,j->i', normal, direction) > .19
        if not np.any(use):
            continue
        index = np.flatnonzero(use)
        p = delta[use]*1000
        horizontal = np.cross([0, 0, 1], direction)
        horizontal /= np.linalg.norm(horizontal)
        up = np.cross(direction, horizontal)
        theta = np.deg2rad(angle)
        along = np.einsum('ij,j->i', p, horizontal*np.cos(theta) + up*np.sin(theta))
        across = np.einsum('ij,j->i', p, up*np.cos(theta) - horizontal*np.sin(theta))
        lobe = noise(along/9, across/10, seed)-.5
        grain = noise(along/4.5, across/3.8, seed+11)
        tufts = noise(along/5.3, (across+.17*along)/1.4, seed+24)
        u = (along+2.7*lobe+.9*(grain-.5)) / length
        v = (across+3.4*lobe+1.7*(tufts-.5)) / breadth
        variation = np.sin(1.73*seed)
        if kind == 'rake':
            cut, skin, stain = rake(u, v, variation, cheek=stage == 3)
        elif kind == 'bite':
            cut, skin, stain = bite(u, v, variation)
        else:
            cut, skin, stain = graze(u, v, grain, tufts, lobe)

        coat = base[use]
        # Broken clumps retain the direction and the light and dark hairs of the original coat.
        clot = np.clip(.63 + .43*tufts + .2*lobe + .22*(grain-.5), .23, 1)
        ink = stain * clot
        flesh = np.array([.58,.294,.245]) + (grain-.50)[:,None]*[.09,.075,.065]
        if kind == 'graze':
            flesh = coat*.22 + [.46,.288,.223] + (grain-.50)[:,None]*[.13,.11,.09]
        dried = coat*[.64,.37,.39] + [.066,.008,.012]
        wet = np.array([.39,.045,.055]) + (tufts-.4)[:,None]*[.185,.038,.029]
        col = mix(coat, dried, ink)
        col = mix(col, flesh, skin * (.80 if kind == 'graze' else .68))
        col = mix(col, wet, cut*clot)
        if kind == 'bite':
            col = mix(col, np.array([.124,.034,.045]), cut**2*.85)
        elif kind == 'graze':
            col = mix(col, np.array([.16,.048,.046]), np.clip(cut*1.20,0,1))
        elif stage == 3:
            col = mix(col, np.array([.23,.045,.048]), np.clip(cut*1.35,0,1))
        weight = np.maximum.reduce([ink*.80, skin, cut])
        # Alpha schedules the reveal; pigment already feathers back into the coat.
        onset = (251, 159, 68)[stage-1] - (1-weight)*(130, 84, 40)[stage-1]
        paint_here = (weight > .13) & (onset > alpha[index])
        dest = index[paint_here]
        alpha[dest] = np.rint(onset[paint_here]).astype(np.uint8)
        rgb[dest] = np.clip(col[paint_here],0,1)
    return rgb, alpha
