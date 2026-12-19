import rig
import theropod_model
import field_tack
import theropod_clips

theropod_model.make()
field_tack.make(rig.HERE)
theropod_clips.animate()
