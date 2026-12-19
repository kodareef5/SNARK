"""Transfer weight between planted feet on land. Drive the swim from the shoulders."""
from math import cos, pi, sin, sqrt, tau
from pathlib import Path
import json
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from model import BONES, SIDES
from reef_rig import animate, blender, pulse, ramp, turn

AT = {k: blender(v) for k, (_, v) in BONES.items()}
GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
LOOPS = {'idle': 79, 'swim': 21, 'swim_idle': 61, 'fall': 17, 'carried': 32, 'held': 44,
         'torpor_idle': 80, 'torpor_fall': 22, **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 58, 'idle_groom': 69, 'attack': 16, 'turn': 18, 'land': 15, 'call': 32,
        'startled': 22, 'flinch': 12, 'death': 34, 'torpor_in': 31, 'torpor_out': 38, 'torpor_eat': 24}


def plant(rot, shift, side, s, gait, t, pivot):
    upper, lower, foot = 'leg_'+side, 'hock_'+side, 'toes_'+side
    height = forward = pitch = 0
    if gait:
        duty = gait['duty']
        half = .5*duty*gait['stride']
        if t <= duty:
            forward = half-gait['stride']*t
        else:
            u = (t-duty)/(1-duty)
            arc = sin(pi*u)**1.6
            height = (.065 if duty < .5 else .048)*arc
            forward = -half*cos(pi*u)-gait['stride']*(1-duty)*sin(tau*u)/tau
            pitch = -16*arc*cos(pi*u)
        forward += .022
    elif pivot:
        height = .034*max(0, sin(tau*t))**2
    hip = AT['pelvis']+blender(shift)+rot['pelvis'] @ (AT[upper]-AT['pelvis'])
    ray = AT[foot]+blender((s*.18*height, height, forward))-hip
    axis = ray.normalized()
    a, b = AT[lower]-AT[upper], AT[foot]-AT[lower]
    length = min(ray.length, a.length+b.length-.001)
    along = (a.length_squared-b.length_squared+length**2)/(2*length)
    pole = blender((s*.05, 0, -1))
    joint = axis*along + (pole-axis*axis.dot(pole)).normalized()*sqrt(max(0, a.length_squared-along**2))
    q = a.rotation_difference(joint)
    r = b.rotation_difference(axis*length-joint)
    rot[upper] = rot['pelvis'].inverted() @ q
    rot[lower] = q.inverted() @ r
    rot[foot] = r.inverted() @ turn(pitch)


def swim(rot, s, side, phi, idle):
    previous = turn()
    for i, bone in enumerate(['arm_', 'elbow_', 'tip_']):
        wave = phi-.31*i+.16*sin(phi)
        if idle:
            q = turn(8*sin(wave), s*8*cos(wave), -s*(19+6*sin(wave)))
        else:
            # The blade slices back edge first, with the wrist trailing the elbow.
            sweep = 63+12*sin(wave)-4*i
            stroke = 4+(32+5*i)*cos(wave)
            q = turn(-14*sin(wave-.25), s*stroke, -s*sweep)
        rot[bone+side] = previous.inverted() @ q
        previous = q
    wave = s*sin(2*phi)
    rot['leg_'+side] = turn(11*wave)
    rot['hock_'+side] = turn(6*s*cos(2*phi))
    rot['toes_'+side] = turn((-44 if idle else -81)+13*wave)


