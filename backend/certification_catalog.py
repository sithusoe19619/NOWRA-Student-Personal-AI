"""Answer certification discovery from reviewed files, with no external requests."""
import json
import re
import math
from datetime import date
from urllib.parse import urlsplit
from backend import coach_catalog

INTENT = re.compile(r'\b(?:certifications?|certificates?|certified|certs?|exams?)\b', re.I)
ACTION = re.compile(r'\b(?:plan|schedule|quiz|practice|teach|lesson|add|save|delete|remove|reschedule|mark|update|edit|passed|earned|completed|finished)\b', re.I)
COUNT_WORDS = {word: number for number, word in enumerate(('one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'), 1)}
COUNT_TOKEN = r'(?:-?\d{1,6}|' + '|'.join(COUNT_WORDS) + r')'

def requested_count(question):
    patterns = [
        r'\b(?:top|best|first|only|just|limit(?:ed)?(?:\s+to)?|show(?:\s+me)?|list|give(?:\s+me)?|suggest|recommend)\s*(' + COUNT_TOKEN + r')\b',
        r'\b(' + COUNT_TOKEN + r')\s+(?:(?:certified|certification|professional|popular|cyber\s*security|networking|cloud)\s+){0,3}(?:exams?|certifications?|certificates?|certs?)\b',
    ]
    for pattern in patterns:
        match=re.search(pattern, question, re.I)
        if match:
            value=match[1].lower()
            return COUNT_WORDS[value] if value in COUNT_WORDS else int(value)
    return None

PRICE_REQUEST = re.compile(r'\b(?:fees?|prices?|costs?|pricing|how much|expensive|cheapest|cheaper)\b', re.I)
FOLLOW = re.compile(r'\b(?:those|these|their|them|it|that|which|beginner|entry.level|what about|more|first|second|third|last)\b', re.I)
FIELDS = {
    'Cybersecurity': r'cyber\s*security|security|soc|penetration|ethical hacking',
    'Networking': r'network(?:ing)?|network engineer',
    'Cloud computing': r'cloud|aws|azure',
    'Linux': r'linux',
    'Systems administration': r'system[s]? (?:administrat(?:ion|or)|engineer)',
    'DevOps': r'devops|kubernetes|sre',
    'Data analytics': r'data analy(?:sis|tics|st)',
    'Data engineering': r'data engineer(?:ing)?',
    'Software development': r'python|software|programming|developer',
    'Project management': r'project manage(?:ment|r)|pmp',
    'IT audit': r'audit(?:ing)?',
}

def matches(term, question):
    return re.search(r'(?<!\w)' + re.escape(term) + r'(?!\w)', question, re.I) is not None

def load():
    try:
        rows=[]
        for path in sorted(coach_catalog.CATALOG.glob('cert-*.md')):
            opening, header, _ = path.read_text(encoding='utf-8').split('---\n', 2)
            row=json.loads(header)
            if opening or row.get('kind') != 'certification' or not row['url'].startswith('https://') or not all(isinstance(row[k],str) and row[k] for k in ('id','title','publisher','level','summary','reviewed')) or not isinstance(row['fields'],list) or not row['fields'] or not isinstance(row['aliases'],list):
                raise ValueError('Invalid certification metadata')
            if row.get('examFees') is not None:
                validate_fees(row['examFees'])
            rows.append(row)
        return rows
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise coach_catalog.CatalogError('The certification catalog could not be read.') from exc


def validate_fees(fee):
    if not isinstance(fee,dict) or fee.get('currency') != 'USD' or fee.get('region') != 'United States':
        raise ValueError('Invalid fee region or currency')
    if date.fromisoformat(fee['checked']).isoformat() != fee['checked']:
        raise ValueError('Invalid fee date')
    source=fee['source'];url=urlsplit(source['url'])
    if url.scheme != 'https' or not url.hostname or url.username or url.password or source['kind'] not in ('issuer','reference') or not all(isinstance(source[k],str) and source[k] for k in ('title','publisher')):
        raise ValueError('Invalid fee source')
    if not isinstance(fee.get('options'),list) or not 1 <= len(fee['options']) <= 4:
        raise ValueError('Invalid fee options')
    for option in fee['options']:
        amount=option.get('amount')
        if type(amount) not in (int,float) or not math.isfinite(amount) or amount < 0 or not isinstance(option.get('label'),str) or not option['label']:
            raise ValueError('Invalid fee amount')
    if not isinstance(fee.get('notes',''),str):
        raise ValueError('Invalid fee notes')

