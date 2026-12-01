"""Joint centres in game metres: left, height, forward. Adult length is 5.38 m."""
SCALE = .71
SOURCE_FLOOR = -.75890136


def game(point):
    x, y, z = point
    return (SCALE * x, SCALE * (z - SOURCE_FLOOR), -SCALE * y)


def blender(point):
    x, y, z = point
    return (x, -z, y)


BONES = [
    ('body', None, (0,1.228,-.328), (0,1.228,.780)),
    ('chest','body',(0,1.228,.780),(0,1.116,1.803)),
    ('skull','chest',(0,1.116,1.803),(0,1.191,2.566)),
    ('jaw','chest',(0,.966,1.733),(0,.903,2.277)),
    ('tail_1','body',(0,1.228,-.328),(0,1.228,-1.338)),
    ('tail_2','tail_1',(0,1.228,-1.338),(0,1.228,-1.867)),
    ('tail_3','tail_2',(0,1.228,-1.867),(0,1.220,-2.148)),
    ('caudal','tail_3',(0,1.220,-2.148),(0,1.233,-2.419)),
    ('caudal_upper','caudal',(0,1.280,-2.248),(0,1.972,-2.812)),
    ('caudal_lower','caudal',(0,1.147,-2.248),(0,.643,-2.627)),
    ('dorsal','body',(0,1.661,.388),(0,2.142,.133)),
]
for side, sign in [('l',1),('r',-1)]:
    BONES.extend([
        ('pectoral_'+side,'body',(sign*.476,.948,.778),(sign*1.422,0,.433)),
        ('pelvic_'+side,'tail_1',(sign*.224,.937,-.557),(sign*.327,.695,-.777)),
    ])

ORIGINAL = {'Spine4':'body','Spine5':'chest','HeadTop':'skull','Jaw':'jaw',
            'SideFin_l':'pectoral_l','SideFin_r':'pectoral_r',
            'Spine3':'tail_1','Spine2':'tail_2','Spine1':'tail_3'}
