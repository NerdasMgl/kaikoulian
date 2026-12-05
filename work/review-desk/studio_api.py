"""Staff work lists and setup for the paired voice device."""
import io
import os
from pathlib import Path
import tempfile
from zipfile import ZipFile

from flask import abort, jsonify, request, send_file

from editorial_batches import waiting_for_batch_sql
from storage import ROLES, connect


def install_studio(app, folder, authorize):
    @app.get("/api/studio/voice")
    def voice_status():
        authorize(*ROLES)
        with connect(folder, mode="ro") as db:
            paired, seen = db.execute("""SELECT count(*),max(last_seen) FROM editorial_voice_workers
                WHERE token_hash IS NOT NULL""").fetchone()
            counts = dict(db.execute("SELECT state,count(*) FROM editorial_voice_jobs GROUP BY state"))
            checked = db.execute("SELECT max(checked_at) FROM editorial_voice_checks").fetchone()[0]
        return jsonify(paired=paired, last_seen=seen, checked_at=checked, queued=counts.get("queued", 0),
                       working=counts.get("working", 0), done=counts.get("done", 0))

    @app.post("/api/studio/voice/installer")
    def pair_installer():
        from editorial_voice import create_pairing

        authorize(*ROLES)
        base = os.environ.get("REVIEW_BASE_URL") or request.url_root.rstrip("/")
        archive = Path(__file__).parent / "deploy" / "vox" / "VoxCPM2-Mac-mini.zip"
        result = io.BytesIO()
        with ZipFile(archive) as source, ZipFile(result, "w") as output:
            for member in source.infolist():
                output.writestr(member, source.read(member))
            installer = next(m for m in source.namelist() if m.endswith("安装配音.command"))
            with tempfile.TemporaryDirectory(dir=folder/"temp") as temporary:
                pairing = Path(temporary) / "配对.json"
                create_pairing(folder, base, pairing)
                output.writestr(str(Path(installer).with_name("配对.json")), pairing.read_bytes())
        result.seek(0)
        response = send_file(result, mimetype="application/zip", as_attachment=True,
                             download_name="开口练-Mac-mini配音.zip", etag=False)
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.get("/api/studio")
    def studio_overview():
        authorize(*ROLES)
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            questions = [dict(row) for row in db.execute(f"""
                WITH drafts AS (
                    SELECT question_id, count(*) drafts, max(id) latest, max(created_at) updated
                    FROM editorial_revisions GROUP BY question_id
                ), releases AS (
                    SELECT question_id, max(revision) revision, max(version) published, max(created_at) updated
                    FROM question_releases GROUP BY question_id
                ), recordings AS (
                    SELECT question_id,count(*) n FROM answers GROUP BY question_id
                    UNION ALL SELECT question_id,count(*) FROM app_attempts WHERE question_id IS NOT NULL GROUP BY question_id
                ), samples AS (SELECT question_id,sum(n) n FROM recordings GROUP BY question_id),
                trials AS (SELECT revision,count(*) n,max(created_at) updated FROM editorial_trials GROUP BY revision)
                SELECT q.id,q.title,q.category,substr(q.body,1,180) excerpt,
                    coalesce(d.drafts,0) drafts,coalesce(s.n,0) samples,coalesce(r.published,0) published,
                    max(q.created_at,coalesce(d.updated,''),coalesce(r.updated,''),coalesce(t.updated,'')) updated,
                    CASE WHEN d.latest IS NULL THEN 'new' WHEN d.latest=r.revision THEN 'published'
                         WHEN coalesce(t.n,0)>0 THEN 'review' ELSE 'editing' END stage
                FROM questions q LEFT JOIN drafts d ON d.question_id=q.id
                LEFT JOIN releases r ON r.question_id=q.id LEFT JOIN samples s ON s.question_id=q.id
                LEFT JOIN trials t ON t.revision=d.latest WHERE NOT {waiting_for_batch_sql()}
                ORDER BY updated DESC, q.id DESC
            """)]
            activity = [dict(row) for row in db.execute("""
                WITH events AS (
                  SELECT question_id,created_at,'release' action,version AS number FROM question_releases
                  UNION ALL SELECT r.question_id,o.created_at,'opinion',NULL FROM editorial_opinions o
                       JOIN editorial_trials t ON t.id=o.trial JOIN editorial_revisions r ON r.id=t.revision
                  UNION ALL SELECT r.question_id,t.created_at,'trial',NULL FROM editorial_trials t
                       JOIN editorial_revisions r ON r.id=t.revision
                  UNION ALL SELECT question_id,created_at,'revision',NULL FROM editorial_revisions
                  UNION ALL SELECT id,created_at,'collect',NULL FROM questions
                ) SELECT e.*,q.title FROM events e JOIN questions q ON q.id=e.question_id
                ORDER BY e.created_at DESC, CASE e.action WHEN 'release' THEN 0 WHEN 'opinion' THEN 1
                    WHEN 'trial' THEN 2 WHEN 'revision' THEN 3 ELSE 4 END,e.question_id DESC LIMIT 5
            """)]
            archive = bool(db.execute("SELECT 1 FROM rubric_rounds LIMIT 1").fetchone())
            inbox = db.execute("""SELECT count(*) FROM editorial_inbox i WHERE i.question_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM editorial_receipt_reviews x
                    WHERE x.receipt=i.id AND x.decision='skipped')""").fetchone()[0]
        return jsonify(questions=questions, activity=activity, inbox=inbox, archive=archive)

    @app.get("/api/studio/review-queue")
    def review_queue():
        from editorial_preparation import queue_summary

        person = authorize(*ROLES)
        groups = {"review": [], "ready": [], "preparing": [], "attention": []}
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            for q in db.execute(f"""SELECT q.id,q.title,q.category FROM questions q
                    WHERE NOT {waiting_for_batch_sql()} AND (
                        NOT EXISTS (SELECT 1 FROM question_releases r WHERE r.question_id=q.id
                            AND r.revision=(SELECT max(d.id) FROM editorial_revisions d WHERE d.question_id=q.id))
                        OR EXISTS (SELECT 1 FROM editorial_preparation_jobs j WHERE j.question_id=q.id
                            AND j.kind='adjust' AND j.status<>'done'))
                    ORDER BY q.id DESC"""):
                state = queue_summary(db, q["id"], person)
                status = state["status"]
                if status == "ready":
                    group = "ready"
                elif status in ("review", "confirm") and state.get("needs_me"):
                    group = "review"
                elif status in ("preparing", "adjusting", "validating", "publishing"):
                    group = "preparing"
                elif status in ("new", "failed"):
                    group = "attention"
                else:
                    continue
                groups[group].append({**dict(q), **{key: state.get(key) for key in
                    ("status", "label", "next_action", "trial_id", "revision")}})
        return jsonify(groups)

    @app.get("/api/studio/published")
    def published_index():
        from editorial_guidance import TOPICS

        authorize(*ROLES)
        term = request.args.get("q", "").strip()[:250]
        category = request.args.get("category", "")[:40]
        page = max(1, request.args.get("page", 1, type=int))
        base = """FROM question_releases r JOIN (
            SELECT app_key, max(version) version FROM question_releases GROUP BY app_key
            ) latest USING(app_key,version)
            WHERE (?='' OR instr(r.title,?) OR instr(r.body,?)) AND (?='' OR r.category=?)"""
        filters = (term, term, term, category, category)
        with connect(folder, mode="ro") as db:
            db.execute("BEGIN")
            total = db.execute("SELECT count(*) " + base, filters).fetchone()[0]
            page = min(page, max(1, (total+19)//20))
            rows = db.execute("""SELECT r.question_id,r.app_key,r.title,r.category,r.topic,r.version,r.created_at """
                              + base + " ORDER BY r.created_at DESC,r.id DESC LIMIT 20 OFFSET ?",
                              (*filters, (page-1)*20))
            items = [dict(row) for row in rows]
            for item in items:
                item["topic"] = TOPICS.get(item["category"], {}).get(item["topic"], "")
            return jsonify(items=items, total=total, page=page, pages=(total+19)//20)

    @app.get("/api/studio/published/<int:qid>")
    def published_history(qid):
        from editorial_intake import public_release

        authorize(*ROLES)
        with connect(folder, mode="ro") as db:
            rows = db.execute("SELECT * FROM question_releases WHERE question_id=? ORDER BY version DESC", (qid,))
            items = [{**public_release(row), "created_at": row["created_at"]} for row in rows]
        if not items:
            abort(404, description="这道题还没有正式发布的版本。")
        return jsonify(versions=items)
