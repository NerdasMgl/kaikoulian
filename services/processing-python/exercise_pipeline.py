"""Replay existing labelled synthetic recordings through the running local meeting API."""
import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
from urllib import request, error
import uuid
import wave

from consume import RATE, decode

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = ROOT / ".meeting"
RECEIPTS = ROOT / "meeting/evidence/processing"
BASE = "http://127.0.0.1:" + os.environ.get("PORT", "4720")
SAMPLES = ROOT / "work/review-notebook/samples"
if os.environ.get("MEETING_ENV") != "meeting" or os.environ.get("MEETING_STORAGE") != "local":
    raise RuntimeError("Only for the independent local meeting environment")
RECEIPTS.mkdir(parents=True, exist_ok=True)
keyfile = PRIVATE / "processing-demo-account.json"
new = not keyfile.exists()
if sys.argv[1:] not in ([], ["--repeat"]):
    raise SystemExit("Usage: exercise_pipeline.py [--repeat]")
repeat = sys.argv[1:] == ["--repeat"]
if repeat and new:
    raise RuntimeError("Repeat needs the simulated account that made the original single answer")
if new:
    with open(keyfile, "x", opener=lambda p, flags: os.open(p, flags, 0o600)) as f:
        json.dump(dict(username="sample-"+secrets.token_hex(7),password=secrets.token_urlsafe(24),
                       deviceId=str(uuid.uuid4()),client="mobile"), f)
account=json.loads(keyfile.read_text())
token=None

def api(path,body=None):
    data=None if body is None else json.dumps(body).encode()
    hdr={"Content-Type":"application/json"}
    if token:
        hdr["Authorization"]="Bearer "+token
    req=request.Request(BASE+"/api/"+path,data=data,headers=hdr)
    try:
        with request.urlopen(req,timeout=35) as result:
            return json.load(result)
    except error.HTTPError as exc:
        raise RuntimeError(f"{path.split('?')[0]}: HTTP {exc.code} {exc.read(1000).decode()}") from None

def uid():
    return str(uuid.uuid4())

def write(name,body):
    (RECEIPTS/name).write_text(json.dumps(body,ensure_ascii=False,indent=2)+"\n")

def read(name):
    return json.loads((RECEIPTS/name).read_text())

def replay(label, pairs, parent_attempt=None):
    name=label+"-delivery.json"
    if (RECEIPTS/name).exists():
        return read(name)["sessionId"]
    samples=[]
    with tempfile.TemporaryDirectory() as temp:
        for i,(_,clip) in enumerate(pairs):
            samples.append(decode(SAMPLES/(clip+".m4a"),Path(temp)/str(i)).tobytes())
    buf=io.BytesIO()
    with wave.open(buf,"wb") as out:
        out.setnchannels(1); out.setsampwidth(2); out.setframerate(RATE)
        for data in samples:
            out.writeframes(data)
    audio=buf.getvalue()
    body=dict(requestId=uid(),mode="single" if parent_attempt else label,thinking="concentrated",questionIds=[q for q,_ in pairs])
    if parent_attempt:
        body["parentAttemptId"]=parent_attempt
    opened=api("sessions",body)
    prefix="sessions/"+opened["id"]+"/"
    def op(action,**fields): return api(prefix+action,dict(requestId=uid(),**fields))
    op("events",type="recording_ready",positionMs=0)
    start=time.monotonic(); count=0
    for item, data in zip(opened["items"],samples):
        op("events",type="answer_start",itemId=item["id"],positionMs=round(count*1000/RATE))
        count+=len(data)//2
        while (remain:=start+count/RATE-time.monotonic())>0:
            time.sleep(min(remain,6))
            if remain>6: op("events",type="heartbeat",positionMs=round((time.monotonic()-start)*1000))
    op("finish",reason="submit",positionMs=round(count*1000/RATE))
    sha=hashlib.sha256(audio).hexdigest()
    upload=api(prefix+"uploads",dict(requestId=uid(),contentType="audio/wav",byteLength=len(audio),sha256=sha))
    put=request.Request(BASE+upload["putUrl"],method="PUT",data=audio,headers=upload["headers"])
    with request.urlopen(put,timeout=30) as res:
        assert res.status in (200,201,204)
    # Let the independent reconciliation worker recover the missing callback for the single.
    if label!="single": api("uploads/"+upload["id"]+"/confirm",{})
    for _ in range(90):
        state=api("uploads/"+upload["id"])
        if state["status"]=="accepted": break
        if state["status"]=="invalid": raise RuntimeError(state["error"])
        time.sleep(1)
    assert state["status"]=="accepted",state
    write(name,{"environment":"本机独立会议环境 / NestJS HTTP、PostgreSQL、pg-boss、版本化私有本地材料目录",
                "data":"项目已标注模拟的合成配音，照实际时长提交。程序回放，不是真机麦克风测量。",
                "clips":[v[1] for v in pairs],"sha256":sha,"durationMs":round(count/RATE*1000),
                "sessionId":opened["id"],"uploadId":upload["id"],"receipt":state["receipt"],"arrivedAt":state["arrivedAt"],
                "callback":"后台主动发现已上传对象" if label=="single" else "客户端主动确认",
                **({"parentAttemptId":parent_attempt} if parent_attempt else {})})
    return opened["id"]

