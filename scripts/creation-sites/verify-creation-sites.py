"""Read-only smoke test for one MagiRouter origin and its two creation apps."""

import argparse
from html.parser import HTMLParser
import json
import sys
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen


class EntryPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.title = ""
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True
        if tag == "script":
            source = dict(attrs).get("src")
            if source:
                self.scripts.append(source)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def read(url):
    request = Request(url, headers={
        "Cache-Control": "no-cache",
        "User-Agent": "MagiRouter-Release-Check/1.0",
    })
    with urlopen(request, timeout=15) as response:
        if response.status != 200 or response.url != url:
            raise ValueError(f"unexpected response for {url} (HTTP {response.status})")
        return response.headers.get_content_type(), response.read()


def read_status(url):
    """Like read, but an HTTP error status is an answer instead of a failure."""
    try:
        return (200, *read(url))
    except HTTPError as error:
        with error:
            return error.code, error.headers.get_content_type(), error.read()


def check_favorites(base, fetch_status):
    # Both apps keep favorites in the main site. An older main site answers 404
    # here, and stars set in either app would then fail to save.
    status, mime, _ = fetch_status(base + "/api/user/media/favorites")
    if status != 401 or mime != "application/json":
        raise ValueError(f"favorites API unavailable on the main site (HTTP {status}, {mime})")
    print("PASS favorites API requires sign-in")


def check_site(origin, require_navigation=False, fetch=read, fetch_status=read_status):
    base = origin.rstrip("/")
    parsed = urlsplit(base)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.query or parsed.fragment or parsed.path):
        raise ValueError("expected a single HTTPS origin without a path or query")
    mime, body = fetch(base + "/api/status")
    if mime != "application/json":
        raise ValueError("expected JSON for /api/status")
    status = json.loads(body)
    if not isinstance(status, dict) or not status.get("success") or not isinstance(status.get("data"), dict):
        raise ValueError("main site status failed")
    nav = status["data"].get("HeaderNavModules") or {}
    if isinstance(nav, str):
        nav = json.loads(nav)
    if not isinstance(nav, dict):
        raise ValueError("invalid navigation settings")
    enabled = nav.get("creation", nav.get("console", True))
    visible = str(enabled).strip().lower() in ("true", "1")
    issues = [] if visible else ["creation menu hidden"]
    for site in ("workspace", "canvas"):
        target = nav.get(site + "Url")
        if not isinstance(target, str) or urljoin(base + "/", target.strip()).rstrip("/") != base + "/" + site:
            issues.append(f"{site} navigation missing or points to another destination")

    check_favorites(base, fetch_status)
    modules = set()
    for path, title, prefix in (
        ("/", "", "/static/js/"),
        ("/workspace/", "MagiStudio", "/workspace/assets/"),
        ("/canvas/", "MagiCanva", "/canvas/assets/"),
        ("/canvas/asset-bridge.html", "MagiCanva", "/canvas/assets/assetsBridge-"),
    ):
        mime, body = fetch(base + path)
        page = EntryPage()
        page.feed(body.decode("utf-8"))
        sources = [src for src in page.scripts if src.startswith(prefix) and src.endswith(".js")]
        if mime != "text/html" or not page.title.strip().startswith(title) or not sources:
            raise ValueError(f"entry or application module missing at {path}")
        module = sources[-1]
        if module in modules:
            raise ValueError(f"duplicate entry module at {path}")
        modules.add(module)
        mime, body = fetch(base + module)
        if ("javascript" not in mime or not body.strip() or body.lstrip().startswith(b"<")):
            raise ValueError(f"expected JavaScript at {module}")
        print(f"PASS {path} -> {module}")
    if issues:
        if require_navigation:
            raise ValueError(", ".join(issues))
        print("NOTICE " + ", ".join(issues))
    else:
        print("PASS same-origin navigation to both apps")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="Web origin to check, including https://")
    parser.add_argument("--require-navigation", action="store_true",
                        help="Also require a visible creation menu pointing to both local apps")
    args = parser.parse_args()
    try:
        check_site(args.origin, args.require_navigation)
    except (ValueError, OSError) as error:
        print(f"FAIL {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
