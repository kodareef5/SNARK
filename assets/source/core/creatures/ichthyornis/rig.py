"""Place the flight feathers from the shoulders to the primary tips."""
from reef_rig import blender as B

SPAN = {'arm':.077,'elbow':.214,'wrist':.367,'hand':.54,'primaries':.689,'tips':.83}
BONES = {
    'pelvis':(None,(0,.209,-.081)),
    'chest':('pelvis',(0,.232,-.016)),
    'neck':('chest',(0,.255,.074)),
    'head':('neck',(0,.335,.114)),
    'jaw':('head',(0,.321,.149)),
    'crest':('head',(0,.401,.067)),
    'tail_1':('pelvis',(0,.202,-.163)),
    'tail_2':('tail_1',(0,.178,-.273)),
}
for side,sign in [('l',1),('r',-1)]:
    parent = 'chest'
    for part,r in SPAN.items():
        bone = part+'_'+side
        BONES[bone] = (parent,(sign*r,.266,-.029))
        parent = bone
    BONES['leg_'+side] = ('pelvis',(sign*.053,.169,-.067))
    BONES['hock_'+side] = ('leg_'+side,(sign*.052,.106,-.113))
    BONES['toes_'+side] = ('hock_'+side,(sign*.068,.034,-.071))

AT = {name:B(p) for name,(_,p) in BONES.items()}
