"""Reshape the square mesh and all its joints through the same growth field."""
import math


def puppy_joints(points):
    joints = {name:(puppy(a),puppy(b),parent) for name,(a,b,parent) in points.items()}
    a,mid,parent = joints['b_Neck1']
    _,b,_ = joints['b_Neck2']
    # A lower middle joint retains neck slack under the heavier puppy skull.
    mid = (mid[0],mid[1],mid[2]-.014)
    joints['b_Neck1'] = a,mid,parent
    joints['b_Neck2'] = mid,b,'b_Neck1'
    return joints


def ramp(a,b,x):
    t = max(0,min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)


def puppy(point):
    x,y,z = point
    head = ramp(-.22,-.35,y)*ramp(.35,.47,z)
    pad = 1-ramp(.035,.11,z)
    muzzle = head*ramp(-.396,-.495,y)
    ear = head*ramp(.533,.596,z)*ramp(.046,.079,abs(x))
    belly = math.exp(-((y-.006)/.14)**2)*ramp(.235,.318,z)*(1-ramp(.34,.435,z))
    x *= 1+.17*head+.09*belly
    x += (x-math.copysign(.091,x))*.33*pad
    pad_center = -.243 if y<0 else .236
    y += (y-pad_center)*.35*pad
    y = .91*y-.020*head+.014*muzzle+.10*head*(y+.34)
    z = .014+.82*(z-.014)+.082*ramp(.30,.54,z)+.13*head*(z-.493)-.014*ear-.019*belly
    if point[2]<.014:
        z = point[2]
    return x,y,z
