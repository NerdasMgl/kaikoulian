#!/usr/bin/env python3
"""Verify a question or batch locally. Add --send to submit and print receipts."""
import argparse
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

DEFAULT_URL = "https://106.15.138.54/kaikoulian-try-1126/api/editorial/intake"
REQUIRED = {"agent": 100, "external_id": 160, "source": 1000, "source_url": 2000,
            "source_kind": 100, "body": 16000}
OPTIONAL = {"materials": 4000, "title": 200, "category": 30, "classification_version": 64}


class StopRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def web_url(value, *, endpoint=False):
    url = urlsplit(value)
    schemes = ("https",) if endpoint else ("https", "http")
    if (url.scheme not in schemes or not url.hostname or url.username is not None
            or url.password is not None or any(c.isspace() for c in value)):
        raise ValueError("请检查收题地址或原文链接的格式。")
    if endpoint and (url.query or url.fragment or not url.path.endswith("/api/editorial/intake")):
        raise ValueError("请从工作台复制完整的 HTTPS 收题接口地址。")


def validate(row):
    if not isinstance(row, dict):
        raise ValueError("每道题需要一个 JSON 对象。")
    if set(row) - REQUIRED.keys() - OPTIONAL.keys():
        raise ValueError("含有提交格式以外的字段。")
    for key, maximum in {**REQUIRED, **OPTIONAL}.items():
        if key in OPTIONAL and key not in row:
            continue
        value = row.get(key)
        if not isinstance(value, str) or not value.strip() or len(value) > maximum:
            raise ValueError(f"请核对 {key}，它必须是 1 到 {maximum} 字的文本。")
    web_url(row["source_url"])


def read_skill(endpoint, token, opener):
    url = endpoint.rsplit("/", 1)[0] + "/classification-skill"
    request = Request(url, headers={"Authorization": "Bearer " + token})
    with opener.open(request, timeout=30) as reply:
        data = json.loads(reply.read(100_000))
    if not isinstance(data.get("markdown"), str) or not isinstance(data.get("version"), str):
        raise ValueError("工作台没有返回有效的分类说明。")
    return data


def post_json(url, data, token, opener):
    request = Request(url, data=json.dumps(data, ensure_ascii=False).encode("utf-8"), headers={
        "Content-Type": "application/json", "Authorization": "Bearer " + token,
    }, method="POST")
    with opener.open(request, timeout=30) as reply:
        result = json.loads(reply.read(8192))
    if not isinstance(result, dict):
        raise ValueError("未取得有效回执。")
    return result


def send(row, endpoint, token, opener):
    receipt = post_json(endpoint,row,token,opener)
    if type(receipt.get("id")) is not int or receipt["id"] <= 0:
        raise ValueError("未取得有效回执。")
    return receipt["id"]


def open_batch(endpoint, token, opener, agent, key, retry):
    address = endpoint+"/batches/start"
    data = {"agent":agent, "batch_key":key}
    receipt = post_json(address,data,token,opener)
    if retry and receipt.get("status") == "failed":
        receipt = post_json(address,{**data,"retry_of":receipt["attempt"]},token,opener)
    if any(type(receipt.get(k)) is not int or receipt[k]<=0 for k in ("attempt","batch_id")):
        raise ValueError("未取得有效批次回执。")
    return receipt


