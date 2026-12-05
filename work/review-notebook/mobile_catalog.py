"""The candidate-facing projection of the question sheets. Never serialize an answer."""
FOLDERS = {"应急应变":"onsite", "计划组织":"events", "综合分析":"social",
           "人际关系":"collaboration","特殊题型":"special-format"}


def release(flow, key, version=None, *, include_rubric=False):
    q = flow.questions.get(key)
    if q is None:
        return None
    editions = flow.versions(q)
    required = max(1, min(2, len(q["answers"])))
    approved = {item["v"] for item in editions if len(flow.approved(q, item["v"])) >= required}
    selected = max(approved, default=0) if version is None else version - 1
    if (selected != 0 and selected not in approved) or not 0 <= selected < len(editions):
        return None
    item = editions[selected]
    result = dict(id=key, number=q["number"], title=q["title"], body=q["stem"], category=q["category"],
                  topic=FOLDERS[q["category"]], source="开口练磨题工作台", version=selected + 1,
                  rubricVersion=selected, status="已定稿" if selected in approved else "试练中")
    if include_rubric:
        result.update(rubric=item["rubric"], question_id=None)
    return result


def catalog(flow):
    return {"edition":"workbench-v1", "questions":[release(flow, key) for key in flow.questions]}


def cloud_id(key):
    import re
    match = re.fullmatch(r"cloud-([1-9][0-9]{0,15})", key)
    return int(match[1]) if match else None


def cloud_release(db, key, version=None, *, include_rubric=False, mount=""):
    qid = cloud_id(key)
    if qid is None:
        return None
    row = db.execute("""SELECT * FROM question_releases WHERE question_id=?
                        AND (? IS NULL OR version=?) ORDER BY version DESC LIMIT 1""", (qid,version,version)).fetchone()
    if row is None:
        return None
    revision = db.execute("SELECT count(*)-1 FROM editorial_revisions WHERE question_id=? AND id<=?",
                          (qid,row["revision"])).fetchone()[0]
    result = dict(id=key, number=str(qid).zfill(4), title=row["title"],body=row["body"],category=row["category"],
                  topic=row["topic"],source=row["source"],version=row["version"],rubricVersion=revision,
                  status="已定稿", video_url=mount+"/api/app/videos/"+row["video_key"]+".mp4")
    if include_rubric:
        result.update(rubric=row["rubric"],question_id=qid)
    return result


def active_catalog(flow, db, mount):
    result = catalog(flow)
    for (qid,) in db.execute("SELECT DISTINCT question_id FROM question_releases ORDER BY question_id"):
        result["questions"].append(cloud_release(db, "cloud-"+str(qid), mount=mount))
    return result
