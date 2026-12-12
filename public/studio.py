#!/usr/bin/env python3
"""Content Studio helper for Claude chats. Python standard library only.

  python3 studio.py upload FILE [--post POST_ID | --idea ITEM_ID]  --site URL --ticket TICKET
  python3 studio.py list         --site URL --ticket TICKET
  python3 studio.py download NAME_OR_KEY [-o OUT] --site URL --ticket TICKET
  python3 studio.py fetch LINK -o OUT        (a download link copied from the dashboard)

--site / --ticket can also come from STUDIO_SITE / STUDIO_TICKET.
Uploads go straight to storage in parts, several at a time, and resume if re-run.
Downloads resume too. Needs the dashboard domain and *.r2.cloudflarestorage.com
allowed in the chat's network settings.
"""
import argparse, json, os, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

MiB = 1024 * 1024


def api(site, ticket, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(site.rstrip("/") + path, data=data, method="GET" if body is None else "POST")
    req.add_header("Authorization", "Bearer " + ticket)
    req.add_header("User-Agent", "content-studio-helper")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:300]
            if e.code in (400, 401, 403, 404):
                sys.exit(f"Dashboard said {e.code}: {msg}")
            err = f"{e.code} {msg}"
        except Exception as e:  # network blip
            err = str(e)
        time.sleep(2 ** attempt)
    sys.exit(f"Dashboard unreachable: {err}")


def human(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.1f} {unit}" if unit != "B" else f"{n} B"
        n /= 1024


def ctype_for(name):
    ext = name.lower().rsplit(".", 1)[-1] if "." in name else ""
    return {"mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "webm": "video/webm",
            "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp",
            "heic": "image/heic", "gif": "image/gif"}.get(ext, "application/octet-stream")


def put_part(url, path, offset, length):
    for attempt in range(6):
        try:
            with open(path, "rb") as f:
                f.seek(offset)
                data = f.read(length)
            req = urllib.request.Request(url, data=data, method="PUT")
            req.add_header("Content-Length", str(len(data)))
            req.add_header("Content-Type", "application/octet-stream")
            with urllib.request.urlopen(req, timeout=600) as r:
                return r.headers["ETag"]
        except Exception as e:
            last = e
            time.sleep(min(30, 2 ** attempt))
    raise RuntimeError(f"part failed after retries: {last}")


def cmd_upload(a):
    path = a.file
    size = os.path.getsize(path)
    name = os.path.basename(path)
    state_file = f".studio-upload-{name}.json"
    state = None
    if os.path.exists(state_file):
        state = json.load(open(state_file))
        if state.get("size") != size or state.get("site") != a.site:
            state = None
    if state:
        done = api(a.site, a.ticket, "/api/upload/parts", {"key": state["key"], "uploadId": state["uploadId"]})["parts"]
        print(f"Resuming {name}: {len(done)} of {state['partCount']} parts already there")
    else:
        ctype = ctype_for(name)
        start = api(a.site, a.ticket, "/api/upload/start",
                    {"filename": name, "size": size, "contentType": ctype, "partSize": a.part_mb * MiB})
        state = {**start, "size": size, "site": a.site}
        json.dump(state, open(state_file, "w"))
        done = []
    part_size, count = state["partSize"], state["partCount"]
    etags = {p["PartNumber"]: p["ETag"] for p in done}
    todo = [n for n in range(1, count + 1) if n not in etags]
    sent = sum(min(part_size, size - (n - 1) * part_size) for n in etags)
    lock = threading.Lock()
    t0 = time.time()
    print(f"Uploading {name} ({human(size)}) in {count} parts")
    for i in range(0, len(todo), 100):
        batch = todo[i:i + 100]
        urls = api(a.site, a.ticket, "/api/upload/sign",
                   {"key": state["key"], "uploadId": state["uploadId"], "partNumbers": batch})["urls"]
        with ThreadPoolExecutor(a.threads) as pool:
            futs = {}
            for n in batch:
                off = (n - 1) * part_size
                ln = min(part_size, size - off)
                futs[pool.submit(put_part, urls[str(n)], path, off, ln)] = (n, ln)
            for fut in as_completed(futs):
                n, ln = futs[fut]
                etags[n] = fut.result()
                with lock:
                    sent += ln
                    rate = sent / max(1, time.time() - t0)
                    print(f"  {sent * 100 // size}%  {human(sent)} / {human(size)}  ({human(rate)}/s)", flush=True)
    api(a.site, a.ticket, "/api/upload/complete", {
        "key": state["key"], "uploadId": state["uploadId"],
        "parts": [{"PartNumber": n, "ETag": etags[n]} for n in sorted(etags)]})
    os.remove(state_file)
    print(f"Done: {name} is on the dashboard ({state['key']}) in {time.time() - t0:.0f}s")
    if a.post:
        res = api(a.site, a.ticket, f"/api/posts/{a.post}/media",
                  {"add": [{"key": state["key"], "name": name, "size": size, "type": ctype_for(name)}]})
        n = len(res["post"]["media"])
        print(f"Added to post '{res['post']['title']}' as file {n}")
    elif a.idea:
        res = api(a.site, a.ticket, f"/api/ideas/{a.idea}/files",
                  {"add": [{"key": state["key"], "name": name, "size": size, "type": ctype_for(name)}]})
        print(f"Added to brain dump item '{res['idea']['title']}' ({len(res['idea']['files'])} files)")


