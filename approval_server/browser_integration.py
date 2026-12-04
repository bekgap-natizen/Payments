"""Run explicitly with Playwright, never with real financial records."""
import tempfile, sqlite3, threading, socket
from pathlib import Path
from werkzeug.serving import make_server
from werkzeug.security import generate_password_hash
from playwright.sync_api import sync_playwright, expect
from approval_server.app import create_app

def run():
    with tempfile.TemporaryDirectory() as tmp:
        db=str(Path(tmp)/"approval.sqlite3")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        origin=f"http://127.0.0.1:{port}"
        class FakeMail:
            def __init__(self):self.calls=[]
            def send(self,payload,force=False):
                self.calls.append(payload)
                return {"ok":True,"status":"accepted"}
        mail=FakeMail()
        app=create_app({"TESTING":True,"DB":db,"PUBLIC_ORIGIN":origin,"COOKIE_SECURE":False,"AUTO_MAIL":True,"MAIL_SERVICE":mail})
        with sqlite3.connect(db) as con:
            for role in ("accountant","director","commercial"):
                con.execute("INSERT INTO users VALUES(?,?,?)",(role,role,generate_password_hash("example-test-password")))
        server=make_server("127.0.0.1",port,app,threaded=True)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(headless=True,args=["--no-sandbox"])
                def login(role,mobile=False):
                    page=browser.new_page(viewport={"width":390 if mobile else 1280,"height":844})
                    page.on("pageerror",lambda err: print("BROWSER ERROR:",err,flush=True))
                    page.set_default_timeout(8000)
                    page.goto(origin)
                    page.locator("#login-name").fill(role);page.locator("#login-password").fill("example-test-password")
                    page.locator("#login button").click()
                    expect(page.get_by_role("heading",name="Обзор платежей")).to_be_visible()
                    return page
                pc=login("accountant")
                pc.get_by_role("link",name="Рабочее место").click()
                expect(pc.locator("#page-import")).to_be_visible()
                pc.evaluate("""async () => {
                  const store='volmax-payments-prototype-v1',date='2026-01-20';
                  const receipt=(row,amount)=>({kind:'receipt',row,incomingNumber:'TEST-'+row,incomingDate:'2025-12-01',amountCents:-amount});
                  const sup=(name,amount,row)=>({name,documents:[receipt(row,amount)],reportedBalanceCents:-amount});
                  const orgs=[{name:'Example Org',suppliers:[sup('Example Vendor',250000000,1),sup('Second Vendor',100000000,2)]}];
                  const settings=Object.fromEntries(orgs.flatMap(o=>o.suppliers.map(s=>[PaymentCore.supplierKey(o.name,s.name),{tracked:true,delay:s.name==='Second Vendor'?365:0}])));
                  localStorage.setItem(store+'-settings',JSON.stringify(settings));localStorage.setItem(store+'-selected-date',JSON.stringify(date));
                  await new Promise((resolve,reject)=>{const req=indexedDB.open(store,1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction('snapshots','readwrite');tx.objectStore('snapshots').put({date,name:'Synthetic test',fingerprint:'fixture',organizations:orgs,errors:[],audit:{orgs:1,suppliers:2,docs:2,missingDates:0}});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);};});
                }""")
                pc.goto(origin+"/desktop/#payments");pc.reload()
                expect(pc.locator("#submit-approval")).to_be_visible()
                pc.locator("#submit-approval").click();pc.locator("[data-dialog-ok]").click()
                expect(pc.get_by_role("heading",name="Платежи на дату")).to_be_visible()
                commercial=login("commercial",True);director=login("director",True)
                expect(commercial.get_by_role("link",name="Рабочее место")).to_be_visible()
                expect(pc.get_by_role("button",name="Утвердить реестр")).to_be_visible()
                expect(commercial.locator(".kpis .value").nth(0)).to_contain_text("3")
                expect(commercial.locator(".kpis .badge")).to_have_text("На согласовании")
                commercial.locator(".org-name").click()
                expect(commercial.locator(".supplier-lines")).to_contain_text("Second Vendor")
                commercial.get_by_role("button",name="Согласование").click()
                expect(commercial.locator(".total-head .badge")).to_have_count(2)
                expect(commercial.locator(".total-head .badge").first).to_have_text("На согласовании")
                # A return and resubmission creates a NEW registry ID, not just a version bump.
                director.get_by_role("button",name="Согласование").click()
                expect(director.locator("h1[data-current-register]")).to_be_visible()
                old_id=int(director.locator("h1[data-current-register]").get_attribute("data-current-register"))
                director.get_by_role("button",name="На доработку").click()
                director.locator("#decision-note").fill("Test revision")
                director.get_by_role("button",name="Вернуть на доработку").click()
                expect(commercial.locator(".total-head .badge").first).to_have_text("На доработке",timeout=12000)
                new_id=pc.evaluate("""async oldId=>{
                    const me=await (await fetch('/api/me')).json();
                    const r=await (await fetch('/api/registers/'+oldId)).json();
                    const p=r.payload;
                    p.rows[0].documents[0].cents-=100000;
                    p.rows[0].cents-=100000;p.totalCents-=100000;
                    const res=await fetch('/api/registers',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':me.csrf},body:JSON.stringify(p)});
                    if(!res.ok)throw Error(await res.text());return (await res.json()).id;
                }""",old_id)
                assert new_id!=old_id
                # Simulate return to a suspended home-screen app, without a page reload.
                commercial.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                expect(commercial.locator(".total-head .badge").first).to_have_text("На согласовании",timeout=12000)
                expect(commercial.locator("h1[data-current-register]")).to_have_attribute("data-current-register",str(new_id))
                expect(commercial.locator("h1[data-current-register]")).to_have_attribute("data-current-total","249900000")
                # A stale push deep link must resolve to the latest revision of that date.
                director.goto(origin+"/?register="+str(old_id))
                expect(director.locator("h1[data-current-register]")).to_have_attribute("data-current-register",str(new_id))
                expect(director.locator(".total-head .badge").first).to_have_text("На согласовании")
                commercial.get_by_role("button",name="Утвердить реестр").click()
                expect(commercial.locator(".total-head .badge").last).to_have_text("Утверждено")
                assert app.extensions["process_auto_mail"]()
                assert not app.extensions["process_auto_mail"]()
                assert len(mail.calls)==1 and mail.calls[0]["totalCents"]==249900000
                expect(pc.get_by_text("Письмо отправлено (SMTP принял)",exact=True).first).to_be_visible(timeout=12000)
                expect(pc.get_by_role("button",name="Отправить по почте")).to_have_count(0)
                commercial.get_by_role("button",name="Обзор").click()
                expect(commercial.locator(".kpis .badge")).to_have_text("Утверждено")
                expect(director.locator(".total-head .badge").first).to_have_text("Утверждено",timeout=12000)
                expect(director.get_by_role("button",name="Утвердить реестр")).to_have_count(0)
                expect(director.locator(".total-head .badge").first).to_have_text("Утверждено")
                director.get_by_role("button",name="История").click()
                expect(director.locator(".record")).to_have_count(2)
                expect(director.locator(".record").first).to_contain_text("Утвердил: commercial")
                # Older pending drafts must never displace the latest date in the default view.
                older_id=pc.evaluate("""async id=>{
                    const me=await (await fetch('/api/me')).json();
                    const r=await (await fetch('/api/registers/'+id)).json();
                    const payload={...r.payload,date:'2026-01-19'};
                    const res=await fetch('/api/registers',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':me.csrf},body:JSON.stringify(payload)});
                    if(!res.ok)throw Error(await res.text());return (await res.json()).id;
                }""",new_id)
                director.get_by_role("button",name="Обзор").click()
                expect(director.locator(".kpis .badge")).to_have_text("Утверждено")
                expect(director.get_by_text("Есть незавершённые реестры за предыдущие даты")).to_be_visible()
                director.get_by_role("button",name="Согласование").click()
                expect(director.locator("h1[data-current-register]")).to_have_attribute("data-current-register",str(new_id))
                expect(director.get_by_role("button",name="Утвердить реестр")).to_have_count(0)
                director.goto(origin+"/?register="+str(older_id))
                expect(director.locator("h1[data-current-register]")).to_have_attribute("data-current-register",str(older_id))
                expect(director.get_by_text("Реестр за предыдущую дату: 19.01.2026")).to_be_visible()
                director.get_by_role("button",name="К последнему реестру").click()
                expect(director.locator("h1[data-current-register]")).to_have_attribute("data-current-register",str(new_id))
                browser.close()
        finally:server.shutdown();server.server_close()
    print("PASS mobile browser: desktop 0.6.13 submission, overview, both directors, approval badges, history, automatic email and PC refresh")
if __name__=="__main__":run()
