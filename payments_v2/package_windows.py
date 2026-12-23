"""Build a test-only package from a verified 0.7 portable runtime. No server executables reused."""
from pathlib import Path, PurePosixPath
import argparse
import io
import json
import zipfile

HERE=Path(__file__).resolve().parent
MODULES={'werkzeug','flask','jinja2','itsdangerous','blinker','markupsafe','waitress','click','colorama'}
ASSETS={'app.js','data.js','model.js','style.css','index.html','export.js','core.js',
        'volmax-mark.png','icon.svg','manifest.webmanifest'}

def create(runtime,output,settings=None):
    if 'data-storage="server"' not in (HERE/'dist/index.html').read_text(encoding='utf8'):
        raise ValueError('Run node payments_v2/build.mjs before packaging')
    with zipfile.ZipFile(runtime) as base:
        inner='VOLMAX-Server-Windows-Pilot.zip'
        data=io.BytesIO(base.read(inner)) if inner in base.namelist() else runtime
    with zipfile.ZipFile(data) as src,zipfile.ZipFile(output,'x',zipfile.ZIP_DEFLATED,compresslevel=7) as dst:
        for i in src.namelist():
            parts=PurePosixPath(i).parts
            if len(parts)<2 or parts[0]!='python' or '..' in parts or i.endswith(('/','.pyc')):continue
            if len(parts)>2 and (parts[1:3]!=('Lib','site-packages') or len(parts)<4 or parts[3].split('-')[0].lower() not in MODULES):continue
            if i=='python/python312._pth':continue
            dst.writestr(i,src.read(i))
        dst.writestr('python/python312._pth','python312.zip\r\n.\r\n..\\server\r\nLib\\site-packages\r\nimport site\r\n')
        for file in ('__init__.py','approval.py','server.py'):
            dst.write(HERE/file,'server/payments_v2/'+file)
        for file in sorted(ASSETS):
            dst.write(HERE/'dist'/file,'server/payments_v2/dist/'+file)
        if settings:
            source=json.loads(Path(settings).read_text(encoding='utf-8-sig'))
            if source['format']!='volmax-supplier-settings-v1':raise ValueError('Unknown format')
            terms={key:{'delay':s['delay'],'tracked':s['tracked']} for key,s in source['settings'].items()}
            priorities={key:p for key,p in source['priorities'].items() if key in terms and p in ('normal','blocked','critical')}
            dst.writestr('server/payments_v2/terms.json',json.dumps(dict(format=source['format'],settings=terms,priorities=priorities),ensure_ascii=False))
        for file in ('Start-Payments-2.cmd','START.txt'):
            dst.writestr(file,(HERE/file).read_text(encoding='utf8').replace('\n','\r\n').encode('ascii' if file.endswith('.cmd') else 'utf-8-sig'))
    with zipfile.ZipFile(output) as out:
        names=out.namelist()
        for item in ['python/python.exe','python/python312.zip','python/_sqlite3.pyd','python/Lib/site-packages/flask/__init__.py','python/Lib/site-packages/waitress/__init__.py']:
            assert item in names,item
        assert not any(n.lower().endswith(('.sqlite3','.xlsx','.log','.ps1','.vbs')) for n in names)
        assert not out.testzip()

if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('runtime')
    args.add_argument('output')
    args.add_argument('--settings')
    a=args.parse_args()
    create(a.runtime,a.output,a.settings)
