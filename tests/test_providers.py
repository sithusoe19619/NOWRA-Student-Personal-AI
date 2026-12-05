import unittest, os, json
from unittest.mock import patch, MagicMock
from backend.providers import generate
from backend.coach import ask
class ProviderTests(unittest.TestCase):
    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test', 'GEMINI_MODEL': 'gemini-3.1-flash-lite'})
    @patch('backend.providers.urllib.request.urlopen')
    def test_flash_lite_greeting_has_a_small_output_budget(self, urlopen):
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps({
            'candidates': [{'content': {'parts': [{'text': '{"answer":"Hello!"}'}]}}],
        }).encode()
        schema = {'type': 'object', 'properties': {'answer': {'type': 'string'}}, 'required': ['answer']}
        generate([{'role': 'system', 'content': 'coach'}, {'role': 'user', 'content': 'hello'}],
                 False, selected='gemini', schema=schema)
        payload = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(payload['generationConfig']['maxOutputTokens'], 256)
        self.assertEqual(payload['generationConfig']['thinkingConfig'], {'thinkingLevel': 'minimal'})
        self.assertEqual(payload['generationConfig']['responseJsonSchema'], schema)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test', 'GEMINI_MODEL': 'gemini-2.5-flash'})
    @patch('backend.providers.urllib.request.urlopen')
    def test_plans_keep_their_output_budget_and_other_models_keep_compatible_settings(self, urlopen):
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps({
            'candidates': [{'content': {'parts': [{'text': '{"answer":"A plan"}'}]}}],
        }).encode()
        from backend.coach_chat import RESPONSE_SCHEMA
        generate([{'role': 'system', 'content': 'coach'}, {'role': 'user', 'content': 'Draft a career plan'}],
                 False, selected='gemini', schema=RESPONSE_SCHEMA)
        config = json.loads(urlopen.call_args.args[0].data)['generationConfig']
        self.assertEqual(config['maxOutputTokens'], 4096)
        self.assertNotIn('thinkingConfig', config)

    @patch.dict(os.environ, {'NOWRA_PROVIDER':'gemini','GEMINI_API_KEY':'test'})
    @patch('backend.providers.urllib.request.urlopen')
    def test_cloud(self, urlopen):
        urlopen.return_value.__enter__.return_value.read.return_value=json.dumps({'candidates':[{'content':{'parts':[{'text':'Hello'}]}}]}).encode()
        self.assertEqual(generate([{'role':'system','content':'coach'},{'role':'user','content':'hi'}],False),'Hello')
        self.assertIn('generativelanguage.googleapis.com',urlopen.call_args.args[0].full_url)
    @patch.dict(os.environ, {'NOWRA_PROVIDER':'gemini'})
    @patch('backend.coach.generate')
    def test_consent(self, gen):
        self.assertEqual(ask({'question':'hi'}).status_code,403)
        gen.assert_not_called()
    @patch.dict(os.environ, {'NOWRA_PROVIDER':'ollama'})
    @patch('backend.coach.generate',return_value='{"answer":"plan","plan":[{"title":"Linux","date":"2099-01-01","time":"10:00","minutes":30},{"title":"bad","date":"2099-01-01","time":"23:59","minutes":30}]}')
    def test_plan(self, gen):
        self.assertEqual(len(ask({'mode':'plan','dailyMinutes':60})['plan']),1)

    @patch.dict(os.environ, {'GEMINI_API_KEY':'test','GEMINI_MODEL':'gemini-3.1-flash-lite'})
    @patch('backend.providers.urllib.request.urlopen')
    def test_verification_uses_a_bounded_output_budget(self,urlopen):
        from backend.coach_chat import VERIFICATION_SCHEMA
        urlopen.return_value.__enter__.return_value.read.return_value=json.dumps({'candidates':[{'content':{'parts':[{'text':'{"supported":true,"correctedAnswer":"","sourceIds":[]}'}]}}]}).encode()
        generate([{'role':'system','content':'Review'},{'role':'user','content':'A draft'}],False,selected='gemini',schema=VERIFICATION_SCHEMA)
        self.assertEqual(json.loads(urlopen.call_args.args[0].data)['generationConfig']['maxOutputTokens'],512)
