"""Private reviewer pages and separately scoped test-app enrollment."""
import hashlib
import hmac
import os
from pathlib import Path
import secrets
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qs, urlsplit

from flask import abort, jsonify, redirect, render_template_string, request, send_file
from werkzeug.exceptions import Unauthorized


def invite_key(secret):
    return hmac.new(secret.encode(), b"kkl/notebook/reviewer-invitation/v1", hashlib.sha256).hexdigest()[:40]


def download_key(secret):
    return hmac.new(secret.encode(), b"kkl/student-installer/v17", hashlib.sha256).hexdigest()[:40]


def device_token(secret, identifier):
    tag = hmac.new(secret.encode(), ("kkl/student-device/"+identifier).encode(), hashlib.sha256).hexdigest()
    return "kk1_" + identifier + tag[:32]


def install_notebook(app, folder, authorize, login, recognize):
    directory = Path(os.environ["KKL_NOTEBOOK_DIR"])
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "review-notebook"))
    from notebook_flow import NotebookFlow
    flow = NotebookFlow(directory / "workflow.sqlite3", app)
    app.extensions["notebook"] = flow
    secret = app.extensions["desk_secrets"]["session"]
    from storage import connect
    # Old, independently recorded sessions remain in the archive. Newly accepted questions join the live queue.
    with connect(folder) as db:
        db.execute("CREATE TABLE IF NOT EXISTS notebook_migration(name TEXT PRIMARY KEY, last_question INTEGER NOT NULL)")
        db.execute("""INSERT OR IGNORE INTO notebook_migration
                      SELECT 'review-notebook',value FROM last_ids WHERE name='questions'""")

    @app.get("/join/<capability>")
    def friend_join(capability):
        if not hmac.compare_digest(invite_key(secret), capability):
            abort(404)
        return login("reviewer")

    @app.get("/join/<capability>/qr.png")
    def invitation_image(capability):
        if not capability.isascii() or not hmac.compare_digest(invite_key(secret), capability):
            abort(404)
        return send_file(directory / "invitation.png", mimetype="image/png", conditional=True)

    @app.get("/install/<capability>/<name>")
    def download_installer(capability, name):
        build_dirs = {"kaikoulian-1.10.0": "17", "kaikoulian-1.11.0": "18", "kaikoulian-1.12.0": "19"}
        stem, ext = os.path.splitext(name)
        if not hmac.compare_digest(download_key(secret), capability) or stem not in build_dirs or ext not in (".apk", ".ipa"):
            abort(404)
        packages = Path(os.environ.get("KKL_PACKAGE_DIR", "/opt/kkl-phone-try-1126/packages/17")).parent
        package = packages / build_dirs[stem] / name
        if not package.is_file():
            abort(404)
        mime = "application/vnd.android.package-archive" if name.endswith(".apk") else "application/octet-stream"
        return send_file(package, as_attachment=True, download_name=name, conditional=True, mimetype=mime)

    @app.get("/review/")
    @app.get("/review/studio.js")
    def notebook_page():
        page = request.path.endswith("/")
        if page:
            key = request.args.get("invite", "")
            if len(key) > 800:
                key = ""
            if key.startswith(("https://", "http://")):
                try:
                    entry = urlsplit(key)
                    key = parse_qs(entry.query).get("invite", [""])[0] or entry.path.rstrip("/").split("/")[-1]
                except ValueError:
                    key = ""
            if key and key.isascii() and hmac.compare_digest(invite_key(secret), key):
                if request.args["invite"] != key:
                    return redirect(f"{request.script_root}/review/?invite={key}", 303)
                try:
                    authorize("reviewer", "uploader", "admin")
                except Unauthorized:
                    return login("reviewer", send_file(directory / "studio.html", conditional=True))
            else:
                try:
                    authorize("reviewer", "uploader", "admin")
                except Unauthorized:
                    template = Path(__file__).with_name("static") / "notebook-invite.html"
                    return render_template_string(template.read_text(), invalid=bool(request.args.get("invite")))
                return redirect(f"{request.script_root}/review/?invite={invite_key(secret)}", 303)
        authorize("reviewer", "uploader", "admin")
        name = "studio.js" if request.path.endswith(".js") else "studio.html"
        return send_file(directory / name, conditional=True)

    @app.get("/review/incoming")
    def incoming_questions():
        authorize("reviewer", "uploader", "admin")
        with connect(folder, mode="ro") as db:
            rows = db.execute("""SELECT q.id,q.title,q.body,q.category,
                                 EXISTS(SELECT 1 FROM editorial_revisions r WHERE r.question_id=q.id) AS ready
                                 FROM questions q WHERE q.id>(SELECT last_question FROM notebook_migration
                                 WHERE name='review-notebook') AND NOT EXISTS(SELECT 1 FROM question_releases r
                                 WHERE r.question_id=q.id) ORDER BY q.id DESC""")
            return jsonify(questions=[dict(id="cloud-"+str(r["id"]),number=str(r["id"]).zfill(4),
                title=r["title"],stem=r["body"],category=r["category"] or "待归类",
                progressLabel="待试评" if r["ready"] else "正在准备 V0",answers=[]) for r in rows])

    @app.get("/library/question/<int:qid>")
    def incoming_detail(qid):
        role = authorize("reviewer", "uploader", "admin")
        return redirect(f"{request.script_root}/{role}?classic=1#question/{qid}")

    @app.get("/library/<section>")
    def live_library(section):
        role = authorize("reviewer", "uploader", "admin")
        if section not in {"intake","feedback"}:
            abort(404)
        return redirect(f"{request.script_root}/{role}?classic=1#{section}")

    @app.post("/review/workflow")
    def notebook_workflow():
        authorize("reviewer", "uploader", "admin")
        return jsonify(flow.dispatch(request.get_json()))

    @app.post("/review/transcribe")
    def notebook_voice():
        authorize("reviewer", "uploader", "admin")
        with audio_upload(folder) as f:
            return jsonify(text=recognize(Path(f.name)))

    @app.post("/api/app/enroll")
    def enroll_test_build():
        expected = (directory / "phone-build-grant").read_text().strip()
        if not expected or not hmac.compare_digest(request.headers.get("X-Test-Build",""), expected):
            abort(403)
        return jsonify(token=device_token(secret, secrets.token_hex(16)))


def audio_upload(folder):
    from contextlib import contextmanager
    @contextmanager
    def stored():
        limit = 32 * 1024 * 1024
        length = request.content_length
        if length is not None and not 0 < length <= limit:
            abort(413)
        with NamedTemporaryFile(dir=folder / "temp") as f:
            total = 0
            while True:
                chunk = request.stream.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > limit:
                    abort(413)
                f.write(chunk)
            if not total:
                abort(400)
            f.flush()
            yield f
    return stored()
