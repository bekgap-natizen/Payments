"""Windows launcher helpers. No credentials, only the configured ngrok origin."""
import json
import os
import shutil
import subprocess
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import build_opener, ProxyHandler

NGROK_API="http://127.0.0.1:4040/api/tunnels"
TARGET="http://127.0.0.1:8780"

def is_ngrok(origin):
    try:
        u=urlsplit(origin)
        return (u.scheme=="https" and not (u.username or u.password or u.port or u.path or u.query or u.fragment)
                and bool(u.hostname) and u.hostname.endswith((".ngrok-free.dev",".ngrok-free.app",".ngrok.app",".ngrok.dev",".ngrok.io")))
    except (ValueError,TypeError):return False

def get_tunnels():
    try:
        with build_opener(ProxyHandler({})).open(NGROK_API,timeout=1) as r:
            data=json.loads(r.read(1024*1024))
        return data["tunnels"] if isinstance(data.get("tunnels"),list) else None
    except (OSError,ValueError,KeyError,TypeError):return None

def matching_tunnel(origin,tunnels):
    for t in tunnels or []:
        if not isinstance(t,dict) or t.get("public_url","").rstrip("/")!=origin:continue
        addr=t.get("config",{}).get("addr","")
        if addr in (TARGET,"http://localhost:8780","localhost:8780","127.0.0.1:8780","8780"):
            return t
    return None

def ngrok_command(executable,origin):
    if not is_ngrok(origin):raise ValueError("Нужен сохранённый HTTPS-адрес ngrok")
    return [str(executable),"http",TARGET,"--url="+origin,"--inspect=false","--log=stdout","--log-level=warn"]

def locate_ngrok():
    path=shutil.which("ngrok.exe") or shutil.which("ngrok")
    if path:return path
    app=Path(os.environ.get("LOCALAPPDATA",""))/"Microsoft"/"WindowsApps"/"ngrok.exe"
    return str(app) if app.is_file() else None

class Tunnel:
    def __init__(self,home):
        self.home=Path(home)
        self.process=None
        self.lock=threading.Lock()
        self.message=""

    def status(self,origin):
        if not is_ngrok(origin):return "Внешний HTTPS-адрес: ручная настройка"
        t=matching_tunnel(origin,get_tunnels())
        if t is not None:
            if self.process and self.process.poll() is None:return "ngrok: запущен автоматически"
            return "ngrok: уже запущен отдельно. Перед рабочими данными перезапустите через сервер без инспекции."
        return self.message or "ngrok: соединение не подтверждено"

    def ensure(self,origin,timeout=15):
        if not is_ngrok(origin):return False
        with self.lock:
            tunnels=get_tunnels()
            if matching_tunnel(origin,tunnels) is not None:
                self.message=""
                return True
            if tunnels is not None:
                self.message="ngrok уже работает с другим адресом или портом. Проверьте его окно и настройки."
                return False
            if os.name!="nt":
                self.message="Автоматический запуск ngrok доступен в Windows."
                return False
            if self.process is None or self.process.poll() is not None:
                executable=locate_ngrok()
                if not executable:
                    self.message="ngrok не найден. Установите его и настройте токен в Windows, затем повторите."
                    return False
                try:
                    self.home.mkdir(parents=True,exist_ok=True)
                    with (self.home/"ngrok.log").open("wb") as log:
                        self.process=subprocess.Popen(ngrok_command(executable,origin),stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW)
                except OSError:
                    self.message="Не удалось запустить ngrok. Проверьте установку."
                    return False
            deadline=time.monotonic()+timeout
            while time.monotonic()<deadline:
                if matching_tunnel(origin,get_tunnels()) is not None:
                    self.message=""
                    return True
                if self.process.poll() is not None:break
                time.sleep(.4)
            self.message="ngrok: соединение не подтверждено. Проверьте интернет, токен и журнал ngrok.log в папке Mobile."
            return False

    def close(self):
        # Only our child; never stop an externally started agent.
        if self.process and self.process.poll() is None:
            self.process.terminate()

def create_shortcut(root):
    if os.name!="nt":raise ValueError("Ярлык доступен только в Windows")
    script=Path(root)/"Create-Desktop-Shortcut.vbs"
    if not script.is_file():raise ValueError("Файл создания ярлыка не найден. Распакуйте весь архив.")
    executable=Path(os.environ.get("SystemRoot",r"C:\Windows"))/"System32"/"wscript.exe"
    try:
        subprocess.run([str(executable),"//B","//Nologo",str(script),"--silent"],check=True,timeout=15,creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError,subprocess.SubprocessError) as exc:raise ValueError("Не удалось создать ярлык на рабочем столе") from exc

def launch_updater(root):
    if os.name!="nt":raise ValueError("Обновление доступно только в Windows")
    import tempfile
    script=Path(root)/"Update-Payments.ps1"
    if not script.is_file():raise ValueError("Файл обновления не найден")
    temp=Path(tempfile.mkdtemp(prefix="VOLMAX-update-launch-"))
    copy=temp/script.name
    shutil.copyfile(script,copy)
    executable=Path(os.environ.get("SystemRoot",r"C:\Windows"))/"System32"/"WindowsPowerShell"/"v1.0"/"powershell.exe"
    subprocess.Popen([str(executable),"-NoProfile","-ExecutionPolicy","Bypass","-File",str(copy)],cwd=temp,creationflags=subprocess.CREATE_NEW_CONSOLE)
