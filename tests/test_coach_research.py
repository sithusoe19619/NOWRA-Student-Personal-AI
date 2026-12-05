import json
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from backend import coach_research as r
from backend.providers import research
from backend.coach_chat import ask_coach, validated_reply


def grounded(answer='Security+ exam-only fee: $425 USD (United States).'):
    return {'text': answer, 'grounding': {
        'groundingChunks': [{'web': {'uri': 'https://www.comptia.org/testing/exam-vouchers', 'title': 'CompTIA'}}],
        'groundingSupports': [{'segment': {'startIndex': 0, 'endIndex': len(answer.encode()), 'text': answer}, 'groundingChunkIndices': [0]}],
        'searchEntryPoint': {'renderedContent': '<div>Search suggestions</div>'}}}

class ResearchTests(unittest.TestCase):
    def test_router_and_followup(self):
        self.assertTrue(r.requested('Cybersecurity exams and fees?', []))
        self.assertTrue(r.requested('What about those?', [{'r':'u','m':'Exam fees?'}]))
        self.assertFalse(r.requested('Explain DNS', []))

    def test_official_domain_boundaries(self):
        self.assertTrue(r.official('store.comptia.org'))
        self.assertFalse(r.official('comptia.org.evil.example'))
        self.assertFalse(r.safe_url('javascript:alert(1)'))
        self.assertFalse(r.safe_url('https://user:pass@example.com'))

    def test_utf8_support(self):
        answer, sources, supports = r.evidence(grounded('Exam fee: €300.'))
        self.assertEqual(supports[0]['text'], answer)
        self.assertTrue(sources[0]['official'])

    def test_invalid_offsets_are_not_evidence(self):
        data=grounded();data['grounding']['groundingSupports'][0]['segment']['endIndex']=9999
        self.assertEqual(r.evidence(data)[2], [])

    @patch('backend.coach_research.generate', return_value='{"supported":true,"issues":""}')
    @patch('backend.coach_research.research', return_value=grounded())
    def test_verified_price_survives(self, search, review):
        result=r.run('Exam fees?', [], lambda x: None)
        self.assertIn('$425',result['answer'])
        self.assertEqual(result['research']['status'],'complete')
        self.assertIn('attribution',result['research'])
        search.assert_called_once()

    @patch('backend.coach_research.research')
    def test_unofficial_price_is_never_displayed(self, search):
        data=grounded();data['grounding']['groundingChunks'][0]['web']['uri']='https://blog.example/fees'
        search.return_value=data
        result=r.run('Exam fees?', [], lambda x: None)
        self.assertNotIn('$425',result['answer'])
        self.assertEqual(search.call_count,2)

    @patch('backend.coach_research.research', side_effect=HTTPError('https://example.com',429,'quota',{},None))
    def test_quota_is_explicit_without_retry(self, search):
        result=r.run('Exam fees?', [], lambda x: None)
        self.assertIn('usage limit',result['answer'])
        search.assert_called_once()

    @patch('backend.coach_research.research')
    @patch('backend.coach_chat.generate', return_value='{"answer":"General exam guidance."}')
    def test_local_permission_never_searches(self, generate, search):
        ask_coach({'question':'Exam fees?', 'cloudConsent':False})
        search.assert_not_called()

    def test_unsourced_price_preserves_other_sentences(self):
        result=validated_reply(json.dumps({'answer':'Security+ is an introductory certification. The fee is $300.'}),[])
        self.assertIn('introductory certification',result['answer'])
        self.assertNotIn('$300',result['answer'])

    @patch.dict(os.environ, {'GEMINI_API_KEY':'test','GEMINI_MODEL':'gemini-3.1-flash-lite'})
    @patch('backend.providers.urllib.request.urlopen')
    def test_research_transport_keeps_metadata(self, open_url):
        open_url.return_value.__enter__.return_value.read.return_value=json.dumps({'candidates':[{'content':{'parts':[{'text':'Result'}]},'groundingMetadata':{'groundingChunks':[]}}]}).encode()
        result=research([{'role':'system','content':'Public research'},{'role':'user','content':'Fees?'}])
        payload=json.loads(open_url.call_args.args[0].data)
        self.assertEqual(payload['tools'],[{'google_search':{}}])
        self.assertNotIn('responseJsonSchema',payload['generationConfig'])
        self.assertIn('grounding',result)
