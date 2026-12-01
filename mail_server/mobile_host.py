"""Optional local companion. The existing Mail Server remains bound to 127.0.0.1.
Only the separate approval listener on 127.0.0.1:8780 may be proxied over HTTPS.
Local setup and invitation creation never run on that listener.
"""
import base64
from contextlib import closing
import datetime as dt
import hashlib
import io
import json
import os
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit
from desktop_tools import Tunnel, is_ngrok

PORT=8780
import re
import unicodedata

def validate_login(login):
    if not isinstance(login,str):raise ValueError("Укажите персональный логин")
    login=unicodedata.normalize("NFC",login).strip()
    if not re.fullmatch(r"[\w][\w .@-]{1,59}",login) or login.casefold() in {"volmax server","accountant","director","commercial"}:
        raise ValueError("Укажите персональный логин от 2 до 60 символов: буквы, цифры, пробел, точка, @, дефис или подчёркивание")
    return login
host=None

class MobileHost:
    def __init__(self,home,mail_service,root=None):
        self.home=Path(home)/"Mobile"
        self.home.mkdir(parents=True,exist_ok=True)
        self.config=self.home/"mobile.json"
        self.db=self.home/"approval.sqlite3"
        self.root=Path(root or Path(__file__).resolve().parent)
        self.mail=mail_service
        self.origin=""
        self.running=False
        self.error=""
        self.lock=threading.RLock()
        self.operations=threading.Lock()
        self.stopping=False
        self.tunnel=Tunnel(self.home)

    def status(self):
        return {"origin":self.origin,"running":self.running,"error":self.error,"port":PORT,"tunnel":self.tunnel.status(self.origin) if self.origin else "ngrok: не настроен"}

    def load(self):
        if self.config.exists():
            try:self.start(json.loads(self.config.read_text(encoding="utf8"))["origin"])
            except Exception as exc:
                self.error="Мобильная часть не запущена: "+str(exc)[:200]

    def start(self,origin):
        if not isinstance(origin,str):raise ValueError("Укажите HTTPS-адрес")
        origin=origin.strip().rstrip("/")
        u=urlsplit(origin)
        if u.scheme!="https" or not u.hostname or u.username or u.password or u.path or u.query or u.fragment or any(c.isspace() for c in origin):
            raise ValueError("Нужен отдельный адрес HTTPS, без пути")
        with self.lock:
            if self.running:
                if origin!=self.origin:raise ValueError("Для смены адреса сначала остановите сервер")
                self.tunnel.ensure(origin)
                return self.status()
            from cryptography.hazmat.primitives.asymmetric import ec
            from cryptography.hazmat.primitives import serialization
            from waitress import create_server
            from approval_server.app import create_app
            from approval_server.push_worker import run
            keyfile=self.home/"vapid.pem"
            if keyfile.exists():
                key=serialization.load_pem_private_key(keyfile.read_bytes(),password=None)
            else:
                key=ec.generate_private_key(ec.SECP256R1())
                keyfile.write_bytes(key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
            public=base64.urlsafe_b64encode(key.public_key().public_bytes(serialization.Encoding.X962,serialization.PublicFormat.UncompressedPoint)).decode().rstrip("=")
            os.environ.update(PAYMENTS_DB=str(self.db),PAYMENTS_ORIGIN=origin,PAYMENTS_VAPID_PUBLIC=public,PAYMENTS_VAPID_PRIVATE=str(keyfile),PAYMENTS_VAPID_SUBJECT=origin)
            app=create_app({"DB":str(self.db),"PUBLIC_ORIGIN":origin,"DIST":str(self.root/"dist"),"MAIL_SERVICE":self.mail,"AUTO_MAIL":True})
            from flask import g, request, jsonify
            @app.before_request
            def update_gate():
                if request.method in ("GET","HEAD","OPTIONS"):return
                self.operations.acquire()
                g.volmax_operation=True
                if self.stopping:return jsonify(error="Сервер обновляется. Повторите после запуска."),503
            @app.teardown_request
            def release_gate(_):
                if g.pop("volmax_operation",False):self.operations.release()
            server=create_server(app,host="127.0.0.1",port=PORT,threads=4)
            app.extensions["recover_auto_mail"]()
            self.config.write_text(json.dumps({"origin":origin},ensure_ascii=False),encoding="utf8")
            self.origin=origin;self.running=True;self.error=""
            def serve():
                try:server.run()
                except Exception as exc:self.error="Мобильная часть остановилась: "+str(exc)[:200]
                finally:self.running=False
            def push():
                try:run()
                except Exception as exc:self.error="Push-служба не работает: "+str(exc)[:200]
            threading.Thread(target=serve,name="mobile-http",daemon=True).start()
            threading.Thread(target=push,name="mobile-push",daemon=True).start()
            def mail_loop():
                while True:
                    try:
                        with self.operations:
                            if self.stopping:return
                            app.extensions["process_auto_mail"]()
                    except Exception:self.error="Проверьте очередь автоматической отправки."
                    time.sleep(2)
            threading.Thread(target=mail_loop,name="automatic-mail",daemon=True).start()
            self.tunnel.ensure(origin)
            return self.status()

    def quiesce(self):
        if not self.operations.acquire(blocking=False):raise ValueError("Есть активная операция. Повторите после её завершения.")
        try:
            if self.db.exists():
                with closing(sqlite3.connect(self.db,timeout=3)) as con:
                    tables={r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                    if "mail_jobs" in tables and con.execute("SELECT 1 FROM mail_jobs WHERE state IN ('queued','sending') LIMIT 1").fetchone():
                        raise ValueError("Есть реестры в очереди почты. Дождитесь окончания отправки.")
            self.stopping=True
        finally:self.operations.release()

    def retry_tunnel(self):
        if not self.running or not is_ngrok(self.origin):raise ValueError("Сначала настройте HTTPS-адрес ngrok")
        self.tunnel.ensure(self.origin)
        return self.status()

    def invite(self,login):
        login=validate_login(login)
        if not self.running:raise ValueError("Сначала настройте HTTPS-адрес мобильной части")
        import qrcode
        from werkzeug.security import generate_password_hash
        token=secrets.token_urlsafe(32)
        expires=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=15)).isoformat(timespec="seconds")
        with sqlite3.connect(self.db,timeout=15) as con:
            con.execute("PRAGMA foreign_keys=ON")
            con.execute("INSERT OR IGNORE INTO users VALUES(?,?,?)",(login,"member",generate_password_hash(secrets.token_urlsafe(32))))
            con.execute("DELETE FROM invitations WHERE user_id=? OR expires<=?",(login,dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")))
            con.execute("INSERT INTO invitations VALUES(?,?,?)",(hashlib.sha256(token.encode()).hexdigest(),login,expires))
        link=self.origin+"/#pair="+token
        img=qrcode.make(link);buf=io.BytesIO();img.save(buf,format="PNG")
        return {"login":login,"code":token,"link":link,"qr":"data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode("ascii")}

    def revoke(self,login):
        if login in ("accountant","director","commercial"):pass # revoke old pilot identities
        else:login=validate_login(login)
        if not self.db.exists():return {"ok":True}
        with sqlite3.connect(self.db,timeout=15) as con:
            for table in ("invitations","sessions","subscriptions"):
                con.execute("DELETE FROM "+table+" WHERE user_id=?",(login,))
        return {"ok":True}

def attach(home,service):
    global host
    host=MobileHost(home,service)
    host.load()
    return host

def panel():
    if host is None:return ""
    # This HTML is inserted only into the existing localhost setup page.
    from html import escape
    st=host.status()
    return """<hr><h2>Мобильное приложение</h2><p>ВОЛМАКС Платежи · """+("запущено" if st["running"] else "не настроено")+"""</p><small>Почтовый сервер не публикуется в интернете. Мобильный модуль слушает отдельный локальный порт 8780. Один раз подключите HTTPS-адрес через свой маршрутизатор или обратный прокси.</small><label>HTTPS-адрес мобильного приложения</label><input id="mobile-origin" placeholder="https://..." value=" """+escape(st["origin"],quote=True)+""""><button id="mobile-start">Подключить мобильный модуль</button><p><b>"""+escape(st["tunnel"])+"""</b></p><button id="ngrok-retry" style="background:#526776">Проверить / запустить ngrok</button><small>При сохранённом адресе ngrok запускается автоматически. Токен берётся из уже настроенного ngrok. Порт 8765 не публикуется.</small><p>"""+escape(st["error"])+"""</p><label>Персональный логин</label><input id="mobile-login" maxlength="60" placeholder="Имя Фамилия или рабочий логин"><small>Один и тот же логин используйте на своих устройствах. Все пользователи имеют одинаковые права. Для отзыва старой привязки введите accountant, director или commercial.</small><button id="mobile-invite">Подключить устройство (QR)</button><button id="mobile-revoke" style="background:#526776">Отозвать подключения пользователя</button><div id="mobile-result" style="overflow-wrap:anywhere"></div><img id="mobile-qr" alt="QR-код подключения" hidden style="width:100%;max-width:280px"><script>
window.addEventListener('DOMContentLoaded',()=>{
 const out=document.getElementById('mobile-result'),qr=document.getElementById('mobile-qr'),login=()=>document.getElementById('mobile-login').value.trim();
 document.getElementById('mobile-start').onclick=async()=>{try{await call('/local/mobile/start',{origin:document.getElementById('mobile-origin').value.trim()});location.reload()}catch(e){out.textContent=e.message}};
 document.getElementById('ngrok-retry').onclick=async()=>{out.textContent='Проверяем ngrok…';try{const data=await call('/local/mobile/tunnel',{});out.textContent=data.tunnel}catch(e){out.textContent=e.message}};
 document.getElementById('mobile-invite').onclick=async()=>{try{const data=await call('/local/mobile/invite',{login:login()});qr.src=data.qr;qr.hidden=false;out.replaceChildren();const p=document.createElement('p');p.textContent=data.login+' · QR и код действуют 15 минут, только один раз.';const a=document.createElement('a');a.href=data.link;a.textContent='Открыть ссылку подключения';const code=document.createElement('p');code.textContent='Код: '+data.code;const copy=document.createElement('button');copy.textContent='Скопировать код';copy.onclick=()=>navigator.clipboard.writeText(data.code).catch(()=>{});out.append(p,a,code,copy)}catch(e){out.textContent=e.message}};
 document.getElementById('mobile-revoke').onclick=async()=>{if(!confirm('Отозвать все подключения выбранного сотрудника?'))return;try{await call('/local/mobile/revoke',{login:login()});qr.hidden=true;out.textContent='Подключения отозваны.'}catch(e){out.textContent=e.message}};
});
</script>"""
