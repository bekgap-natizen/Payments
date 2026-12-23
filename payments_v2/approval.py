"""Payments 0.7.0 pilot 25 (628a8b9) — amount validation, pairing and sessions.
This derivative has no legacy listener, mail jobs, outbound workers or password login.
"""
import contextlib
import datetime as dt
import functools
import hashlib
import hmac
import re
import secrets
import sqlite3
from pathlib import Path
from urllib.parse import urlsplit
from flask import Flask, abort, g, jsonify, request

MAX_CENTS=10**13
def now(): return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
def today(): return (dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=3)).date().isoformat()
def fail(msg,code=400): abort(code,description=msg)
def name(v,maxlen=300):
    if not isinstance(v,str) or not 0<len(v.strip())<=maxlen: fail("Некорректное наименование")
    return v.strip()
def day(v):
    try:
        if not isinstance(v,str) or dt.date.fromisoformat(v).isoformat()!=v: raise ValueError
        return v
    except (ValueError,TypeError): fail("Некорректная дата")
def cents(v):
    if type(v) is not int or not 0<v<MAX_CENTS: fail("Некорректная сумма")
    return v
def normalize(raw):
    if not isinstance(raw,dict): fail("Неверный реестр")
    date=day(raw.get("date")); rows=raw.get("rows")
    if not isinstance(rows,list) or not 0<len(rows)<=3000: fail("Нет платежей или превышен размер реестра")
    clean=[]; keys=set(); total=0; doc_count=0
    for r in rows:
        if not isinstance(r,dict): fail("Неверная строка")
        org=name(r.get("org"),200); supplier=name(r.get("supplier")); key=(org,supplier)
        if key in keys: fail("Дубли поставщиков")
        keys.add(key)
        docs=r.get("documents")
        if not isinstance(docs,list) or not 0<len(docs)<=3000: fail("Нет входящих документов")
        doc_count+=len(docs)
        if doc_count>15000:fail("Слишком много документов в реестре")
        seen=set(); detail=[]; subtotal=0
        for d in docs:
            if not isinstance(d,dict): fail("Неверный документ")
            id_=name(d.get("id"),200)
            if id_ in seen: fail("Дубли документов")
            seen.add(id_)
            amount=cents(d.get("cents")); subtotal+=amount
            detail.append({"id":id_,"number":name(d.get("number") or "Без номера"),"date":day(d["date"]) if d.get("date") else None,"due":day(d["due"]) if d.get("due") else None,"cents":amount})
        if type(r.get("cents")) is not int or subtotal!=r.get("cents"): fail("Сумма документов не совпадает")
        clean.append({"org":org,"supplier":supplier,"cents":subtotal,"documents":detail})
        total+=subtotal
    if type(raw.get("totalCents")) is not int or total!=raw.get("totalCents") or total>=MAX_CENTS: fail("Итог реестра не совпадает")
    overview=raw.get("overview")
    if overview is not None:
        if not isinstance(overview,list) or len(overview)>15000:fail("Некорректный обзор")
        seen=set(); snapshot=[]; debt=0; due=0
        for row in overview:
            if not isinstance(row,dict):fail("Некорректная строка обзора")
            org=name(row.get("org"),200); supplier=name(row.get("supplier")); key=(org,supplier)
            d=row.get("debtCents"); u=row.get("dueCents")
            if key in seen or type(d) is not int or type(u) is not int or not 0<=u<=d<MAX_CENTS:fail("Некорректный долг обзора")
            seen.add(key); debt+=d; due+=u
            snapshot.append({"org":org,"supplier":supplier,"debtCents":d,"dueCents":u})
        lookup={(r["org"],r["supplier"]):r["debtCents"] for r in snapshot}
        if debt>=MAX_CENTS or due>=MAX_CENTS or any(r["cents"]>lookup.get((r["org"],r["supplier"]),-1) for r in clean):fail("Обзор не соответствует реестру")
        overview=snapshot
    return {"date":date,"rows":clean,"totalCents":total,"overview":overview}

