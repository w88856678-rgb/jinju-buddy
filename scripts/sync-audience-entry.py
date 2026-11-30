"""Check the Mac and its public audience path before updating the permanent Pages link."""
import base64
import json
import os
import re
import subprocess
import time
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / 'private' / 'audience-route.json'
TUNNEL_LOG = ROOT / 'logs' / 'cloudflared.log'
CONTENTS = 'repos/w88856678-rgb/jinju-buddy/contents/docs/connection.json'
EVENT = 'public-demo'
BANNER = re.compile(rb'\|\s+(https://[a-z0-9-]+\.trycloudflare\.com)\s+\|')
GH = '/opt/homebrew/bin/gh'


def recent_origin():
    try:
        with TUNNEL_LOG.open('rb') as stream:
            stream.seek(max(0, TUNNEL_LOG.stat().st_size - 524288))
            names = BANNER.findall(stream.read())
        return names[-1].decode() if names else None
    except FileNotFoundError:
        return None


def health(origin):
    try:
        with urlopen(origin + '/audience-health?t=' + str(int(time.time())), timeout=5) as reply:
            data = json.load(reply)
        if data.get('service') == 'jinju-audience' and data.get('event') == EVENT:
            return data.get('instance')
    except (OSError, ValueError):
        pass
    return None


def github(*args, payload=None):
    result = subprocess.run([GH, 'api', *args],
                            input=json.dumps(payload) if payload else None,
                            capture_output=True, text=True, timeout=16, check=True)
    return json.loads(result.stdout)


def publish(origin):
    entry = {'origin': origin, 'event': EVENT, 'audienceOnly': True}
    file = github(CONTENTS + '?ref=main')
    if json.loads(base64.b64decode(file['content'])) == entry:
        return
    encoded = base64.b64encode((json.dumps(entry, indent=2) + '\n').encode()).decode()
    github('-X', 'PUT', CONTENTS, '--input', '-', payload={
        'message': '更新已验证的公网观众屏地址', 'branch': 'main',
        'sha': file['sha'], 'content': encoded,
    })


def check(state, now):
    local = health('http://127.0.0.1:4196')
    if not local:
        return 'waiting-for-mac'
    origin = recent_origin() or state.get('observed')
    if origin != state.get('observed'):
        state.update(observed=origin, failures=0)
    if origin and health(origin) == local:
        state['failures'] = 0
        if state.get('published') != origin or now - state.get('checked', 0) >= 21600:
            publish(origin)
            state.update(published=origin, checked=now)
        return 'online'
    state['failures'] = state.get('failures', 0) + 1
    if state['failures'] >= 3 and now - state.get('restart', 0) >= 180:
        # The Mac being offline should not discard a potentially good tunnel.
        with urlopen('https://api.cloudflare.com/client/v4/ips', timeout=5) as reply:
            if not json.load(reply).get('success'):
                return 'waiting-for-network'
        subprocess.run(['/bin/launchctl', 'kickstart', '-k',
                        'gui/' + str(os.getuid()) + '/local.jinju-buddy.public-tunnel'],
                       check=True, capture_output=True, timeout=12)
        state.update(failures=0, restart=now)
        return 'restarting-tunnel'
    return 'waiting-for-public-route'


def main():
    try:
        state = json.loads(STATE.read_text())
    except (FileNotFoundError, ValueError):
        state = {}
    try:
        status = check(state, int(time.time()))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        status = 'will-retry-' + type(error).__name__
    if status != state.get('status'):
        print(time.strftime('%Y-%m-%d %H:%M:%S'), status, flush=True)
    state['status'] = status
    temp = STATE.with_suffix('.tmp')
    temp.write_text(json.dumps(state))
    temp.chmod(0o600)
    temp.replace(STATE)


if __name__ == '__main__':
    main()