login=api("auth/register" if new else "auth/login",account); token=login["token"]
# Only mark the private, freshly generated identity used by this dedicated fixture.
subprocess.run(["node","-e","const {Pool}=require('pg'); const p=new Pool({connectionString:process.env.DATABASE_URL}); p.query(\"update users set simulated=true where id=$1 and username=$2 and role='candidate'\",process.argv.slice(1)).then(r=>{if(r.rowCount!==1)throw Error('wrong simulation identity')}).finally(()=>p.end())",login["user"]["id"],account["username"]],check=True)
def credit_totals(data):
    return {key:data[key] for key in ("available","reserved","consumed")}

if repeat:
    original_receipt=read("single-report.json")
    original=api("sessions/"+original_receipt["sessionId"])
    first=original["items"][0]
    assert first["questionId"]=="xj0489" and first["report"]["id"]==original_receipt["items"][0]["report"]["id"]
    before_path=PRIVATE/"repeat-baseline.json"
    if not before_path.exists():
        assert not (RECEIPTS/"repeat-delivery.json").exists(), "Baseline must precede the repeat"
        before_path.write_text(json.dumps({"attempts":api("questions/xj0489")["attempts"],
                                           "balance":credit_totals(api("credits"))}))
    before=json.loads(before_path.read_text())
    cases={"repeat":replay("repeat",[("xj0489","phone-b")],first["attemptId"])}
else:
    cases={"single":replay("single",[("xj0489","phone-a")]),
           "mock":replay("mock",[("q1","garden-b"),("q2","reading-a"),("xj0489","phone-b")])}
print(cases,flush=True)
for label,case in cases.items():
    deadline=time.monotonic()+1200
    while time.monotonic()<deadline:
        current=api("sessions/"+case)
        if current["state"] in ("ready","final_failed","input_insufficient"): break
        time.sleep(5)
    credit=api("credits")
    result={"recordedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"source":"合成录音、真实 ASR 和真实模型 / 本地独立会议环境","state":current["state"],
            "sessionId":case,"mode":current["mode"],"items":current["items"],"summary":current["summary"],"boundaries":current["boundaries"],"processingEvents":current["events"],
            "settlements":[x for x in credit["entries"] if x.get("reference")==case and x.get("kind")=="consume"]}
    if repeat:
        result["parentAttemptId"]=current["parentAttemptId"]
    write(label+"-report.json",result)
    print(label,result["state"],len(result["settlements"]),flush=True)
    assert result["state"]=="ready" and len(result["settlements"])==1
    assert result["settlements"][0]["amount"]==(-3 if label=="mock" else -1)
    assert all(x["report"]["status"]=="ready" for x in result["items"])
    if label=="mock": assert result["summary"]
    if repeat:
        item=result["items"][0]
        compared=api("attempts/"+item["attemptId"]+"/compare")
        after={"attempts":api("questions/xj0489")["attempts"],"balance":credit_totals(credit)}
        history={row["id"]:row for row in api("history")["items"]}
        assert compared["previous"]["id"]==first["attemptId"]==current["parentAttemptId"]
        assert compared["current"]["id"]==item["attemptId"] and compared["sameRubric"] is True
        assert compared["previous"]["text"]==first["transcript"]["text"]
        assert compared["current"]["text"]==item["transcript"]["text"] and compared["current"]["text"]!=compared["previous"]["text"]
        assert history[current["id"]]["parentAttemptId"]==first["attemptId"] and history[original["id"]]["state"]=="ready"
        assert after["attempts"]==before["attempts"]+1
        assert before["balance"]["available"]==after["balance"]["available"]+1
        assert before["balance"]["consumed"]+1==after["balance"]["consumed"] and after["balance"]["reserved"]==0
        write("repeat-comparison.json",{"recordedAt":result["recordedAt"],"source":"同一模拟账号的历史、题架、前后对照接口与额度账本。重答用原工程模拟配音 phone-b，与原答 phone-a 不同。","questionId":item["questionId"],
              "previousSessionId":original["id"],"previousReportId":first["report"]["id"],
              "currentSessionId":current["id"],"currentReportId":item["report"]["id"],
              "before":before,"after":after,"compare":compared,"settlements":result["settlements"]})
