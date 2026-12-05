"""Paged staff worklists. A historic, untracked batch never gets invented members."""
from datetime import date, datetime, time, timedelta
import json

from flask import abort, jsonify, request

from collection_api import BEIJING, CLOCK_LABEL
from editorial_classification import current_skill, reviewed_predictions
from public_question_sources import SOURCES
from storage import ROLES, connect
from workflow_schema import CATEGORIES

PAGE_SIZE = 25
JOINS = """FROM editorial_deliveries d
    JOIN editorial_inbox i ON i.id=d.receipt
    LEFT JOIN editorial_batches b ON b.id=d.batch
    LEFT JOIN editorial_sort_jobs j ON j.receipt=d.receipt
    LEFT JOIN editorial_receipt_reviews r ON r.receipt=d.receipt
    LEFT JOIN questions q ON q.id=i.question_id"""
STATE = """CASE WHEN d.duplicate=1 THEN 'duplicate' WHEN r.decision IS NOT NULL THEN r.decision
    WHEN i.question_id IS NOT NULL THEN 'accepted'
    WHEN j.status IN ('pending','working') THEN 'sorting' ELSE 'review' END"""
CATEGORY = """coalesce(nullif(q.category,''),nullif(r.category,''),nullif(j.category,''),
    CASE WHEN d.category IN ('综合分析','人际关系','应急应变','计划组织','特殊题型') THEN d.category END)"""
FIELDS = f"""d.id,d.receipt,d.batch,d.agent,d.external_id,nullif(d.received,0) received,d.source,d.source_url,d.source_kind,
    d.category AS submitted_category,d.version AS submitted_version,i.question_id,
    coalesce(nullif(q.title,''),nullif(r.title,''),nullif(j.title,''),nullif(d.title,''),
             nullif(json_extract(i.raw,'$.title'),''),substr(json_extract(i.raw,'$.body'),1,60)) title,
    {CATEGORY} category,j.status sort_status"""
STATES = ("duplicate","auto","manual","accepted","review","sorting","skipped")
CLASSIFIED = ("auto","manual","accepted")


def offset():
    raw = request.args.get("page","1")
    if not raw.isascii() or not raw.isdecimal() or not 1 <= int(raw[:9]) <= 1000000 or len(raw)>7:
        abort(400,description="页码无效。")
    return (int(raw)-1)*PAGE_SIZE


def filters():
    day = request.args.get("date","")
    agent = request.args.get("agent","").strip()
    if len(agent)>100:
        abort(400,description="任务名称过长。")
    start=end=None
    if day:
        try:
            parsed = date.fromisoformat(day)
            if parsed.isoformat() != day:
                raise ValueError()
            midnight = datetime.combine(parsed,time(),BEIJING)
            start,end = int(midnight.timestamp()),int((midnight+timedelta(days=1)).timestamp())
        except (ValueError,OverflowError,OSError):
            abort(400,description="日期无效。")
    return start,end,agent


def date_agent(column,who,start,end,agent):
    parts,params = [],[]
    if start is not None:
        parts += [f"{column}>=?",f"{column}<?"]
        params += [start,end]
    if agent:
        parts.append(who+"=?")
        params.append(agent)
    return (" AND "+" AND ".join(parts)) if parts else "",params


def totals(db,where,args):
    counts = {s:0 for s in STATES}
    unknown = False
    for row in db.execute(f"""SELECT {STATE} state,count(*) n,sum(d.duplicate IS NULL) unknown
                          {JOINS} WHERE {where} GROUP BY state""",args):
        counts[row["state"]] = row["n"]
        unknown |= bool(row["unknown"])
    return dict(received=sum(counts.values()), duplicate=None if unknown else counts["duplicate"],
                classified=sum(counts[k] for k in CLASSIFIED), review=counts["review"],
                sorting=counts["sorting"], skipped=counts["skipped"])


def sql_page(db,sql,args,page_offset):
    rows = [dict(r) for r in db.execute(sql+" LIMIT ? OFFSET ?",[*args,PAGE_SIZE+1,page_offset])]
    return rows[:PAGE_SIZE],len(rows)>PAGE_SIZE


def dated(stamp):
    return datetime.fromtimestamp(stamp,BEIJING).date().isoformat()


def changes_page(db,qid,before=None):
    sql="SELECT id,old_category,category,changed FROM editorial_category_changes WHERE question_id=?"
    args=[qid]
    if before is not None:
        sql+=" AND id<?"
        args.append(before)
    rows=[dict(r) for r in db.execute(sql+" ORDER BY id DESC LIMIT ?",[*args,PAGE_SIZE+1])]
    return rows[:PAGE_SIZE],len(rows)>PAGE_SIZE


