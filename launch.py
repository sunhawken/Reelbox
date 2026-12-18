import os, subprocess, shutil, urllib.request, zipfile, threading, time, re
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
os.chdir(Path(__file__).resolve().parent)
class Viewer(SimpleHTTPRequestHandler):
    extensions_map={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'}
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory='app/src/main/assets/www',**kwargs)
port=8787
url='http://127.0.0.1:8787/'
server=ThreadingHTTPServer(('127.0.0.1',port),Viewer)
threading.Thread(target=server.serve_forever,daemon=True).start()
print('Reelbox Quest preview:',url,flush=True)
adb=shutil.which('adb') or str(Path('platform-tools/adb.exe').resolve())
if not Path(adb).exists():
    print('Downloading Google Android platform tools...')
    urllib.request.urlretrieve('https://dl.google.com/android/repository/platform-tools-latest-windows.zip','adb-tools.zip')
    with zipfile.ZipFile('adb-tools.zip') as z:z.extractall('.')
    os.remove('adb-tools.zip')
def run(*args):
    return subprocess.check_output([adb,*args],text=True)
print('Waiting for Quest. Connect USB and allow USB debugging in the headset.',flush=True)
active=set()
while True:
    devices={l.split()[0] for l in run('devices','-l').splitlines() if re.search(r'\sdevice\s',l) and re.search(r'model:Quest',l,re.I)}
    active.intersection_update(devices)
    for serial in devices-active:
        try:
            run('-s',serial,'reverse','tcp:8787','tcp:8787')
            print('Open in Quest Browser:',url,flush=True)
            print(run('-s',serial,'shell','am','start','-a','android.intent.action.VIEW','-d',url,'-p','com.oculus.browser'))
            active.add(serial)
        except subprocess.CalledProcessError as e:print(e)
    time.sleep(3)
