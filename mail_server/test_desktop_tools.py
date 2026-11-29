import tempfile
import unittest
from unittest.mock import patch, Mock
import desktop_tools as d

ORIGIN="https://example.ngrok-free.dev"
class DesktopToolsTest(unittest.TestCase):
    def test_only_recognized_https_origin_and_loopback_port(self):
        for value in ("https://not-ngrok.example",ORIGIN+"/path","http://example.ngrok-free.dev","https://example.ngrok-free.dev.evil.invalid","https://user@example.ngrok-free.dev"):
            self.assertFalse(d.is_ngrok(value))
        self.assertTrue(d.is_ngrok(ORIGIN))
        cmd=d.ngrok_command("ngrok.exe",ORIGIN)
        self.assertEqual(cmd[2],d.TARGET)
        self.assertIn("--inspect=false",cmd)
        self.assertNotIn("--authtoken",cmd)
    def test_reuse_matching_tunnel_not_wrong_port(self):
        with tempfile.TemporaryDirectory() as home:
            t=d.Tunnel(home)
            good={"public_url":ORIGIN,"config":{"addr":"http://localhost:8780"}}
            with patch.object(d,"get_tunnels",return_value=[good]),patch.object(d.subprocess,"Popen") as popen:
                self.assertTrue(t.ensure(ORIGIN))
                popen.assert_not_called()
            bad={"public_url":ORIGIN,"config":{"addr":"http://localhost:8765"}}
            with patch.object(d,"get_tunnels",return_value=[bad]),patch.object(d.subprocess,"Popen") as popen:
                self.assertFalse(t.ensure(ORIGIN))
                popen.assert_not_called()
    def test_missing_executable_does_not_launch(self):
        with tempfile.TemporaryDirectory() as home:
            t=d.Tunnel(home)
            # Mock only the module's OS reference, not global os.name (pathlib).
            fake_os=Mock();fake_os.name="nt"
            with patch.object(d,"os",fake_os),patch.object(d,"get_tunnels",return_value=None),patch.object(d,"locate_ngrok",return_value=None),patch.object(d.subprocess,"Popen") as popen:
                self.assertFalse(t.ensure(ORIGIN))
                popen.assert_not_called()
    def test_close_owned_child_only(self):
        with tempfile.TemporaryDirectory() as home:
            t=d.Tunnel(home);t.close()
            t.process=Mock();t.process.poll.return_value=None;t.close()
            t.process.terminate.assert_called_once()
