"""Alternate diagonal fin pairs while a travelling wave builds behind the trunk."""
from math import cos, sin, tau

from reef_rig import animate, pulse, ramp, turn

LOOPS = {'idle': 98, 'swim_idle': 114, 'swim': 30, 'swim_sprint': 18,
         'swim_turn': 30, 'swim_ascend': 30, 'swim_descend': 30, 'fall': 32}
ONCE = {'attack': 27, 'flinch': 19, 'startled_swim': 31, 'death': 54, 'land_swim': 29}


def pose(name, t):
    if name == 'flinch':
        curl = pulse(t, 0, .18, 1)
        return {'head': turn(5*curl, -7*curl), 'jaw': turn(-8*curl),
                'spine': turn(yaw=6*curl), 'tail': turn(yaw=13*pulse(t, .1, .31, 1))}, {}
    dead = ramp(.08, .92, t) if name == 'death' else 0
    curl = pulse(t, 0, .23, .6) if name == 'startled_swim' else 0
    burst = pulse(t, .18, .48, 1) if name == 'startled_swim' else 0
    snap = pulse(t, 0, .37, .92) if name == 'attack' else 0
    land = pulse(t, 0, .3, 1) if name == 'land_swim' else 0
    drift = name in ('idle', 'swim_idle')
    bank = name == 'swim_turn'
    dive = int(name == 'swim_ascend')-int(name == 'swim_descend')
    strength = (.22 if drift else 1.47 if name == 'swim_sprint' else 1)*(1-dead)
    phi = tau*t
    wave = (3 if drift else 1)*phi+.12*sin(phi)
    # The operculum opens as the lips close, behind the intake stroke.
    breath = (4 if drift else 1)*phi
    intake = (.5-.5*cos(breath))**2
    gulp = pulse(t, .08, .31, .53) if name == 'attack' else 0
    gape = (2.7 if drift else 3.6)*intake+27*gulp+5*curl
    bend = 9*curl-6*burst+4*bank+3*dead
    sway = sin(wave)*strength
    heave = .049+(.022 if drift else .007)*sin(phi)+.043*abs(dive)+.041*bank
    heave += .10*(name == 'fall')-.018*land-.020*dead+.31*(1-dead)*dead
    rot = {
        'trunk': turn(9*dive+2*sin(phi)*(1-dead)-15*(name == 'fall')+4*land,
                      3*sway+5*bank+10*curl, 3*sway+16*bank+11*curl-87*dead),
        'head': turn(3*dive+3*snap, -1.45*sway+6*bank+9*curl, -sway),
        'jaw': turn(22.5-gape*(1-dead)-15*dead),
        'dorsal': turn(-9*strength-13*burst, 0, 5*sway),
        'dorsal_rear': turn(-4*strength, 0, 13*strength*cos(wave-2.2)),
        'anal': turn(5*strength, 0, -12*strength*cos(wave-2.5)),
    }
    shift = {'trunk': (.005*sway, heave, .008*strength*sin(2*wave)-.043*curl+.063*burst+.04*snap)}
    for i, key in enumerate(('spine', 'tail', 'fan', 'tip')):
        beat = wave-.87*(i+1)-.06*i*burst
        rot[key] = turn(1.5*strength*sin(beat)-1.6*dive,
                        (5+4*i)*strength*sin(beat)-bend*(1+.35*i), 1.5*strength*cos(beat))
    for s, side in [(1, 'l'), (-1, 'r')]:
        stroke = (2 if drift else 1)*phi+.21*s+.16*sin(phi+.34*s)
        scull = (1-dead)*(1-.3*strength)
        roll = 16*scull*sin(stroke)-s*(9*strength+12*dead)
        rot['pectoral_'+side] = turn(9*scull*cos(stroke), 21*scull*cos(stroke)-s*9*strength, roll)
        rot['wrist_'+side] = turn(8*scull*cos(stroke-.92), 14*scull*cos(stroke-.92), 12*scull*sin(stroke-.92))
        rot['pelvic_'+side] = turn(-7*scull*cos(stroke), -17*scull*cos(stroke-.3), -15*scull*sin(stroke))
        rot['gill_'+side] = turn(yaw=-s*(1-dead)*(3.4+3.4*sin(breath)+5*snap))
    return rot, shift


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
