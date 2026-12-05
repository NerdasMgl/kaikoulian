"""Assess one frozen learner answer and publish verifiable observations before its rewrites."""
from notebook_data import clauses
from notebook_model import grade


def inputs(attempt, job):
    rubric = job["rubric"]
    try:
        clauses(rubric)
    except ValueError:
        rubric = "1. " + rubric.strip()
    answer = dict(kind="recorded" if attempt["input"] == "audio" else "typed", complete=bool(job["complete"]),
                  segments=[dict(text=attempt["transcript"], start=0, end=0)])
    return dict(category=job["category"], stem=attempt["question"]), answer, rubric


def prepare_mobile(app, attempt, job):
    return grade(app, *inputs(attempt,job), mobile=True, draft_only=True)


def review_mobile(app, attempt, job, draft):
    return grade(app, *inputs(attempt,job), mobile=True, prior=draft)


def present(attempt, job, result, partial=False):
    # Preserve the saved model draft. The phone aligns character offsets to local audio.
    def location(ref):
        return {key:ref[key] for key in ("left","right","quote")}
    findings = []
    for raw in result["findings"]:
        if partial and raw["kind"]=="next":
            continue
        row = {**raw, "refs":[location(ref) for ref in raw["refs"]]}
        if "edits" in row:
            row["edits"] = [{**e, "source":location(e["source"])} for e in row["edits"]]
        findings.append(row)
    def texts(kind):
        return [row["text"] for row in findings if row["kind"] == kind]
    return dict(questionId=attempt["app_key"], rubricVersion=attempt["rubric_version"],
                provider="DeepSeek", model=result["model"], score=result["score"], rationale=result["rationale"],
                summary=result["rationale"], strengths=texts("strength"), weaknesses=texts("gap"),
                actions=texts("next"), nextPracticeGoal=" ".join(texts("next")),
                nextPracticeCriterionId=result["nextPracticeCriterionId"], criteria=result["criteria"],
                transcriptStatus=job["source_status"], transcriptComplete=bool(job["complete"]), feedbackFormat=2,
                findings=findings, checks=result["checks"], partial=partial)
