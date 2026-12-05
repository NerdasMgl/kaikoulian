"""Browser-only enrollment in the existing learner archive."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets

from flask import Response, abort, redirect, request, send_from_directory


def web_invite(secret):
    return hmac.new(secret.encode(), b"kkl/learner-web/invitation/v1", hashlib.sha256).hexdigest()[:40]


def cookie_identity(app):
    from notebook_routes import device_token
    token = request.cookies.get("kkl_learner", "")
    if not app.extensions.get("notebook") or not re.fullmatch(r"kk1_[0-9a-f]{64}", token):
        return None
    expected = device_token(app.extensions["desk_secrets"]["session"], token[4:36])
    if hmac.compare_digest(expected, token):
        return hashlib.sha256(token.encode()).hexdigest()
    return None


def browser_identity(app):
    if request.headers.get("Authorization"):
        return None
    owner = cookie_identity(app)
    if owner:
        if not hmac.compare_digest(request.headers.get("X-Practice-Cloud", "").encode(), ("web-" + owner).encode()):
            abort(403, description="练习身份已变化，请重新打开考生入口。")
        return owner
    return None


def install_learner_web(app, folder):
    from mobile_catalog import active_catalog
    from notebook_routes import device_token
    from storage import connect
    shell = Path(os.environ.get("KKL_LEARNER_SHELL", Path(__file__).resolve().parents[1] / "learner-site"))
    secret = app.extensions["desk_secrets"]["session"]

    @app.get("/learn/join/<capability>")
    def join_learner(capability):
        if not capability.isascii() or not hmac.compare_digest(web_invite(secret), capability):
            abort(404)
        response = redirect(request.script_root + "/learn/", 303)
        if not cookie_identity(app):
            response.set_cookie("kkl_learner", device_token(secret, secrets.token_hex(16)), httponly=True,
                                secure=request.is_secure or request.host.split(":")[0] not in ("localhost","127.0.0.1"),
                                samesite="Lax", max_age=365*86400, path=request.script_root or "/")
        return response

    @app.get("/learn/", defaults={"asset":"index.html"})
    @app.get("/learn/<path:asset>")
    def learner_page(asset):
        owner = cookie_identity(app)
        if not owner:
            return Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>开口练</title><main style="margin:15vh auto;width:min(88%,480px);font:18px/1.7 system-ui;color:#234c40"><h1>进入开口练</h1><p>请用朋友发来的考生邀请链接打开练习。</p></main></html>', status=401, mimetype="text/html")
        if asset == "mobile-runtime.js":
            config = json.dumps({"scope":"web-"+owner, "base":request.script_root},ensure_ascii=True)
            js = Path(__file__).with_name("static").joinpath("learner-web.js").read_text()
            return Response("("+js+")("+config+");",mimetype="application/javascript")
        if asset == "catalog.js":
            with connect(folder,mode="ro") as db:
                rows = active_catalog(app.extensions["notebook"],db,request.script_root)["questions"]
            return Response("window.bundledQuestions="+json.dumps(rows,ensure_ascii=True)+";",mimetype="application/javascript")
        return send_from_directory(shell,asset,conditional=True)
