import sqlite3
from contextlib import closing
import tempfile
import unittest
from mobile_host import MobileHost

class UpdateTest(unittest.TestCase):
    def test_idle(self):
        with tempfile.TemporaryDirectory() as home:
            host=MobileHost(home,None)
            host.quiesce()
            self.assertTrue(host.stopping)
    def test_active_operation(self):
        with tempfile.TemporaryDirectory() as home:
            host=MobileHost(home,None)
            with host.operations:
                with self.assertRaises(ValueError):host.quiesce()
            self.assertFalse(host.stopping)
    def test_mail_queue(self):
        with tempfile.TemporaryDirectory() as home:
            host=MobileHost(home,None)
            with closing(sqlite3.connect(host.db)) as con, con:
                con.execute("CREATE TABLE mail_jobs(state TEXT)")
                con.execute("INSERT INTO mail_jobs VALUES('queued')")
            with self.assertRaises(ValueError):host.quiesce()
            self.assertFalse(host.stopping)
            with closing(sqlite3.connect(host.db)) as con, con:con.execute("UPDATE mail_jobs SET state='sending'")
            with self.assertRaises(ValueError):host.quiesce()
            with closing(sqlite3.connect(host.db)) as con, con:con.execute("UPDATE mail_jobs SET state='sent'")
            host.quiesce()
            self.assertTrue(host.stopping)
