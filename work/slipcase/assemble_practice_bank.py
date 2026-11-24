import json


def install_practice_bank(source, output):
    """Build the same question text and category rubrics for the app and its review service."""
    directory = source.parent / "xinjiang-bank"
    draft = directory / "output"
    catalog = json.loads((draft / "catalog-bank.json").read_text(encoding="utf-8"))
    rubrics = json.loads((draft / "rubric-templates.json").read_text(encoding="utf-8"))
    corrections_file = directory / "question-corrections.json"
    corrections = json.loads(corrections_file.read_text(encoding="utf-8"))
    questions = {q["id"]: dict(q) for q in catalog["questions"]}
    if len(questions) != len(catalog["questions"]):
        raise ValueError("Duplicate question IDs in the draft bank")
    topics = {}
    groups = {}
    for category, rows in catalog["groups"].items():
        groups[category] = {}
        for topic, label, *ids in rows:
            groups[category][topic] = [topic, label]
            for question_id in ids:
                if question_id in topics:
                    raise ValueError(f"Multiple primary topics for {question_id}")
                topics[question_id] = topic

    for question_id, changes in corrections.items():
        question = questions.setdefault(question_id, {})
        question.update(changes)
        if "topicId" in question:
            topics[question_id] = question.pop("topicId")

    for question_id, question in questions.items():
        if question["id"] != question_id:
            raise ValueError(f"Question ID mismatch for {question_id}")
        category, = question["categories"]
        groups[category][topics[question_id]].append(question_id)
        # The draft includes classroom exercises and mock papers as well as recalled exams.
        question["source"] = {"label": question["source"]["label"]}
        question.pop("suggestedTitle", None)
        question.pop("titleAuto", None)
        question.pop("meta", None)

    bank = {"questions": list(questions.values()), "rubrics": rubrics,
            "groups": {category: list(rows.values()) for category, rows in groups.items()}}
    payload = json.dumps(bank, ensure_ascii=False, separators=(",", ":"))
    (source / "coaching" / "practice-bank.json").write_text(payload, encoding="utf-8")
    (output / "practice-bank-data.js").write_text("window.practiceBank = " + payload + ";\n", encoding="utf-8")
