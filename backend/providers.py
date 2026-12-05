"""Explicit server-side provider selection; never silently fall back."""
import os, json, urllib.request, re
from pathlib import Path

def load_config():
    path=Path(__file__).resolve().parents[1]/'.env'
    if path.exists():
        for line in path.read_text().splitlines():
            key, sep, value=line.partition('=')
            if sep and key.strip() in {'NOWRA_PROVIDER','GEMINI_API_KEY','GEMINI_MODEL','NOWRA_MODEL'}:
                os.environ.setdefault(key.strip(),value.strip().strip('"').strip("'"))
load_config()

def provider():
    return os.getenv('NOWRA_PROVIDER','ollama').lower()

def generate(messages, planning, *, selected=None, schema=None, timeout=75):
    selected = selected or provider()
    if selected == 'gemini':
        key=os.environ.get('GEMINI_API_KEY','')
        model=os.environ.get('GEMINI_MODEL','gemini-3.1-flash-lite')
        if not key or not re.fullmatch(r'[a-zA-Z0-9._-]+',model):
            raise ValueError('Missing or invalid Gemini configuration')
        payload={'systemInstruction':{'parts':[{'text':messages[0]['content']}]},'contents':[{'role':'model' if m['role']=='assistant' else 'user','parts':[{'text':m['content']}]} for m in messages[1:]],'generationConfig':{'maxOutputTokens':4096,**({'responseMimeType':'application/json'} if planning or schema else {})}}
        if schema and set(schema.get('properties', {})) == {'answer'}:
            payload['generationConfig']['maxOutputTokens'] = 256
        if schema and set(schema.get('properties', {})) == {'supported', 'correctedAnswer', 'sourceIds'}:
            payload['generationConfig']['maxOutputTokens'] = 512
        if model in {'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'}:
            payload['generationConfig']['thinkingConfig'] = {'thinkingLevel': 'minimal'}
        if schema:
            payload['generationConfig']['responseJsonSchema'] = schema
        req=urllib.request.Request('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',data=json.dumps(payload).encode(),headers={'Content-Type':'application/json','x-goog-api-key':key})
        with urllib.request.urlopen(req,timeout=timeout) as response:
            result = json.load(response)
            if result.get('promptFeedback', {}).get('blockReason'):
                raise ProviderBlocked()
            candidate = result['candidates'][0]
            if candidate.get('finishReason') in {
                'SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'RECITATION', 'MODEL_ARMOR',
            }:
                raise ProviderBlocked()
            parts=candidate['content']['parts']
            return ''.join(x.get('text','') for x in parts if not x.get('thought'))
    if selected != 'ollama': raise ValueError('Unknown provider')
    if schema:
        return generate_local_coach(messages, schema, timeout=timeout)
    payload={'model':os.getenv('NOWRA_MODEL','qwen2.5:3b'),'messages':messages,'stream':False,'options':{'num_predict':1200 if planning else 650},**({'format':'json'} if planning else {})}
    req=urllib.request.Request('http://127.0.0.1:11434/api/chat',data=json.dumps(payload).encode(),headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=75) as response:
        return json.load(response)['message']['content']


class LocalModelRequired(ValueError):
    pass


class ProviderBlocked(ValueError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def generate_local_coach(messages, schema, *, timeout=75):
    model = os.getenv('NOWRA_MODEL', 'qwen2.5:3b').strip()
    if not model or re.search(r'(:cloud|-cloud)(?:$|:)', model, re.IGNORECASE):
        raise LocalModelRequired()

    # Keep both the model check and inference on the loopback server.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    base = 'http://127.0.0.1:11434/api/'
    with opener.open(base + 'tags', timeout=5) as response:
        models = json.load(response)['models']
    model_names = {model, model + ':latest'} if ':' not in model else {model}
    if not any(
        entry.get('name') in model_names and entry.get('size', 0) > 0
        and entry.get('details', {}).get('format') == 'gguf'
        and not entry.get('remote_model') and not entry.get('remote_host')
        for entry in models
    ):
        raise LocalModelRequired()

    payload = {
        'model': model, 'messages': messages, 'stream': False, 'format': schema,
        'keep_alive': '30m',
        'options': {'num_predict': 256 if set(schema.get('properties', {})) == {'answer'} else 512 if set(schema.get('properties', {})) == {'supported', 'correctedAnswer', 'sourceIds'} else 1800,
                    'num_ctx': 8192, 'temperature': 0.2},
    }
    request = urllib.request.Request(
        base + 'chat', data=json.dumps(payload).encode(),
        headers={'Content-Type': 'application/json'},
    )
    with opener.open(request, timeout=timeout) as response:
        return json.load(response)['message']['content']


def research(messages, *, timeout=60):
    """Return grounded text and provenance without altering ordinary generation."""
    model = os.getenv('GEMINI_MODEL', 'gemini-3.1-flash-lite')
    key = os.getenv('GEMINI_API_KEY', '')
    if not key or not re.fullmatch(r'[a-zA-Z0-9._-]+', model):
        raise ValueError('Missing or invalid Gemini configuration')
    payload = {
        'systemInstruction': {'parts': [{'text': messages[0]['content']}]},
        'contents': [{'role': 'user', 'parts': [{'text': messages[-1]['content']}]}],
        'tools': [{'google_search': {}}],
        'generationConfig': {'maxOutputTokens': 4096},
    }
    request = urllib.request.Request(
        'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
        data=json.dumps(payload).encode(),
        headers={'Content-Type': 'application/json', 'x-goog-api-key': key})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        result = json.load(response)
    if result.get('promptFeedback', {}).get('blockReason'):
        raise ProviderBlocked()
    candidate = result['candidates'][0]
    if candidate.get('finishReason') in {'SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'RECITATION', 'MODEL_ARMOR'}:
        raise ProviderBlocked()
    parts = [p for p in candidate['content']['parts'] if not p.get('thought')]
    return {'text': ''.join(p.get('text', '') for p in parts),
            'grounding': candidate.get('groundingMetadata', {})}
