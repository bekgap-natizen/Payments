"""Isolated test host. No Windows services, tunnels, notifications, SMTP or production paths."""
import datetime as dt
import getpass
import hashlib
import json
import os
import secrets
import sqlite3
import threading
import webbrowser
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit

from flask import g, jsonify, request, send_from_directory, redirect
from .approval import create_app, normalize, now, day, fail, name, MAX_CENTS

ROOT = Path(__file__).resolve().parent
ORIGIN = "http://127.0.0.1:8892"
STATIC = {"icon.svg","manifest.webmanifest","index.html", "volmax-mark.png", "core.js", "export.js", "style.css", "model.js", "data.js", "app.js"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS v2_runs(day TEXT PRIMARY KEY, record TEXT NOT NULL, summary TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS v2_terms(pair TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS v2_audit(id INTEGER PRIMARY KEY, entry TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS v2_frozen(day TEXT, revision INTEGER, record TEXT NOT NULL, PRIMARY KEY(day,revision));
"""
def dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)

def check(value, msg="Некорректные данные"):
    if not value:
        fail(msg)

def money(x):
    check(type(x) is int and 0 <= x < MAX_CENTS, "Некорректная сумма")
    return x

def verify_term(v):
    check(isinstance(v,dict) and type(v.get("tracked")) is bool and type(v.get("delay")) is int
          and 0 <= v["delay"] <= 3650 and v.get("priority") in ("normal","blocked","critical"), "Проверьте отсрочку")

def locked_parts(r):
    return (r["day"], r["source"], r["checks"], r["rows"],
            [(v["org"],v["supplier"],v["debt"],v["block"],
              [(d["id"],d["date"],d["number"],d["cap"],d["initial"]) for d in v["docs"]])
             for v in r["vendors"]])

def inspect_run(r):
    date = day(r["day"])
    name(r["source"], 500)
    check(isinstance(r["checks"],list) and type(r["rows"]) is int and r["rows"] >= 0)
    check(isinstance(r["vendors"],list) and 0 < len(r["vendors"]) <= 15000)
    pairs, overview, rows = set(), [], []
    total = 0
    for v in r["vendors"]:
        verify_term(v)
        org, supplier = name(v["org"],200),name(v["supplier"])
        key = (" ".join(org.casefold().split())," ".join(supplier.casefold().split()))
        check(key not in pairs, "Дубли поставщиков")
        pairs.add(key)
        check(isinstance(v["block"],str) and isinstance(v["docs"],list))
        debt = money(v["debt"])
        ids, selected, numbers = set(), [], set()
        subtotal = allocated = due_sum = 0
        for d in v["docs"]:
            ref = name(d["id"],200)
            check(ref not in ids, "Дубли документов")
            ids.add(ref)
            number = name(d["number"])
            incoming = day(d["date"]) if d["date"] else None
            if (incoming, number.casefold()) in numbers and number != "Без номера":
                check(v["block"], "Совпадают номер и дата накладной")
            numbers.add((incoming, number.casefold()))
            check(v["block"] or incoming and incoming <= date, "Проверьте входящую дату")
            due = (dt.date.fromisoformat(incoming) + dt.timedelta(days=v["delay"])).isoformat() if incoming else None
            cap, pay = money(d["cap"]), money(d["pay"])
            allocated += cap
            check(0 < cap and pay <= cap and money(d["initial"]) <= cap, "Превышен остаток накладной")
            check(type(d.get("manual")) is bool and isinstance(d["to"],str))
            if pay or d["to"]:
                check(v["tracked"] and not v["block"] and incoming, "Требуется сверка")
            if d["to"]:
                check(day(d["to"]) > date and dt.date.fromisoformat(d["to"]).weekday() in (0,2,4)
                      and pay < cap, "Некорректный перенос")
            if due and due <= date:
                due_sum += cap
            if pay:
                subtotal += pay
                selected.append(dict(id=ref,number=number,date=incoming,due=due,cents=pay))
        check(subtotal <= allocated <= debt and (allocated == debt or v["block"]), "Проверьте остаток по 1С")
        if v["tracked"]:
            overview.append(dict(org=org,supplier=supplier,debtCents=debt,dueCents=due_sum))
        if subtotal:
            rows.append(dict(org=org,supplier=supplier,cents=subtotal,documents=selected))
            total += subtotal
    check(total < MAX_CENTS and isinstance(r["limits"],list))
    for lim in r["limits"]:
        name(lim["org"]); money(lim["limit"])
    return dict(date=date,rows=rows,totalCents=total,overview=overview)

def version(con):
    return con.execute("SELECT COALESCE(MAX(id),0) FROM v2_audit").fetchone()[0]

def snapshot(con, date):
    result = con.execute("SELECT record FROM v2_runs WHERE day=?", (date,)).fetchone() if date else None
    if not result:
        result = con.execute("SELECT record FROM v2_runs ORDER BY day DESC LIMIT 1").fetchone()
    return dict(version=version(con),run=json.loads(result[0]) if result else None,
                days=[json.loads(i[0]) for i in con.execute("SELECT summary FROM v2_runs ORDER BY day DESC")],
                terms={i[0]:json.loads(i[1]) for i in con.execute("SELECT pair,value FROM v2_terms")},
                events=[json.loads(i[0]) for i in con.execute("SELECT entry FROM v2_audit ORDER BY id DESC")])

def mutate(con, data, actor):
    if type(data.get("version")) is not int or data["version"] != version(con):
        fail("Реестр уже изменился. Обновите страницу и повторите действие.",409)
    action = data["action"]
    check(action in ("import","terms","edit","budget","submit","approve","return"))
    note = data.get("note","")
    check(isinstance(note,str) and len(note)<=2000)
    changes = data.get("terms",{})
    check(isinstance(changes,dict) and len(changes)<=30000 and (not changes or action=="terms"))
    for pair, term in changes.items():
        check("¦" in pair and len(pair)<=1000)
        verify_term(term)
        con.execute("INSERT OR REPLACE INTO v2_terms VALUES(?,?)",(pair,dump(term)))
    r = data.get("run")
    if not r:
        check(action=="terms" and changes)
        entry=dict(day="",rev=0,actor=actor,action=action,note=note,value=0,at=now())
        con.execute("INSERT INTO v2_audit(entry) VALUES(?)",(dump(entry),))
        return ""
    date = day(r["day"])
    saved = con.execute("SELECT record,summary FROM v2_runs WHERE day=?",(date,)).fetchone()
    old = json.loads(saved[0]) if saved else None
    before = json.loads(saved[1])["value"] if saved else 0
    previous = con.execute("SELECT id,revision,status FROM registers WHERE date=? ORDER BY revision DESC LIMIT 1",(date,)).fetchone()
    last = previous[1] if previous else 0
    if action=="import":
        check(not old or old["status"] in ("draft","returned"), "Срез защищён. Реестр уже отправлен.")
        r.update(status="draft",rev=last+1,reason="")
    else:
        check(old and old["rev"]==r["rev"] and old["status"]==r["status"],"Версия изменилась")
        if action in ("approve","return","submit"):
            check(old==r,"Для решения необходим сохранённый реестр")
        else:
            check(old["status"] in ("draft","returned"),"Верните реестр на доработку")
            check(locked_parts(old)==locked_parts(r),"Изменились исходные данные 1С")
            check(old["reason"]==r["reason"])
            if action!="terms":
                check(all((a["delay"],a["tracked"],a["priority"])==(b["delay"],b["tracked"],b["priority"])
                          for a,b in zip(old["vendors"],r["vendors"])))
    p = inspect_run(r)
    if action=="submit":
        check(old["status"] in ("draft","returned") and (not previous or previous[2]=="returned"),
              "На эту дату уже есть реестр")
        p = normalize(p)
        r.update(rev=last+1,status="pending",reason="")
        rid = con.execute("INSERT INTO registers(date,revision,status,payload,creator,created) VALUES(?,?,?,?,?,?)",
                          (date,r["rev"],"pending",dump(p),actor,now())).lastrowid
        con.execute("INSERT INTO v2_frozen VALUES(?,?,?)",(date,r["rev"],dump(r)))
        con.execute("INSERT INTO events(register_id,actor,event,created) VALUES(?,?,?,?)",(rid,actor,"submitted",now()))
    if action in ("approve","return"):
        check(previous and previous[2]=="pending" and r["status"]=="pending" and r["rev"]==last, "Решение уже принято")
        if action=="return":
            check(note.strip(),"Укажите причину возврата")
        frozen=con.execute("SELECT record FROM v2_frozen WHERE day=? AND revision=?",(date,last)).fetchone()
        check(frozen and json.loads(frozen[0])==r,"Состав реестра изменён")
        r.update(status="approved" if action=="approve" else "returned",reason=note)
        con.execute("UPDATE registers SET status=?,version=version+1 WHERE id=?",(r["status"],previous[0]))
        con.execute("INSERT INTO events(register_id,actor,event,created,note) VALUES(?,?,?,?,?)",
                    (previous[0],actor,r["status"],now(),note))
    info=dict(day=date,rev=r["rev"],status=r["status"],value=p["totalCents"],count=len(p["rows"]))
    entry=dict(**info,at=now(),before=before,actor=actor,note=note,action=action)
    con.execute("INSERT OR REPLACE INTO v2_runs VALUES(?,?,?)",(date,dump(r),dump(info)))
    con.execute("INSERT INTO v2_audit(entry) VALUES(?)",(dump(entry),))
    return date

def database_path():
    root = Path(os.environ["LOCALAPPDATA"]) if os.name=="nt" else Path.home()/".local"/"share"
    return root/"VOLMAX"/"Payments2-Test"/"lab.sqlite3"

def make_app(path, static=None, origin=ORIGIN, seed=None):
    if path.is_symlink() or path.parent.is_symlink() or path.name!="lab.sqlite3" or path.parent.name!="Payments2-Test":
        raise RuntimeError("Only a dedicated Payments2-Test/lab.sqlite3 database is supported")
    web = static or ROOT/"dist"
    app=create_app(dict(V2_SANDBOX=True,DB=str(path),PUBLIC_ORIGIN=origin,COOKIE_SECURE=origin!=ORIGIN,
                        AUTO_MAIL=False,MAIL_SERVICE=None,MAX_CONTENT_LENGTH=16*1024*1024))
    app.json.ensure_ascii=False
    def connect():
        return sqlite3.connect(path,timeout=10,isolation_level=None)
    with closing(connect()) as con:
        con.executescript(SCHEMA)
        if seed and seed.is_file() and not con.execute("SELECT 1 FROM v2_terms").fetchone():
            raw=json.loads(seed.read_text(encoding="utf-8-sig"))
            if raw.get("format")!="volmax-supplier-settings-v1":
                raise ValueError("Invalid terms file")
            con.execute("BEGIN IMMEDIATE")
            for key,term in raw["settings"].items():
                t=dict(tracked=term["tracked"],delay=term["delay"],priority=raw["priorities"].get(key,"normal"))
                verify_term(t)
                con.execute("INSERT INTO v2_terms VALUES(?,?)",(key,dump(t)))
            con.commit()
    # Restrict the inherited server to pairing and sessions. No 0.7 desktop, mail or push routes.
    def restrict():
        if request.host != urlsplit(origin).netloc:
            fail("Неверный адрес",403)
        if request.path not in {"/","/api/pair","/api/me","/api/logout","/v2/state","/v2/version","/v2/history"} and not request.path.startswith("/lab/"):
            fail("Отключено в тестовой версии",404)
    app.before_request_funcs[None].insert(0,restrict)
    app.add_url_rule("/", "index", lambda:redirect("/lab/"))
    @app.get("/lab/")
    @app.get("/lab/<file>")
    def assets(file="index.html"):
        if file not in STATIC:fail("Не найдено",404)
        return send_from_directory(web,file)
    @app.route("/v2/state",methods=["POST","GET"])
    @app.get("/v2/history")
    @app.get("/v2/version")
    def state():
        if not g.user:fail("Подключите устройство",401)
        with closing(connect()) as con:
            if request.path=="/v2/history":
                date=request.args.get("day")
                if date:
                    revision=request.args.get("rev",type=int)
                    row=con.execute("SELECT payload,status FROM registers WHERE date=? AND revision=?", (day(date),revision)).fetchone()
                    if not row: fail("Версия не найдена",404)
                    p=json.loads(row[0])
                    return jsonify(rows=p["rows"],status=row[1],value=p["totalCents"])
                org=name(request.args.get("org"),200)
                supplier=name(request.args.get("supplier"))
                runs=[]
                for date,rev,payload in con.execute("SELECT date,revision,payload FROM registers WHERE status='approved' ORDER BY date DESC"):
                    for row in json.loads(payload)["rows"]:
                        if row["org"]==org and row["supplier"]==supplier:
                            runs.append(dict(day=date,rev=rev,cents=row["cents"]))
                return jsonify(runs=runs)
            if request.path=="/v2/version":
                return jsonify(version=version(con))
            if request.method=="POST":
                data=request.get_json(silent=True)
                check(isinstance(data,dict))
                con.execute("BEGIN IMMEDIATE")
                try:date=mutate(con,data,g.user["id"])
                except (KeyError,AttributeError,TypeError,ValueError,OverflowError):
                    fail("Некорректные поля реестра")
            else:
                date=request.args.get("day","")
                con.execute("BEGIN")
            result=snapshot(con,date)
            con.commit()
            return jsonify(result)
    return app

def invite(path,user):
    code=secrets.token_urlsafe(32)
    expires=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=15)).isoformat(timespec="seconds")
    with closing(sqlite3.connect(path)) as con:
        con.execute("INSERT OR IGNORE INTO users VALUES(?,?,?)",(user,"member",""))
        con.execute("DELETE FROM invitations WHERE expires<=?",(now(),))
        con.execute("INSERT INTO invitations VALUES(?,?,?)",(hashlib.sha256(code.encode()).hexdigest(),user,expires))
        con.commit()
    return code

def main():
    from waitress import create_server
    import argparse
    parser=argparse.ArgumentParser(description="Isolated Payments 2.0 test host")
    parser.add_argument("--origin",default=ORIGIN,help="Dedicated test HTTPS proxy origin")
    parser.add_argument("--invite",help="Generate a single-use link for an additional tester")
    parser.add_argument("--revoke",help="End the tester's sandbox sessions and invitations")
    args=parser.parse_args()
    path=database_path()
    origin=args.origin.rstrip("/")
    url_parts=urlsplit(origin)
    if origin!=ORIGIN and (url_parts.scheme!="https" or not url_parts.hostname or url_parts.username or
                           url_parts.password or url_parts.path or url_parts.query or url_parts.fragment):
        parser.error("Use a dedicated HTTPS origin without a path")
    app=make_app(path,origin=origin,seed=ROOT/"terms.json")
    if args.revoke:
        with closing(sqlite3.connect(path)) as con:
            con.execute("DELETE FROM sessions WHERE user_id=?",(args.revoke,))
            con.execute("DELETE FROM invitations WHERE user_id=?",(args.revoke,))
            con.commit()
        return
    if args.invite:
        print(origin+"/lab/#pair="+invite(path,args.invite))
        return
    http=create_server(app,host="127.0.0.1",port=8892,threads=4)
    url=origin+"/lab/#pair="+invite(path,getpass.getuser())
    print("VOLMAX Payments 2.0 TEST | 127.0.0.1:8892 | Ctrl+C to stop")
    print("Test only. If your browser did not open, use this single-use URL privately:",url,sep="\n")
    threading.Timer(.5,webbrowser.open,args=[url]).start()
    http.run()

if __name__=="__main__":
    main()