SCHEMA="""
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, role TEXT NOT NULL, password TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS registers(id INTEGER PRIMARY KEY, date TEXT NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL, creator TEXT NOT NULL, created TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, UNIQUE(date,revision));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, register_id INTEGER NOT NULL REFERENCES registers(id), actor TEXT NOT NULL, event TEXT NOT NULL, created TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS subscriptions(endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id), user_id TEXT NOT NULL REFERENCES users(id), subscription TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, UNIQUE(event_id,subscription));
CREATE TABLE IF NOT EXISTS mail_jobs(register_id INTEGER PRIMARY KEY REFERENCES registers(id), state TEXT NOT NULL, force INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS invitations(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS login_limits(user_key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, until TEXT NOT NULL);
"""
def create_app(config=None):
    app=Flask(__name__,static_folder=None)
    app.config.update(config)
    origin=app.config["PUBLIC_ORIGIN"].rstrip("/")
    cookie_name = "volmax_v2_test"
    if (not config.get("DB") or app.config.get("AUTO_MAIL") or app.config.get("MAIL_SERVICE")):
        raise RuntimeError("Sandbox requires isolated storage and no mail")
    if not app.testing and not (origin=="http://127.0.0.1:8892") and (not origin.startswith("https://") or urlsplit(origin).path or not urlsplit(origin).hostname): raise RuntimeError("Set PAYMENTS_ORIGIN to the dedicated HTTPS origin")
    path=Path(app.config["DB"]);path.parent.mkdir(parents=True,exist_ok=True)
    def connection():
        con=sqlite3.connect(path,timeout=15,isolation_level=None);con.row_factory=sqlite3.Row;con.execute("PRAGMA foreign_keys=ON");return con
    with contextlib.closing(connection()) as con:con.executescript(SCHEMA);con.execute("PRAGMA journal_mode=WAL")
    def db():
        if "db" not in g:g.db=connection()
        return g.db
    @app.teardown_appcontext
    def close(_): 
        con=g.pop("db",None)
        if con:con.close()
    @contextlib.contextmanager
    def tx():
        con=db();con.execute("BEGIN IMMEDIATE")
        try:yield con;con.execute("COMMIT")
        except BaseException:con.execute("ROLLBACK");raise
    def digest(v):return hashlib.sha256(v.encode()).hexdigest()
    @app.before_request
    def auth():
        g.user=None
        token=request.cookies.get(cookie_name,"")
        if token:
            g.user=db().execute("SELECT u.id,u.role,s.csrf FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",(digest(token),now())).fetchone()
        if request.method not in ("GET","HEAD","OPTIONS"):
            if request.headers.get("Origin")!=origin:fail("Недоверенный источник запроса",403)
            if request.path != "/api/pair":
                if not g.user:fail("Войдите в приложение",401)
                if not hmac.compare_digest(request.headers.get("X-CSRF-Token",""),g.user["csrf"]):fail("Неверный токен запроса",403)
    @app.after_request
    def security(r):
        r.headers["Cache-Control"]="no-store";r.headers["X-Content-Type-Options"]="nosniff";r.headers["Referrer-Policy"]="no-referrer";r.headers["X-Frame-Options"]="DENY"
        r.headers["Content-Security-Policy"]="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
        if app.config["COOKIE_SECURE"]:r.headers["Strict-Transport-Security"]="max-age=31536000"
        return r
    @app.errorhandler(400)
    @app.errorhandler(401)
    @app.errorhandler(403)
    @app.errorhandler(404)
    @app.errorhandler(409)
    @app.errorhandler(413)
    @app.errorhandler(429)
    def error(e):return jsonify(error=e.description),e.code
    def authenticated():
        def wrap(fn):
            @functools.wraps(fn)
            def check(*a,**kw):
                if not g.user:fail("Войдите в приложение",401)
                return fn(*a,**kw)
            return check
        return wrap
    def body():
        v=request.get_json(silent=True)
        if not isinstance(v,dict):fail("Ожидается объект JSON")
        return v
    # Local admin creates random single-use invitations. No public invitation-creation endpoint.
    @app.post("/api/pair")
    def pair():
        token=body().get("code")
        if not isinstance(token,str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}",token):fail("Неверный код подключения",401)
        with tx() as con:
            invite=con.execute("SELECT i.user_id,u.role FROM invitations i JOIN users u ON u.id=i.user_id WHERE i.token=? AND i.expires>?",(digest(token),now())).fetchone()
            if not invite:fail("Код истёк или уже использован",401)
            con.execute("DELETE FROM invitations WHERE token=?",(digest(token),))
            session=secrets.token_urlsafe(32);csrf=secrets.token_urlsafe(32)
            expires=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(days=180)).isoformat(timespec="seconds")
            con.execute("INSERT INTO sessions VALUES(?,?,?,?)",(digest(session),invite["user_id"],csrf,expires))
        result=jsonify(id=invite["user_id"],role=invite["role"],csrf=csrf)
        result.set_cookie(cookie_name,session,max_age=15552000,httponly=True,secure=app.config["COOKIE_SECURE"],samesite="Strict",path="/")
        return result
    @app.post("/api/logout")
    @authenticated()
    def logout():
        with tx() as con:con.execute("DELETE FROM sessions WHERE token=?",(digest(request.cookies[cookie_name]),))
        r=jsonify(ok=True);r.delete_cookie(cookie_name,path="/",secure=app.config["COOKIE_SECURE"],samesite="Strict");return r
    @app.get("/api/me")
    @authenticated()
    def me():return jsonify(**dict(g.user),today=today())
    return app