def install_search(app,folder,authorize):
    @app.get("/api/editorial/search/logs")
    def search_logs():
        authorize(*ROLES)
        start,end,agent=filters()
        off=offset()
        run_where,run_args = date_agent("started","agent",start,end,agent)
        item_where,item_args = date_agent("received","agent",start,end,agent)
        with connect(folder,mode="ro") as db:
            db.execute("BEGIN")
            logs,more = sql_page(db,f"""SELECT id,kind,agent,batch_key,started,finished,status,error,attempt,processed,
                tracked,checked,old_added,old_duplicates,started stamp FROM editorial_batches WHERE 1=1 {run_where}
                UNION ALL SELECT NULL,'unbatched',agent,NULL,NULL,NULL,'unreported','',NULL,NULL,
                   NULL,NULL,NULL,NULL,max(received) stamp FROM editorial_deliveries WHERE batch IS NULL {item_where}
                   GROUP BY date(received,'unixepoch','+8 hours'),agent
                ORDER BY stamp DESC,id DESC,agent""",[*run_args,*item_args],off)
            for row in logs:
                row["day"] = dated(row["stamp"]) if row["stamp"] else None
                if row["kind"] == "unbatched" and not row["day"]:
                    row["counts"]=totals(db,"d.batch IS NULL AND d.agent=? AND d.received=0",[row["agent"]])
                elif row["kind"] == "unbatched":
                    midnight=datetime.combine(date.fromisoformat(row["day"]),time(),BEIJING)
                    row["counts"]=totals(db,"d.batch IS NULL AND d.agent=? AND d.received>=? AND d.received<?",
                                         [row["agent"],int(midnight.timestamp()),int(midnight.timestamp())+86400])
                elif row["tracked"]:
                    row["counts"]=totals(db,"d.batch=?",[row["id"]])
                else:
                    row["counts"]=dict(received=row["old_added"]+row["old_duplicates"],
                                       duplicate=row["old_duplicates"],classified=None,review=None,sorting=None,skipped=None)
                row.pop("old_added")
                row.pop("old_duplicates")
            agents=[r[0] for r in db.execute("""SELECT agent FROM editorial_batches UNION SELECT agent FROM
                                                editorial_deliveries ORDER BY agent LIMIT 100""")]
            running=bool(db.execute("SELECT 1 FROM editorial_batches WHERE kind='builtin' AND status='running' LIMIT 1").fetchone())
        ctl=app.extensions.get("collection",{})
        return jsonify(logs=logs,more=more,page=off//PAGE_SIZE+1,agents=agents,frequency=CLOCK_LABEL,
                       enabled=bool(ctl.get("enabled",lambda:False)()),running=running,sources=SOURCES)

    @app.get("/api/editorial/search/items")
    def search_items():
        authorize(*ROLES)
        start,end,agent = filters()
        off=offset()
        batch=request.args.get("batch","")
        status=request.args.get("status","")
        category=request.args.get("category","")
        batch_key=request.args.get("batch_key","").strip()
        where,args=["1=1"],[]
        if request.args.get("undated")=="1":
            where.append("d.received=0 AND d.batch IS NULL")
        if request.args.get("receipt"):
            key=request.args["receipt"]
            if not key.isascii() or not key.isdecimal() or not 0<len(key)<=15:
                abort(400,description="回执编号无效。")
            where.append("d.receipt=?")
            args.append(int(key))
        if batch=="unbatched":
            where.append("d.batch IS NULL")
        elif batch:
            if not batch.isascii() or not batch.isdecimal() or len(batch)>15 or int(batch)<1:
                abort(400,description="无效的批次编号。")
            where.append("d.batch=?")
            args.append(int(batch))
        if batch_key:
            if len(batch_key)>160:
                abort(400,description="批次名称过长。")
            if batch_key.startswith("#") and batch_key[1:].isascii() and batch_key[1:].isdecimal() and len(batch_key)<=16:
                where.append("d.batch=?")
                args.append(int(batch_key[1:]))
            else:
                where.append("b.batch_key=?")
                args.append(batch_key)
        if category=="unclassified":
            where.append(f"{CATEGORY} IS NULL")
        elif category:
            if category not in CATEGORIES:
                abort(400,description="未知的题型。")
            where.append(f"{CATEGORY}=?")
            args.append(category)
        if status=="classified":
            where.append(f"({STATE}) IN ('auto','manual','accepted')")
        elif status:
            if status not in STATES:
                abort(400,description="未知的处理状态。")
            where.append(f"({STATE})=?")
            args.append(status)
        if agent:
            where.append("d.agent=?")
            args.append(agent)
        if start is not None:
            where.append("""((d.batch IS NULL AND d.received>=? AND d.received<?) OR
                         d.batch IN (SELECT id FROM editorial_batches WHERE started>=? AND started<?))""")
            args += [start,end,start,end]
        with connect(folder,mode="ro") as db:
            rows,more=sql_page(db,f"""SELECT {FIELDS},{STATE} state {JOINS}
                               WHERE {' AND '.join(where)} ORDER BY d.id DESC""",args,off)
        return jsonify(items=rows,more=more,page=off//PAGE_SIZE+1)

    @app.get("/api/editorial/search/batches/<int:bid>")
    def search_batch(bid):
        authorize(*ROLES)
        from editorial_batches import batch_row
        with connect(folder,mode="ro") as db:
            db.execute("BEGIN")
            row=dict(batch_row(db,bid))
            before=request.args.get("before",str(2**31-1))
            if len(before)>10 or not before.isascii() or not before.isdecimal():
                abort(400,description="尝试编号无效。")
            attempts = [dict(r) for r in db.execute("""SELECT attempt,status,started,finished,error FROM editorial_batch_attempts
                            WHERE batch=? AND attempt<? ORDER BY attempt DESC LIMIT ?""",(bid,int(before),PAGE_SIZE+1))]
        return jsonify(batch=row,attempts=attempts[:PAGE_SIZE],more=len(attempts)>PAGE_SIZE)

    @app.get("/api/editorial/search/items/<int:did>")
    def search_item(did):
        authorize(*ROLES)
        with connect(folder,mode="ro") as db:
            db.execute("BEGIN")
            row=db.execute(f"""SELECT {FIELDS},{STATE} state,i.raw,i.agent original_agent,i.external_id original_id,
                j.category model_category,j.title model_title,j.classification_version model_version,j.error sort_error,
                r.decision,r.category reviewed_category,r.title reviewed_title,r.reason reviewed_reason,
                r.actor,r.version review_version,r.decided,b.status batch_status,b.processed,b.batch_key
                {JOINS} WHERE d.id=?""",(did,)).fetchone()
            if not row:
                abort(404,description="找不到这次投递。")
            out=dict(row)
            first=db.execute("""SELECT id FROM editorial_deliveries WHERE receipt=?
                ORDER BY (duplicate IS 1),id LIMIT 1""",(row["receipt"],)).fetchone()
            out["original_delivery_id"]=first["id"] if first else None
            raw=json.loads(out.pop("raw"))
            out.update(body=raw["body"],materials=raw.get("materials",""),original_source=raw["source"],
                       original_category=raw.get("category"),original_version=raw.get("classification_version"))
            reason=db.execute("SELECT reason FROM editorial_review_reasons WHERE receipt=?",(row["receipt"],)).fetchone()
            out["reason"]=row["reviewed_reason"] or row["sort_error"] or (reason[0] if reason else "")
            qid=row["question_id"]
            out["changes"]=[]
            if qid:
                out["changes"],out["more_changes"]=changes_page(db,qid)
                out["published"]=db.execute("SELECT max(version) FROM question_releases WHERE question_id=?",(qid,)).fetchone()[0]
                out["revisions"]=db.execute("SELECT count(*) FROM editorial_revisions WHERE question_id=?",(qid,)).fetchone()[0]
                owner=db.execute("""SELECT d.batch,b.processed,r.decided FROM editorial_deliveries d
                    LEFT JOIN editorial_batches b ON b.id=d.batch LEFT JOIN editorial_receipt_reviews r ON r.receipt=d.receipt
                    WHERE d.receipt=? AND d.duplicate IS NOT 1 ORDER BY d.id LIMIT 1""",(row["receipt"],)).fetchone()
                out["prepared"]=bool(owner and owner["decided"] and (owner["batch"] is None or owner["processed"]))
                from editorial_preparation import queue_summary
                summary=queue_summary(db,qid)
                out["preparation"]={k:summary[k] for k in ("status","label","next_action")}
            out["source_count"]=db.execute("SELECT count(*) FROM editorial_deliveries WHERE receipt=?",
                                           (row["receipt"],)).fetchone()[0]
        return jsonify(out)

    @app.get("/api/editorial/search/items/<int:did>/changes")
    def older_changes(did):
        authorize(*ROLES)
        value=request.args.get("before","")
        if not value.isascii() or not value.isdecimal() or len(value)>15:
            abort(400,description="修正记录编号无效。")
        with connect(folder,mode="ro") as db:
            row=db.execute("""SELECT i.question_id FROM editorial_deliveries d JOIN editorial_inbox i ON i.id=d.receipt
                              WHERE d.id=?""",(did,)).fetchone()
            if not row:
                abort(404,description="找不到这次投递。")
            changes,more=changes_page(db,row["question_id"],int(value))
        return jsonify(changes=changes,more=more)

    @app.get("/api/editorial/search/skills")
    def search_skills():
        authorize(*ROLES)
        off=offset()
        with connect(folder) as db:
            db.execute("BEGIN IMMEDIATE")
            skill=current_skill(db)
            skill["verification"]=reviewed_predictions(db)
            versions,more=sql_page(db,"""SELECT h.id,h.version,h.activated,
                json_extract(v.payload,'$.confirmed_count') confirmed_count FROM editorial_skill_history h
                JOIN editorial_classification_versions v ON v.version=h.version ORDER BY h.id DESC""",[],off)
        return jsonify(current=skill,versions=versions,more=more,page=off//PAGE_SIZE+1,categories=CATEGORIES)
