"""Render the creation-site deployment files into a new, untracked directory."""
import argparse
import ipaddress
from pathlib import Path
import re


def hostname(value):
    if len(value) > 253 or not all(
        re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label)
        for label in value.split(".")
    ):
        raise argparse.ArgumentTypeError("expected a host name")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--domain", required=True, type=hostname)
    parser.add_argument("--origin-name", required=True, type=hostname)
    parser.add_argument("--origin-port", required=True, type=int)
    parser.add_argument("--origin-ip", required=True, type=ipaddress.IPv4Address)
    parser.add_argument("--edge-ip", required=True, type=ipaddress.IPv4Address)
    args = parser.parse_args()
    if not 1 <= args.origin_port <= 65535:
        parser.error("invalid origin port")
    source = Path(__file__).resolve().parent
    if args.output.resolve().is_relative_to(source.parents[1]):
        parser.error("choose an output directory outside the source repository")
    values = {k.upper(): str(v) for k, v in vars(args).items() if k != "output"}
    args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
    for path in sorted((source / "templates").glob("*.in")):
        content = re.sub(r"@([A-Z_]+)@", lambda m: values[m[1]], path.read_text("utf-8"))
        target = args.output / path.stem
        target.write_bytes(content.encode("utf-8"))
        if target.suffix == ".sh":
            target.chmod(0o750)


if __name__ == "__main__":
    main()