def report(**fields):
    print(json.dumps(fields, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, nargs="?")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--send", action="store_true")
    group.add_argument("--rules", action="store_true", help="读取本次收题需用的分类说明和版本")
    group.add_argument("--begin", action="store_true", help="在搜索开始时登记批次")
    group.add_argument("--finish", action="store_true", help="在批内所有题都取得回执后报告完成")
    group.add_argument("--fail", metavar="原因", help="报告本批中断及原因")
    parser.add_argument("--batch", metavar="任务编号", help="本轮任务内保持不变的批次名")
    parser.add_argument("--agent", metavar="任务名称", help="与题目中的 agent 一致")
    parser.add_argument("--attempt", type=int, help="开始批次时返回的本次尝试编号")
    parser.add_argument("--retry", action="store_true", help="重新打开同一批失败的任务")
    args = parser.parse_args()
    lifecycle = args.begin or args.finish or args.fail is not None
    rows = []
    try:
        if (args.rules or lifecycle) and args.file:
            parser.error("读取规则或登记批次时无需填写题目文件。")
        if lifecycle and (not args.agent or not args.batch):
            parser.error("登记批次需要 --agent 和 --batch。")
        if args.retry and (not args.batch or not args.begin):
            parser.error("--retry 需要与 --begin 以及 --batch 一起使用。")
        if (args.finish or args.fail is not None or (args.send and args.batch)) and (args.attempt is None or args.attempt<1):
            parser.error("请用 --attempt 填写开始本次任务时返回的尝试编号。")
        if args.fail is not None and (not args.fail.strip() or len(args.fail)>1000):
            parser.error("请填写 1 到 1000 字的失败原因。")
        if args.batch is not None and (not args.batch.strip() or len(args.batch)>160):
            parser.error("请填写 1 到 160 字的任务编号。")
        if not args.rules and not lifecycle:
            if not args.file:
                parser.error("请选择题目文件，或用 --rules 读取分类说明。")
            raw = json.loads(args.file.read_text(encoding="utf-8-sig"))
            rows = raw if isinstance(raw, list) else [raw]
            for index, row in enumerate(rows, 1):
                try:
                    validate(row)
                except ValueError as exc:
                    raise ValueError(f"第 {index} 条：{exc}") from exc
            if args.batch:
                agent = args.agent or (rows[0]["agent"] if rows else None)
                if not agent or any(row["agent"] != agent for row in rows):
                    parser.error("同一批的所有题应使用同一个 agent。")
                args.agent = agent
            if not args.send:
                report(status="仅本地校验", count=len(rows))
                return 0
        endpoint = os.environ.get("KKL_INTAKE_URL", DEFAULT_URL)
        web_url(endpoint, endpoint=True)
        token = os.environ.get("KKL_INTAKE_TOKEN", "").strip()
        if not token or not token.isascii() or not token.isprintable():
            raise ValueError("请在任务的秘密配置中设置 KKL_INTAKE_TOKEN。")
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 2

    opener = build_opener(StopRedirects())
    if args.rules:
        try:
            data = read_skill(endpoint, token, opener)
        except (URLError, ValueError, OSError) as exc:
            report(status="未能读取分类说明", reason=type(exc).__name__)
            return 1
        report(version=data["version"], markdown=data["markdown"])
        return 0
    batch = None
    if args.batch:
        try:
            batch = open_batch(endpoint,token,opener,args.agent,args.batch,args.retry)
            if args.attempt is not None and batch["attempt"] != args.attempt:
                report(status="本次尝试已结束",attempt=args.attempt,current_attempt=batch["attempt"])
                return 1
            envelope = {"batch_id":batch["batch_id"], "attempt":batch["attempt"]}
            if args.finish or args.fail is not None:
                result = post_json(endpoint+"/batches/finish",
                    {**envelope, "agent":args.agent, "status":"done" if args.finish else "failed",
                     "error":args.fail or ""},token,opener)
                report(**result)
                return 0
            if args.begin:
                report(**batch)
                return 0
            if batch["status"] == "failed":
                report(**batch, hint="请保留原编号，在恢复搜题后用 --retry 重试。")
                return 1
        except (URLError, ValueError, KeyError, OSError) as exc:
            report(status="未获批次回执", http=getattr(exc,"code",None), reason=type(exc).__name__)
            return 1
    for index, row in enumerate(rows):
        try:
            rid = send({**row, **(envelope if batch else {})}, endpoint, token, opener)
        except HTTPError as exc:
            report(status="未获回执", external_id=row["external_id"], http=exc.code,
                   retry_after=exc.headers.get("Retry-After"), remaining=len(rows)-index-1)
            return 1
        except (URLError, ValueError, OSError) as exc:
            report(status="未获回执", external_id=row["external_id"],
                   reason=type(exc).__name__, remaining=len(rows)-index-1)
            return 1
        report(status="已收件", external_id=row["external_id"], id=rid)
    return 0


if __name__ == "__main__":
    sys.exit(main())
