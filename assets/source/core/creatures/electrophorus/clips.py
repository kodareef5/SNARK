"""Advance the crest down the body and brace the shoulders before a discharge."""
from math import cos, sin, tau

from reef_rig import animate, pulse, ramp, turn

LOOPS = {'idle': 108, 'swim_idle': 94, 'swim': 30, 'swim_sprint': 18, 'swim_turn': 30,
         'swim_ascend': 30, 'swim_descend': 30, 'fall': 32}
ONCE = {'attack': 36, 'flinch': 19, 'startled_swim': 31, 'death': 54, 'land_swim': 29}


def pose(name, t):
    drift = name in ('swim_idle', 'idle')
    bank = name == 'swim_turn'
    dive = int(name == 'swim_ascend')-int(name == 'swim_descend')
    dead = ramp(.05, .92, t) if name == 'death' else 0
    curl = pulse(t, 0, .21, .47) if name in ('attack', 'startled_swim') else 0
    burst = pulse(t, .2, .325, .77) if name in ('attack', 'startled_swim') else 0
    gulp = pulse(t, .12, .29, .52) if name == 'attack' else 0
    flinch = pulse(t, 0, .18, 1) if name == 'flinch' else 0
    land = pulse(t, 0, .28, 1) if name == 'land_swim' else 0
    phi = tau*t
    wave = (2 if drift else 1)*phi+.11*sin(phi)
    power = (.32 if drift else 1.33 if name == 'swim_sprint' else 1)*(1-dead)
    power *= 1-.35*curl-.53*burst
    sway = power*sin(wave)
    breath = (4 if drift else 1)*phi
    intake = (.5-.5*cos(breath))**2
    gape = (3.2*intake+19*gulp+6*flinch)*(1-dead)+12*dead
    pitch = (3*dive+.53*sin(phi)-4*(name == 'fall')+2*land)*(1-dead)
    yaw = 3*sway+4*bank+6*curl-4*flinch
    heave = (.016 if drift else .006)*sin(phi)+.019*burst-.011*land-.063*dead+.49*dead*(1-dead)
    heave += .011*(name == 'swim_sprint')
    rot = {
        'trunk': turn(pitch, yaw, 2*sway+14*bank+8*curl-7*flinch-89*dead),
        'head': turn(2*dive+3*burst+4*flinch, -.66*yaw+4*bank, -sway),
        'jaw': turn(22.8-gape),
    }
    shift = {'trunk': (.016*sway, heave, .009*sin(2*wave)*power-.092*curl+.113*burst-.06*flinch)}
    # Difference successive headings so a larger stroke does not twist the tip around.
    for i in range(17):
        fraction = (i+1)/17
        beat = wave-7.8*fraction
        bend = (5+28*fraction)*power*sin(beat)
        bend += (10*bank+25*curl-15*burst-10*flinch)*sin(6.7*fraction)
        lift = 2.35*power*sin(beat-.7)+pitch*(1-2*ramp(0, .65, fraction))+23*dead*sin(4*fraction)
        rot[f'spine_{i}'] = turn(lift-pitch, bend-yaw)
        pitch, yaw = lift, bend
    for s, side in [(1, 'l'), (-1, 'r')]:
        stroke = (3 if drift else 1)*phi+s*.45
        scull = (1-dead)*(1-.45*power)
        rot['pectoral_'+side] = turn(15*scull*sin(stroke), s*(21*scull*cos(stroke)-11*power),
                                     s*(17*scull*sin(stroke-.82)+15*gulp-7*dead))
        rot['gill_'+side] = turn(yaw=-s*(1-dead)*(4+4*sin(breath)+7*gulp))
    return rot, shift


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