def pose(name, t):
    phi = tau*t
    beat = sin(phi)
    if name == 'flinch':
        recoil = pulse(t, 0, .23, 1)
        return {'head': turn(14*recoil, -11*recoil), 'neck': turn(9*recoil), 'jaw': turn(-11*recoil)}, {}
    if name == 'torpor_eat':
        return {'jaw': turn(-19*beat**2), 'neck': turn(5*beat)}, {}
    gait = GAITS.get(name)
    water = name in ('swim', 'swim_idle')
    drift = name == 'swim_idle'
    air = name in ('fall', 'torpor_fall', 'held', 'carried')
    down = {'death': ramp(.05, .76, t), 'torpor_in': ramp(.09, .93, t), 'torpor_idle': 1,
            'torpor_out': ramp(.96, .08, t)}.get(name, 0)
    strike = pulse(t, .17, .4, 1) if name == 'attack' else 0
    draw = pulse(t, 0, .16, .4) if name == 'attack' else 0
    shout = pulse(t, 0, .34, 1) if name in ('startled', 'call') else 0
    tuck = pulse(t, 0, .43, 1) if name == 'idle_groom' else 0
    look = beat*pulse(t, 0, .45, 1) if name in ('idle_look', 'turn') else 0
    if name == 'idle':
        look = .38*pulse(t, .14, .23, .51)-.25*pulse(t, .6, .67, .86)
    bend = pulse(t, 0, .24, .84) if name == 'land' else 0
    sway, lift, reach = 0, -.004-.033*bend, 0
    lean, roll, spread, wave = -2*bend, 0, 1.5+.7*beat+23*shout, 0
    neck, skull = 2*beat, -10+1.2*beat
    if gait:
        fast = name == 'run'
        transfer = sin(phi-.14)
        sway = (.016 if fast else .024)*transfer
        lift = -.023-(.016 if fast else .009)*cos(2*phi+.22)
        lean, roll = (-11 if fast else -5)+2*cos(2*phi), 4.7*transfer
        neck = -lean+2*sin(2*phi)
        spread, wave = (17 if fast else 6)+2*cos(2*phi), (15 if fast else 8)*cos(phi-.1)
    elif water:
        lean = (-24 if drift else -78)+2.4*beat
        lift, reach = (.032+.018*beat, -.08) if drift else (.152+.013*cos(phi), -.19)
        neck, skull = (-.42*lean, -.55*lean-10) if drift else (27+2*cos(phi), 37-3*beat)
        roll = 3.7*sin(phi-.36)
    elif air:
        spread = {'fall': 36+19*beat, 'held': 1, 'carried': 7, 'torpor_fall': 11}[name]
        lean = -19+3*beat if name != 'held' else -5
        neck = 7+2*beat
    if down:
        lean = -88*down
        lift = -.004-.086*down+.065*sin(pi*down)
        reach = -.182*down
        neck = 25*down
        skull = -10+33*down
        spread = 19*down
    gape = 27*draw+22*shout*(.76+.24*cos(3*phi))+14*tuck*beat**2+8*down
    rot = {
        'pelvis': turn(lean, 0, roll),
        'chest': turn(beat-13*strike+4*draw-6*tuck, 4*look+8*tuck, -.34*roll),
        'neck': turn(neck-24*strike+13*draw-28*tuck+14*shout, 21*look+34*tuck),
        'head': turn(skull+5*strike+14*shout-(27+7*sin(4*phi))*tuck,
                     25*look+28*tuck+18*down, 10*look-12*tuck-.61*roll),
        'jaw': turn(31.7-gape),
        'tail': turn(-3*beat-5*shout, 5*beat-1.2*roll),
    }
    shift = (sway, lift, reach)
    for s, side in SIDES:
        if water:
            swim(rot, s, side, phi, drift)
            continue
        fan = spread+9*strike+(18*tuck if s > 0 else 0)
        rot['arm_'+side] = turn(s*wave+5*shout, 0, -s*fan)
        rot['elbow_'+side] = turn(-s*.19*wave, 0, -s*.19*fan)
        rot['tip_'+side] = turn(2*beat, 0, s*(.14*fan+1.2*beat))
        if air or down:
            kick = s*beat*(19 if name == 'fall' else 4)*(1-down)
            rot['leg_'+side] = turn(kick)
            rot['hock_'+side] = turn(-kick*.62)
            rot['toes_'+side] = turn(-78*down-(19 if air else 0)-kick)
        else:
            plant(rot, shift, side, s, gait, (t+(.5 if s < 0 else 0))%1, name == 'turn')
    return rot, {'pelvis': shift}


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
