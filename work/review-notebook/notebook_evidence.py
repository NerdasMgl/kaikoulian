"""Number verbatim phrases so the model can point at real words without guessing timestamps."""
import re


def phrase_bounds(text):
    boundaries = [m.end() for m in re.finditer(r"[，。；！？,;!?\n]+", text)]
    start = 0
    for end in [*boundaries, len(text)]:
        if end <= start:
            continue
        # Short introductory fragments stay with the statement they introduce.
        if end < len(text) and sum(c.isalnum() for c in text[start:end]) < 5:
            continue
        yield start, end
        start = end


def make_ref(answer, line, left, right):
    s = answer["segments"][line]
    text = s["text"][left:right]
    ref = dict(line=line, left=left, right=right, quote=text, start=s["start"], end=s["end"], timing="segment")
    all_times = answer.get("wordTimes", [])
    if line < len(all_times) and len(all_times[line]) == len(s["text"]):
        times = all_times[line]
        spoken = [i for i in range(left, right) if s["text"][i].isalnum()]
        matched = [i for i in spoken if times[i] is not None]
        if matched and len(matched) >= .7 * len(spoken) and matched[0]-spoken[0] <= 2 and spoken[-1]-matched[-1] <= 2:
            first, last = times[matched[0]], times[matched[-1]]
            following = next((t for t in times[right:] if t is not None and t > last), s["end"])
            start = max(s["start"], round(first-.12, 3))
            end = min(s["end"], round(last+.72, 3), following)
            if end > start:
                return dict(ref, start=start, end=end, timing="phrase")
    for old in answer.get("timedQuotes", []):
        if old["line"] == line and old["quote"].strip("，。；！？,;!? ") == text.strip("，。；！？,;!? "):
            return dict(ref, start=old["start"], end=old["end"], timing="phrase")
    return ref


def passages(answer):
    refs = {}
    for line, s in enumerate(answer["segments"]):
        for left, right in phrase_bounds(s["text"]):
            refs[len(refs)+1] = make_ref(answer, line, left, right)
    return refs
