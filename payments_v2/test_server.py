import copy
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from .server import make_app, ORIGIN, invite

def sample():
    doc=dict(id="id1",number="T1",cap=10001,initial=10001,pay=10001,
             date="2026-12-01",to="",manual=False)
    v=dict(org="Test A",supplier="Test A",delay=10,debt=10001,block="",tracked=True,
           priority="normal",docs=[doc])
    return dict(day="2026-12-23",rev=1,reason="",status="draft",source="sample.xlsx",rows=1,
                vendors=[v],checks=[],limits=[])

class TestLab(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path=Path(temp.name)/"Payments2-Test"/"lab.sqlite3"
        self.app=make_app(self.path)
        self.client,self.headers=self.paired("Accountant")
        self.base=dict(version=0,action="import",run=sample())
    def paired(self,actor):
        c=self.app.test_client()
        code=invite(self.path,actor)
        result=c.post("/api/pair",base_url=ORIGIN,json={"code":code},headers={"Origin":ORIGIN})
        self.assertEqual(result.status_code,200)
        self.assertIn("volmax_v2_test=",result.headers["Set-Cookie"])
        self.assertEqual(c.post("/api/pair",base_url=ORIGIN,json={"code":code},headers={"Origin":ORIGIN}).status_code,401)
        return c,{"X-CSRF-Token":result.json["csrf"],"Origin":ORIGIN}
    def send(self,data,expected=200,session=None):
        c,h=session or (self.client,self.headers)
        res=c.post("/v2/state",base_url=ORIGIN,headers=h,json=data)
        self.assertEqual(expected,res.status_code,res.json.get('error'))
        return res.json
    def get(self,path):
        return self.client.get(path,base_url=ORIGIN)
    def test_isolation(self):
        with self.assertRaises(RuntimeError):make_app(self.path.parent/"approval.sqlite3")
        with self.assertRaises(RuntimeError):make_app(self.path.parent.parent/"PaymentsMail"/"lab.sqlite3")
        self.assertEqual(self.app.test_client().get("/v2/state",base_url=ORIGIN).status_code,401)
        self.assertEqual(self.client.get("/v2/state",base_url="http://test.invalid").status_code,403)
        self.send(self.base,403,(self.client,{"Origin":ORIGIN}))
        self.send(self.base,403,(self.client,{**self.headers,"Origin":"http://127.0.0.1:8765"}))
        for endpoint in ("/api/registers","/api/subscriptions","/api/registers/1/send-mail","/desktop/","/lab/terms.json"):
            self.assertEqual(self.get(endpoint).status_code,404)
        with self.get("/lab/") as res:
            self.assertIn('data-storage="server"',res.get_data(as_text=True))
            self.assertNotIn("8765",res.headers["Content-Security-Policy"])
    def test_import_return_resubmit_and_approval(self):
        run=self.send(self.base)["run"]
        pending=self.send(dict(version=1,action="submit",run=run))["run"]
        self.send(dict(version=2,action="return",note=" ",run=pending),400)
        self.send(dict(version=2,action="import",run=run),400)
        self.send(dict(version=2,action="edit",run=pending),400)
        changed=copy.deepcopy(pending);changed["vendors"][0]["docs"][0]["pay"]-=1
        self.send(dict(version=2,action="approve",run=changed),400)
        ret=self.send(dict(version=2,action="return",note="Уточнить",run=pending))["run"]
        ret["vendors"][0]["docs"][0].update(pay=2001,to="2026-12-25",manual=True)
        edited=self.send(dict(version=3,action="edit",run=ret))["run"]
        new=self.send(dict(version=4,action="submit",run=edited))["run"]
        self.assertEqual(new["rev"],2)
        self.send(dict(version=2,action="approve",run=pending),409)
        director=self.paired("Director")
        approved=self.send(dict(version=5,action="approve",run=new),session=director)
        self.assertEqual(approved["events"][0]["actor"],"Director")
        self.assertEqual(approved["days"][0]["value"],2001)
        self.send(dict(version=6,action="edit",run=approved["run"]),400)
        self.send(dict(version=6,action="import",run=sample()),400)
        self.assertEqual(self.get("/v2/history?day=2026-12-23&rev=1").json["value"],10001)
        self.assertEqual(self.get("/v2/history?org=Test+A&supplier=Test+A").json["runs"][0]["cents"],2001)
        with sqlite3.connect(self.path) as con:
            self.assertEqual(con.execute("select count(*) from mail_jobs").fetchone()[0],0)
            self.assertEqual(con.execute("select count(*) from outbox").fetchone()[0],0)
            self.assertEqual(con.execute("pragma integrity_check").fetchone()[0],"ok")
        restart=make_app(self.path)
        self.app=restart
        self.client,self.headers=self.paired("Director")
        self.assertEqual(self.get("/v2/state").json["run"]["status"],"approved")
    def test_simultaneous_decisions(self):
        r=self.send(self.base)["run"]
        pending=self.send(dict(version=1,action="submit",run=r))["run"]
        sessions=[self.paired("A"),self.paired("B")]
        def decide(pair):
            c,h=pair
            return c.post("/v2/state",base_url=ORIGIN,headers=h,json=dict(version=2,action="approve",run=pending)).status_code
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sorted(pool.map(decide,sessions)),[200,409])
    def test_settings_and_invalid_amounts(self):
        terms={"A¦B":{"tracked":True,"delay":60,"priority":"normal"}}
        self.send(dict(version=0,action="terms",run=None,terms=terms))
        self.base["version"]=1
        for changes in ({"pay":True},{"pay":10002},{"pay":0,"to":"2026-12-24"},{"pay":-1}):
            run=sample();run["vendors"][0]["docs"][0].update(changes)
            self.send(dict(self.base,run=run),400)
        self.assertEqual(self.send(self.base)["terms"],terms)
        modified=sample();modified["vendors"][0]["debt"]=20000
        self.send(dict(version=2,action="edit",run=modified),400)
        self.assertEqual(self.get("/v2/version").json["version"],2)

if __name__=="__main__":unittest.main()