def cmd_list(a):
    for f in api(a.site, a.ticket, "/api/files")["files"]:
        print(f"{f['modified'][:16]}  {human(f['size']):>10}  {f['name']}   [{f['key']}]")


def fetch(url, out):
    have = os.path.getsize(out) if os.path.exists(out) else 0
    for attempt in range(8):
        try:
            req = urllib.request.Request(url)
            if have:
                req.add_header("Range", f"bytes={have}-")
            with urllib.request.urlopen(req, timeout=600) as r:
                if have and r.status != 206:
                    have = 0  # server ignored range, start over
                total = have + int(r.headers.get("Content-Length", 0))
                with open(out, "ab" if have else "wb") as f:
                    last = time.time()
                    while True:
                        chunk = r.read(4 * MiB)
                        if not chunk:
                            break
                        f.write(chunk)
                        have += len(chunk)
                        if time.time() - last > 3:
                            print(f"  {human(have)} / {human(total)}", flush=True)
                            last = time.time()
            print(f"Saved {out} ({human(have)})")
            return
        except urllib.error.HTTPError as e:
            if e.code == 416:  # already complete
                print(f"Saved {out} ({human(have)})")
                return
            if e.code in (400, 403, 404):
                sys.exit(f"Storage said {e.code}; the link may have expired. Get a fresh one.")
            time.sleep(2 ** attempt)
            have = os.path.getsize(out) if os.path.exists(out) else 0
        except Exception:
            time.sleep(2 ** attempt)
            have = os.path.getsize(out) if os.path.exists(out) else 0
    sys.exit("Download kept failing; re-run the same command to resume.")


def cmd_download(a):
    key = a.name
    if not key.startswith("uploads/"):
        matches = [f for f in api(a.site, a.ticket, "/api/files")["files"] if f["name"] == key]
        if not matches:
            sys.exit(f"No file named {key}. Try: studio.py list")
        key = matches[0]["key"]
    link = api(a.site, a.ticket, "/api/files/link", {"key": key})
    fetch(link["url"], a.output or link["name"])


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--site", default=os.environ.get("STUDIO_SITE"))
    p.add_argument("--ticket", default=os.environ.get("STUDIO_TICKET"))
    sub = p.add_subparsers(dest="cmd", required=True)
    u = sub.add_parser("upload"); u.add_argument("file")
    u.add_argument("--part-mb", type=int, default=64); u.add_argument("--post", help="attach to this post id"); u.add_argument("--idea", help="attach to this brain dump item id"); u.add_argument("--threads", type=int, default=4)
    sub.add_parser("list")
    d = sub.add_parser("download"); d.add_argument("name"); d.add_argument("-o", "--output")
    f = sub.add_parser("fetch"); f.add_argument("link"); f.add_argument("-o", "--output", required=True)
    a = p.parse_args()
    if a.cmd == "fetch":
        return fetch(a.link, a.output)
    if not a.site or not a.ticket:
        sys.exit("Need --site and --ticket (copy them from the dashboard's 'Link for Claude' button)")
    {"upload": cmd_upload, "list": cmd_list, "download": cmd_download}[a.cmd](a)


if __name__ == "__main__":
    main()
