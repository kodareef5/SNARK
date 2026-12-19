"""Contract the rim sharply, glide, then unfurl the lace on a delayed wave."""
from math import cos, sin, tau

from model import RIBS, TRAILS
from reef_rig import animate, pulse, ramp, turn

LOOPS = {'idle': 133, 'swim_idle': 116, 'swim': 52, 'swim_sprint': 36,
         'swim_turn': 52, 'swim_ascend': 52, 'swim_descend': 52, 'fall': 63}
ONCE = {'attack': 33, 'flinch': 22, 'startled_swim': 35, 'death': 70, 'land_swim': 34}


def pose(name, t):
    dead = ramp(.04, .93, t) if name == 'death' else 0
    sting = pulse(t, .085, .435, .91) if name == 'attack' else 0
    draw = pulse(t, 0, .16, .38) if name == 'attack' else 0
    flinch = pulse(t, 0, .245, .83) if name in ('flinch', 'startled_swim') else 0
    land = pulse(t, 0, .24, 1) if name == 'land_swim' else 0
    bank = name == 'swim_turn'
    trim = int(name == 'swim_ascend')-int(name == 'swim_descend')
    drift = name in ('idle', 'swim_idle')
    drive = (.18 if drift else 1.43 if name == 'swim_sprint' else 1)*(1-dead)
    phi = tau*t
    # The rim pulls in before the upstroke and opens slowly to take in water.
    squeeze = pulse(t, .02, .3, .92)*(.6+.43*drive)*(1-dead)+.32*draw+.36*flinch
    float_up = sin(phi-1.24)*(1-dead)
    heave = .07+.046*float_up+.033*drive-.055*land-.777*dead+.44*dead*(1-dead)
    thrust = .052*drive*sin(phi-1.44)+.119*sting-.061*draw-.072*flinch
    tilt = -15*drive+5*trim+3.2*float_up+25*sting-8*draw+7*flinch+89*dead
    rot = {'bell': turn(tilt, 4*sin(phi)*(1-dead)+6*bank, 3*float_up+15*bank+5*flinch)}
    shift = {'bell': (.016*sin(phi)*(1-dead), heave, thrust+.22*dead)}
    for i, (dx, dz) in enumerate(RIBS):
        key = f'rib_{i}'
        bob = sin(2*phi-.785*i)*(1-dead)
        rot[key] = turn(-dz*5*squeeze, 0, dx*6*squeeze)
        pull = .061*squeeze+.005*bob+.023*dead-.023*sting
        shift[key] = (-dx*pull, -.031*squeeze+.008*bob+.044*dead, -dz*pull)
    for i, (key, path) in enumerate(TRAILS.items()):
        dx, _, dz = path[0]
        sign = 1 if dx > 0 else -1
        veil = len(path) == 2
        gather = .29*squeeze-.094*sting
        shift[key+'_0'] = (-dx*gather, -.032*squeeze+.045*dead, -dz*gather)
        for j in range(len(path)):
            # Each chain feels the stroke later, with more swing towards the tip.
            phase = phi-.71*i-j*1.2
            wave = (1-dead)*(sin(phase)+.29*sin(2*phase+.42*i))
            curl = (4+3*j)*wave
            fore = curl+drive*(3-j*1.4)+trim*1.3
            fore += (9-2*j)*sting-6*draw+6*flinch+(5 if dz < 0 else -4)*dead
            spread = (3+3*j)*cos(phase+.83)*(1-dead)+3*bank
            spread += sign*(5*sting+1.8*dead-(4 if j == 0 else -2)*squeeze)
            if veil:
                fore *= .7
                spread *= 1.6
            rot[f'{key}_{j}'] = turn(fore, 1.5*curl, spread)
    return rot, shift


if __name__ == '__main__':
    animate(__file__, LOOPS, ONCE, pose)
