import contextlib
from email.message import Message
import importlib.util
import io
import json
from pathlib import Path
import unittest
from urllib.error import HTTPError
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "verify_creation_sites", Path(__file__).with_name("verify-creation-sites.py")
)
sites = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sites)


class CreationSitesTest(unittest.TestCase):
    def setUp(self):
        self.origin = "https://site.invalid"
        self.nav = {"creation": True, "workspaceUrl": "/workspace/", "canvasUrl": "/canvas/"}
        self.favorites = (401, "application/json", b"{}")
        self.routes = {}
        for path, title, script in (
            ("/", "Home", "/static/js/index.1.js"),
            ("/workspace/", "MagiStudio", "/workspace/assets/index-A.js"),
            ("/canvas/", "MagiCanva", "/canvas/assets/main-B.js"),
            ("/canvas/asset-bridge.html", "MagiCanva 资产同步", "/canvas/assets/assetsBridge-C.js"),
        ):
            self.routes[path] = (
                "text/html",
                f'<title>{title}</title><script type="module" src="{script}"></script>'.encode(),
            )
            self.routes[script] = ("application/javascript", b"export default {};")

    def fetch(self, url):
        self.assertTrue(url.startswith(self.origin + "/"))
        path = url[len(self.origin):]
        if path == "/api/status":
            body = {"success": True, "data": {"HeaderNavModules": json.dumps(self.nav)}}
            return "application/json", json.dumps(body).encode()
        return self.routes[path]

    def fetch_status(self, url):
        self.assertEqual(url, self.origin + "/api/user/media/favorites")
        return self.favorites

    def check(self, require=True):
        with contextlib.redirect_stdout(io.StringIO()):
            sites.check_site(self.origin, require, self.fetch, self.fetch_status)

    def test_separate_apps_and_bridge(self):
        self.check()

    def test_http_read_identifies_release_checker(self):
        url = self.origin + "/api/status"
        with patch.object(sites, "urlopen") as opened:
            response = opened.return_value.__enter__.return_value
            response.status = 200
            response.url = url
            response.headers.get_content_type.return_value = "application/json"
            response.read.return_value = b"{}"
            self.assertEqual(sites.read(url), ("application/json", b"{}"))
            request = opened.call_args.args[0]
            self.assertEqual(request.get_header("User-agent"), "MagiRouter-Release-Check/1.0")
            self.assertEqual(request.get_header("Cache-control"), "no-cache")

    def test_error_status_is_reported_with_its_type(self):
        url = self.origin + "/api/user/media/favorites"
        headers = Message()
        headers["Content-Type"] = "application/json; charset=utf-8"
        error = HTTPError(url, 401, "Unauthorized", headers, io.BytesIO(b"{}"))
        with patch.object(sites, "urlopen", side_effect=error):
            self.assertEqual(sites.read_status(url), (401, "application/json", b"{}"))

    def test_main_site_without_favorites_is_rejected(self):
        for answer in ((404, "application/json", b"{}"), (200, "text/html", b"<html></html>"),
                       (401, "text/html", b"<html></html>"), (502, "text/html", b"")):
            with self.subTest(answer=answer):
                self.favorites = answer
                with self.assertRaisesRegex(ValueError, "favorites API unavailable"):
                    self.check()

    def test_fallback_pages_are_not_successful_mounts(self):
        for path, fallback in (("/workspace/", "/"), ("/canvas/asset-bridge.html", "/canvas/")):
            with self.subTest(path=path):
                original = self.routes[path]
                self.routes[path] = self.routes[fallback]
                with self.assertRaisesRegex(ValueError, "entry or application module"):
                    self.check()
                self.routes[path] = original

    def test_html_returned_as_javascript(self):
        self.routes["/canvas/assets/assetsBridge-C.js"] = ("text/javascript", b"  <html></html>")
        with self.assertRaisesRegex(ValueError, "expected JavaScript"):
            self.check()

    def test_hidden_or_off_origin_navigation_can_be_staged(self):
        for change in ({"creation": False}, {"workspaceUrl": "https://other.invalid/workspace/"},
                       {"canvasUrl": ""}):
            with self.subTest(change=change):
                original = self.nav.copy()
                self.nav.update(change)
                self.check(require=False)
                with self.assertRaises(ValueError):
                    self.check()
                self.nav = original
