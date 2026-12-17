"""Loft two-sided webs over measured rays and mount them inside the body."""

import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter
from scipy.optimize import isotonic_regression


def web(mesh, name, root, edge, steps, source=None, side=1, samples=None):
    root,edge = np.array(root,float),np.array(edge,float)
    start = len(mesh.xyz)
    turn = np.eye(3)
    if source is not None:
        # A single height field in the fin plane keeps thin opposing sheets apart.
        c,s = .82,np.sqrt(1-.82**2)
        turn = np.array([[c,0,-s],[0,1.,0],[s,0,c]])
        root,edge = root @ turn,edge @ turn
    if samples:
        from scipy.interpolate import PchipInterpolator
        knots = np.linspace(0,1,len(edge))
        edge = PchipInterpolator(knots,edge)(np.linspace(0,1,samples))
    count = len(edge)
    v = np.linspace(0,1,steps)
    u = np.linspace(0,1,count)
    if len(root)!=count:
        root = np.stack([np.interp(u,np.linspace(0,1,len(root)),col) for col in root.T],axis=1)
    # Rays leave the peduncle and gill in angular order through each scallop.
    pivots = dict(pectoral=[.208,.064],pelvic=[.125,-.062],caudal=[.238,-.400],
                  dorsal=[.249,-.291],anal=[.226,-.280])
    pivot = np.array(pivots[name.split('_')[0]])
    if source is not None:
        pivot = (np.array([.14,*pivot]) @ turn)[1:]
    ray = edge[:,1:]-pivot
    length = np.linalg.norm(ray,axis=1)
    bearing = np.unwrap(np.arctan2(ray[:,1],ray[:,0]))
    sign = np.sign(bearing[-1]-bearing[0])
    gap = np.arange(count)*.012
    angle = sign*(isotonic_regression(sign*bearing-gap).x+gap)
    axis = np.column_stack((np.cos(angle),np.sin(angle)))
    edge[:,1:] = pivot+axis*length[:,None]
    radius = np.linalg.norm(root[:,1:]-pivot,axis=1)
    root[:,1:] = pivot+axis*np.minimum(radius,length*.83)[:,None]
    mid = root[None]*(1-v[:,None,None])+edge[None]*v[:,None,None]
    if source is not None:
        points = source.p[source.p[:,0]>.105] @ turn
        tree = cKDTree(points*np.array([.6,1,1]))
        _, near = tree.query(mid.reshape(-1,3)*np.array([.6,1,1]), k=36)
        fit = np.median(points[near,0],axis=1).reshape(steps,count)
        mid[:,:,0] += gaussian_filter(np.clip(fit-mid[:,:,0],-.014,.014),.82)*.75
    else:
        mid[:,:,0] += .0018*np.sin(v[:,None]*np.pi)*np.sin(u*np.pi)
    if source is None:
        mid[:,:,0] *= side
    normal = np.zeros_like(mid)
    normal[:,:,0] = side
    # Every second column follows a raised ray from its buried root to its point.
    thickness = .00072 + (.0013 + .003*(np.cos(np.arange(count)*np.pi)+1)/2)*(1-v[:,None])**1.7
    if name=='caudal':
        thickness += .017*(1-v[:,None])**2*np.sin(u*np.pi)**.65
    if count>=21:
        stride = np.array([4 if t < .31 else 2 if t < .68 else 1 for t in v])
    else:
        stride = np.array([2 if count%2==1 and t < .43 else 1 for t in v])
    from fin_edge import finish
    finish(mesh,name,mid,normal,thickness,stride)
    if source is not None:
        mesh.transforms.append((start,len(mesh.xyz),turn.T @ np.diag([side,1,1]),name))




def median(mesh, name, root, rim, steps, samples):
    def points(yz):
        return [[0,y,z] for z,y in yz]
    web(mesh,name,points(root),points(rim),steps,samples=samples)


def fins(mesh, sculpt):
    # Each pair of outline samples marks a spine and the scoop in the web beside it.
    pectoral = [[.256,.236,-.158],[.243,.219,-.130],[.279,.180,-.188],[.249,.164,-.144],
                [.285,.111,-.169],[.249,.106,-.131],[.278,.001,-.124],[.216,.059,-.076],
                [.180,.050,-.016],[.151,.100,-.006],[.117,.087,.044]]
    roots = [[.158,.236,-.015],[.157,.226,.012],[.154,.203,.034],
             [.147,.176,.044],[.132,.148,.043],[.115,.131,.035]]
    for side,suffix in [(1,'l'),(-1,'r')]:
        web(mesh,'pectoral_'+suffix,roots,pectoral,8,sculpt,side,21)
        # The small pelvic fin lies against the belly behind the large pectoral.
        web(mesh,'pelvic_'+suffix,[[.060,.094,-.118],[.077,.103,-.092],[.081,.111,-.068]],
            [[.082,.088,-.152],[.088,.081,-.146],[.100,.065,-.154],
             [.098,.070,-.131],[.107,.056,-.124]],5,side=side)
    median(mesh,'caudal',[[-.447,.267],[-.431,.257],[-.424,.24],[-.430,.220],[-.450,.204]],
           [[-.516,.335],[-.568,.376],[-.678,.399],[-.643,.373],[-.686,.347],[-.649,.327],
            [-.688791,.300],[-.653,.281],[-.619,.250],[-.648,.221],[-.688791,.188],[-.647,.173],
            [-.642,.130],[-.615,.117],[-.614,.090],[-.565,.099],[-.520,.133]],8,33)
    median(mesh,'dorsal',[[-.284,.299],[-.318,.284],[-.353,.270],[-.389,.259]],
           [[-.280,.321],[-.307,.329],[-.352,.360],[-.342,.345],[-.416,.359],
            [-.398,.341],[-.411,.328],[-.395,.319],[-.410,.299],[-.395,.294],[-.395,.268]],6,15)
    median(mesh,'anal',[[-.283,.183],[-.32,.198],[-.35,.207],[-.376,.216]],
           [[-.285,.170],[-.302,.164],[-.330,.143],[-.323,.154],[-.381,.143],
            [-.366,.154],[-.382,.162],[-.371,.171],[-.379,.186],[-.367,.188],[-.375,.201]],6,15)
