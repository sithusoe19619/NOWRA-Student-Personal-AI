"""Search the bundled, reviewed learning resources with a local FTS5 index."""

import json
import re
import sqlite3
from pathlib import Path
from threading import Lock

CATALOG = Path(__file__).resolve().parents[1] / 'knowledge_base'
INDEX_LOCK = Lock()
_cached_index = None
STOP_WORDS = set(
    'a an and about at be by can could do does for from have how i in is it me my of on or '
    'please so should that the this to use was what when where which who will with would you '
    'your help first next now plan want study minutes minute days day make tell week weeks '
    'career learner learn learning beginner goal get work want been time there these '
    'first second third fourth last option one more details'.split()
)


class CatalogError(RuntimeError):
    pass


def terms(text):
    return list(dict.fromkeys(
        word for word in re.findall(r'[a-z0-9]+', text.lower())
        if len(word) > 1 and word not in STOP_WORDS and not word.isdecimal()
    ))[:22]


def build_index(documents):
    index = None
    try:
        index = sqlite3.connect(':memory:', check_same_thread=False)
        index.execute('CREATE VIRTUAL TABLE passages USING fts5(id UNINDEXED, title, topics, body, tokenize="porter unicode61")')
        metadata = {}
        for document in documents:
            opening, header, content = document.split('---\n', 2)
            entry = json.loads(header)
            if opening or entry['id'] in metadata or not entry['url'].startswith('https://'):
                raise ValueError('Invalid resource metadata')
            metadata[entry['id']] = entry
            for section in re.split(r'^##\s+', content, flags=re.MULTILINE):
                section = section.strip()
                if section:
                    index.execute('INSERT INTO passages VALUES (?, ?, ?, ?)', (
                        entry['id'], entry['title'], ' '.join(entry['topics']), section,
                    ))
        index.commit()
        return index, metadata
    except (sqlite3.Error, ValueError, KeyError, TypeError, AttributeError) as exc:
        if index is not None:
            index.close()
        raise CatalogError('The learning catalog could not be indexed. Check the catalog files and Python SQLite FTS5 support.') from exc


def retrieve(question, context='', previous='', budget=None, level=''):
    global _cached_index
    try:
        documents = tuple(file.read_text(encoding='utf-8') for file in sorted(CATALOG.glob('*.md')))
    except OSError as exc:
        raise CatalogError('The learning catalog could not be read.') from exc
    if not documents:
        raise CatalogError('The learning catalog is empty.')

    # Resolve direct matches first; context fills gaps for next-step questions and references.
    queries = [terms(question), terms(previous + ' ' + context)]
    result = []
    selected = set()
    with INDEX_LOCK:
        if _cached_index is None or _cached_index[0] != documents:
            index, metadata = build_index(documents)
            if _cached_index is not None:
                _cached_index[1].close()
            _cached_index = (documents, index, metadata)
        _, index, metadata = _cached_index
        for words in queries:
            if not words:
                continue
            expression = ' OR '.join(f'"{word}"' for word in words)
            rows = index.execute(
                'SELECT id, body, bm25(passages, 0, 5, 8, 1) AS rank '
                'FROM passages WHERE passages MATCH ? ORDER BY rank, id LIMIT 16',
                (expression,),
            ).fetchall()

            def score(row):
                entry = metadata[row[0]]
                exercise_minutes = entry.get('minutes')
                fits = budget and exercise_minutes and exercise_minutes <= budget
                return row[2] * (1.3 if fits else 1) * (1.15 if entry['level'].lower() == level.lower() else 1)

            for resource_id, body, _ in sorted(rows, key=score):
                if resource_id in selected:
                    continue
                selected.add(resource_id)
                result.append({**metadata[resource_id], 'excerpt': body[:850]})
                if len(result) == 4:
                    break
            if result:
                break
    return result
