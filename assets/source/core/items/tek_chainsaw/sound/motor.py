"""Render the electric motor and tooth impulses at the game rate."""
from pathlib import Path
import hashlib
import json
import wave
import numpy as np

HERE = Path(__file__).resolve().parent
RATE = 24000
SOUNDS = [
    ('drive', 2, 24, -21, 'Motor armature with a quiet uneven tooth rattle.'),
    ('cut', 2, 55, -14, 'Tensioned chain, whistling turbine and a heavy cutting rasp.'),
]
TAU = np.pi*2


def synth(name, seconds, seed):
    rng = np.random.default_rng(seed)
    t = np.arange(round(seconds*RATE))/RATE
    noise = rng.normal(size=t.shape)
    air = np.convolve(noise, np.hanning(19)/4, 'same')
    rasp = np.convolve(noise, np.hanning(8)/2, 'same')-.67*air
    idle = name == 'drive'
    rotor = 41 if idle else 96
    phase = TAU*rotor*t + .27*np.sin(9*TAU*t) + .42*np.sin(2*TAU*t)
    cog = np.cos(phase*3+.32*np.sin(phase))
    teeth = np.maximum(cog, 0)**6
    shaft = np.sin(phase) + .67*np.sin(phase*2) + .44*np.sin(phase*3.01)
    load = .67+.18*np.sin(7*TAU*t)+.1*np.cos(13*TAU*t)
    gear = np.sin(phase*6 + cog) + .44*np.sin(phase*12+2*cog)
    whine = np.sin(phase*8.5+.7*cog) + .33*np.sin(phase*17.5)
    if idle:
        return .7*shaft + load*(.2*whine+.33*gear) + .17*air + .48*teeth*rasp
    bite = (.44 + 1.36*teeth)*rasp + .63*gear + .27*whine
    return np.tanh(.66*shaft + load*bite + .23*air)


def save(name, data):
    target = HERE/'takes'/name/'motor.wav'
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix('.tmp')
    with wave.open(str(tmp), 'wb') as w:
        w.setparams((1, 2, RATE, 0, 'NONE', 'PCM'))
        w.writeframes((data*31000/np.max(np.abs(data))).astype('<i2').tobytes())
    tmp.replace(target)
    return target


def build():
    sheet, source, brief = {}, {}, {}
    for seed, (name, seconds, reach, level, description) in enumerate(SOUNDS, 571):
        path = save(name, synth(name, seconds, seed))
        file = str(path.relative_to(HERE))
        take = dict(file=file, start=0, end=seconds, **{'from': 'motor'})
        take['crossfade'] = .125
        sheet[name] = dict(range=reach, level=level, vary=0, loop=True, takes=[take])
        source[file] = dict(model='motor', writer='motor.py', seed=seed, seconds=seconds,
                            sha256=hashlib.sha256(path.read_bytes()).hexdigest())
        brief[name] = dict(kind='weapon', range=reach, level=level, vary=0, want=description)
    for file, obj in [('sounds', dict(sounds=sheet)), ('recipes', dict(takes=source)),
                      ('brief', dict(asset='core/items/tek_chainsaw', slots=brief))]:
        (HERE/f'{file}.json').write_text(json.dumps(obj, indent=2)+'\n')


if __name__ == '__main__':
    build()
