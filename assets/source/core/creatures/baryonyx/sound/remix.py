"""Stage the installed source recordings, layer the voices and accept the full mixes."""

from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import sys
import wave


def remix(home):
    TOOLS = home.parents[5]/'tools/sound'
    CORE = home.parents[2]
    BRIEF = home/'brief.json'
    WORK = TOOLS/'.work'/json.loads(BRIEF.read_text())['asset']
    layers = json.loads((home/'layers.json').read_text())
    picks = {}
    for slot, mixes in layers['layers'].items():
        for name, parts in mixes.items():
            for part in parts:
                if 'take' not in part:
                    continue
                relative = part['take']+'.wav'
                folder, key = relative.split('/sound/')
                directory = CORE/folder/'sound'
                recipe = json.loads((directory/'recipes.json').read_text())['takes'][key]
                if hashlib.sha256((directory/key).read_bytes()).hexdigest() != recipe['sha256']:
                    raise ValueError(f'{relative} differs from its recorded source')
                path = WORK/'takes'/relative
                path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(directory/key, path)
                source = {k: recipe[k] for k in ('model', 'licence', 'sha256')}
                source['asset'] = relative
                path.with_suffix('.json').write_text(json.dumps(source))
    subprocess.run(['bun', TOOLS/'layer.ts', BRIEF], check=True)
    for slot, mixes in layers['layers'].items():
        picks[slot] = []
        for name, parts in mixes.items():
            kind = 'layer' if any('take' in p for p in parts) else 'foley'
            take = f'{kind}-{name}'
            with wave.open(str(WORK/'takes'/slot/(take+'.wav'))) as file:
                end = file.getnframes()/file.getframerate()
            picks[slot].append(dict(take=take, start=0, end=end))
    (WORK/'remix.json').write_text(json.dumps(picks))
    if not (WORK/'measures.json').exists():
        (WORK/'measures.json').write_text('{}')
    subprocess.run([sys.executable, TOOLS/'accept.py', BRIEF, WORK/'remix.json', '--replace'], check=True)


if __name__ == '__main__':
    remix(Path(__file__).resolve().parent)
