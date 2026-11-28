"""Self-check for eval/questions.json. Run: python -I eval/scripts/selfcheck.py eval"""
import json, re, sys
from collections import Counter
from pathlib import Path

root = Path(sys.argv[1])
data = json.loads((root / 'questions.json').read_text(encoding='utf-8'))
norm = lambda s: re.sub(r'\s+', ' ', s).strip()
papers = {p['id']: p for p in data['papers']}
texts = {pid: norm((root / p['text_file']).read_text(encoding='utf-8')) for pid, p in papers.items()}
# Where the body starts, so a gold passage found earlier counts as abstract-level.
INTRO = {'2201.03545': '1. Introduction', '2401.04088': '1 Introduction', '2103.12843': 'I. I NTRODUCTION'}
STOP = set('the a an and or of in on to for with by from is are was were that this which what how why does do did its it as at be their they than into when'.split())
TYPES = {'fact', 'number', 'method', 'comparison', 'limitation', 'why'}
errors = []

ans, una = data['answerable'], data['unanswerable']
if len(ans) != 30: errors.append(f'answerable count {len(ans)} != 30')
if len(una) != 12: errors.append(f'unanswerable count {len(una)} != 12')
for pid in papers:
    a, u = sum(q['paper'] == pid for q in ans), sum(q['paper'] == pid for q in una)
    if (a, u) != (10, 4): errors.append(f'{pid}: {a} answerable / {u} unanswerable, want 10 / 4')

abstract_level = []
for i, q in enumerate(ans):
    tag = f"A{i+1} [{q['paper']}]"
    for f in ('question', 'reference_answer', 'gold_passage', 'type', 'paper'):
        if not q.get(f): errors.append(f'{tag} missing {f}')
    if q['type'] not in TYPES: errors.append(f"{tag} bad type {q['type']}")
    g, text = norm(q['gold_passage']), texts[q['paper']]
    if not 80 <= len(g) <= 400: errors.append(f'{tag} gold length {len(g)} outside 80-400')
    pos = text.find(g)
    if pos < 0: errors.append(f'{tag} gold passage NOT found verbatim: {g[:70]}...')
    elif text.count(g) > 1: errors.append(f'{tag} gold passage occurs {text.count(g)} times')
    elif pos < text.find(INTRO[q['paper']]): abstract_level.append(tag)
    # Title-only check: the answer must carry at least 2 content words that are not in the title.
    title_words = set(re.findall(r'[a-z0-9]+', papers[q['paper']]['title'].lower()))
    extra = {w for w in re.findall(r'[a-z0-9.]+', q['reference_answer'].lower()) if w not in STOP and w not in title_words}
    if len(extra) < 2: errors.append(f'{tag} answer looks derivable from the title alone')
    if re.match(r'(is|are|does|do|did|can|was|were|has|have)\b', q['question'].lower()): errors.append(f'{tag} looks like a yes/no question')

for i, q in enumerate(una):
    tag = f"U{i+1} [{q['paper']}]"
    for f in ('question', 'paper', 'why_unanswerable', 'absent_terms'):
        if not q.get(f): errors.append(f'{tag} missing {f}')
    raw = texts[q['paper']].lower()
    for t in q['absent_terms']:
        if re.search(r'\b' + re.escape(t.lower()), raw): errors.append(f'{tag} key term "{t}" IS in the paper text')

qs = Counter(norm(q['question']).lower() for q in ans + una)
errors += [f'duplicate question: {q}' for q, n in qs.items() if n > 1]
if len(abstract_level) > 4: errors.append(f'{len(abstract_level)} abstract-level questions (max 4)')

print(f"answerable: {len(ans)}  unanswerable: {len(una)}  papers: {len(papers)}")
print('types:', dict(Counter(q['type'] for q in ans)))
print(f'gold passages found verbatim: {sum(norm(q["gold_passage"]) in texts[q["paper"]] for q in ans)}/{len(ans)}')
print(f'abstract-level gold passages: {len(abstract_level)} {abstract_level}')
print(f'duplicate questions: {sum(n > 1 for n in qs.values())}')
print('\n'.join(errors) if errors else 'ALL CHECKS PASSED')
sys.exit(1 if errors else 0)