def fee_text(row):
    fee=row.get('examFees')
    if not fee:
        return 'Exam fee: not yet verified in the knowledge base. Check the official issuer link.'
    amounts='; '.join('$'+format(o['amount'],',.2f').removesuffix('.00')+' USD ('+o['label']+')' for o in fee['options'])
    authority='Issuer-listed price' if fee['source']['kind']=='issuer' else 'Published reference price — not verified at issuer checkout'
    notes=(' '+fee['notes']) if fee.get('notes') else ''
    return 'Exam fee: '+amounts+'. United States; checked '+fee['checked']+'. '+authority+'.'+notes

def lookup(question, rows):
    names=[r for r in rows if any(matches(alias,question) for alias in [r['title'],*r['aliases']])]
    fields=[field for field, pattern in FIELDS.items() if re.search(r'\b(?:'+pattern+r')\b',question,re.I)]
    return names, fields

def answer(question, history):
    if ACTION.search(question):
        return None
    rows=load()
    named, fields=lookup(question,rows)
    user_turns=[t.get('content',t.get('m','')) for t in history if t.get('role',t.get('r')) in ('user','u')]
    previous=next((turn for turn in reversed(user_turns) if any(lookup(turn, rows))), user_turns[-1] if user_turns else '')
    previous_named, previous_fields=lookup(previous,rows)
    follow=bool((FOLLOW.search(question) or PRICE_REQUEST.search(question)) and (INTENT.search(previous) or previous_named or any(INTENT.search(t) for t in user_turns)))
    limit=requested_count(question)
    if limit is not None and (INTENT.search(previous) or previous_named or any(INTENT.search(t) for t in user_turns)):
        follow=True
    if not INTENT.search(question) and not named and not follow:
        return None
    if follow and not named and not fields:
        named, fields=previous_named, previous_fields
    if follow and limit is None and not lookup(question,rows)[0] and not lookup(question,rows)[1] and not re.search(r'\b(?:all|every)\b',question,re.I):
        limit=requested_count(previous)
    selected=named or [r for r in rows if not fields or any(f in r['fields'] for f in fields)]
    # Named lookups absent from our catalog must not become a generic list.
    unknown=not named and not fields and bool(re.search(r'\b(?:what is|explain|tell me about|for|in)\s+(?!the\b|each\b|different\b|various\b|certif\w*\b|exam\w*\b)\w+',question,re.I))
    if unknown:
        selected=[]
    if re.search(r'\b(?:beginners?|entry.level|start|first certification)\b',question,re.I):
        selected=[r for r in selected if r['level'] in ('Entry level','Foundational','Early career')]
    issuers=[r['publisher'] for r in rows if matches(r['publisher'],question)]
    if issuers and not named:
        selected=[r for r in selected if r['publisher'] in issuers]
    if re.search(r'\bazure\b',question,re.I):
        selected=[]
    if not named and not fields and re.search(r'\b(?:ai|artificial intelligence|machine learning|nursing|medicine|finance)\b',question,re.I):
        selected=[]
    available=len(selected)
    if limit is not None and limit <= 0:
        return {'answer':'How many exams would you like? Please choose a positive number.', 'sources':[], 'origin':'local_catalog'}
    if limit is not None:
        selected=selected[:limit]
    if not selected:
        text='I don’t have a matching exam in the reviewed certification catalog yet. Ask about another certification or field, such as cybersecurity, networking, cloud computing, Linux, data, or software development.'
    else:
        heading=(f'Here are {len(selected)} matching exams from the reviewed certification knowledge base (a representative selection):' if limit is not None else 'From the reviewed certification knowledge base (a representative selection):')
        if limit is not None and limit > available:
            heading=f'The reviewed catalog has {available} matching exams; you requested {limit}. Here are the available matches:'
        text=heading+'\n\n'+'\n\n'.join(f"{i}. {r['title']} — {', '.join(r['fields'])}\nIssuer: {r['publisher']} · Intended level: {r['level']}\n{r['summary']}\n{fee_text(r)}" for i,r in enumerate(selected,1))
        text+='\n\nPrices are stored US/USD references, not live quotes. Check the linked price source before purchase; taxes, training, renewal, and certification application fees may be additional.\n\nLevels describe the intended audience, not eligibility. Passing an exam may not fulfill every requirement for earning the certification. Use the official issuer links for details.'
    if re.search(r'\b(?:eligibility|requirements?|latest|current|versions?|deadlines?)\b',question,re.I):
        text+='\n\nCurrent exam versions, deadlines, and eligibility are not verified by this catalog; check the official issuer links.'
    sources=[{k:r[k] for k in ('id','title','publisher','url')} for r in selected]
    for row in selected:
        if row.get('examFees'):
            fee=row['examFees']; source=fee['source']
            if source['url'] != row['url']:
                sources.append({'id':row['id']+'-price','title':row['title']+' — '+source['title']+' (checked '+fee['checked']+')','publisher':source['publisher'],'url':source['url']})
    return {'answer':text,'sources':sources,'origin':'local_catalog'}
