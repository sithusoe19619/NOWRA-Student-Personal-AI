import os
import unittest
from unittest.mock import patch
from backend import certification_catalog as catalog, coach_catalog
from backend.coach_chat import ask_coach

class CertificationCatalogTests(unittest.TestCase):
    def test_catalog_entries_are_usable_by_learning_retrieval(self):
        rows=catalog.load()
        self.assertEqual(len(rows),18)
        self.assertEqual(len({r['id'] for r in rows}),18)
        self.assertTrue(all(r['fields'] and r['reviewed'] for r in rows))
        self.assertIn('cert-cissp',[r['id'] for r in coach_catalog.retrieve('CISSP certification')])

    def test_cybersecurity_list_has_relevant_sources_without_other_fields(self):
        reply=catalog.answer('What are certified exams for cybersecurity and their respective fields?',[])
        self.assertIn('Security+',reply['answer'])
        self.assertIn('CISSP',reply['answer'])
        self.assertNotIn('CCNA',reply['answer'])
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),8)

    def test_direct_exam_and_comparison(self):
        reply=catalog.answer('What field is CCNA in?',[])
        self.assertIn('Networking',reply['answer'])
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),1)
        reply=catalog.answer('Compare Security+ and CISSP',[])
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),2)

    def test_followup_changes_field_and_resolves_beginner(self):
        history=[{'role':'user','content':'Which cybersecurity certifications are there?'}]
        reply=catalog.answer('What about networking?',history)
        self.assertIn('CCNA',reply['answer'])
        self.assertNotIn('CISSP',reply['answer'])
        reply=catalog.answer('Which are for beginners?',history)
        self.assertIn('Security+',reply['answer'])
        self.assertNotIn('CISSP',reply['answer'])

    def test_unknown_does_not_invent_exam(self):
        reply=catalog.answer('What is ZZZ certification?',[])
        self.assertEqual(reply['sources'],[])
        self.assertIn('don’t have',reply['answer'])
        self.assertEqual(catalog.answer('Which exams are for nursing?',[])['sources'],[])

    def test_fee_request_stays_in_catalog_scope(self):
        reply=catalog.answer('Cybersecurity exams and fees?',[])
        self.assertIn('$749 USD',reply['answer'])
        self.assertIn('United States',reply['answer'])
        self.assertIn('checked 2026-12-05',reply['answer'])
        self.assertNotIn('Fees, current exam versions',reply['answer'])
        self.assertNotIn('usage limit',reply['answer'])

    def test_workspace_and_teaching_requests_continue_normally(self):
        for question in ['Make a study plan for CISSP for three months','Mark Security+ as passed','Quiz me on CCNA','Explain DNS','Show my current plan']:
            self.assertIsNone(catalog.answer(question,[]),question)

    @patch.dict(os.environ,{'GEMINI_API_KEY':'test'})
    @patch('backend.coach_chat.generate')
    @patch('backend.coach_research.research')
    def test_cloud_and_local_catalog_requests_use_no_provider(self, research, generate):
        for consent in (True,False):
            reply=ask_coach({'question':'List cybersecurity certifications and fields','cloudConsent':consent})
            self.assertEqual(reply['origin'],'local_catalog')
            self.assertTrue(reply['sources'])
        research.assert_not_called()
        generate.assert_not_called()

    def test_issuer_filter_and_unknown_field(self):
        reply=catalog.answer('List CompTIA certifications',[])
        self.assertTrue(reply['sources'])
        self.assertTrue(all(s['publisher']=='CompTIA' for s in reply['sources'] if not s['id'].endswith('-price')))
        self.assertEqual(catalog.answer('AI certifications?',[])['sources'],[])
        self.assertEqual(catalog.answer('Azure certifications?',[])['sources'],[])

    def test_multiple_followups_retain_field(self):
        history=[{'role':'user','content':'Which cybersecurity certifications are there?'},
                 {'role':'user','content':'What are their fields?'}]
        reply=catalog.answer('Which are for beginners?',history)
        self.assertIn('Security+',reply['answer'])
        self.assertNotIn('Cloud Practitioner',reply['answer'])

    def test_prices_followup_uses_previous_certification_topic_without_provider(self):
        history=[{'role':'user','content':'List cybersecurity certifications and their fields'},
                 {'role':'assistant','content':'Names and fields only.'}]
        for question in ['still not showing price','How much?','What are their fees?','prices please']:
            reply=catalog.answer(question,history)
            self.assertIn('$749 USD',reply['answer'],question)
            self.assertNotIn('CCNA',reply['answer'])

    def test_membership_and_reference_prices_remain_qualified(self):
        reply=catalog.answer('CISM price?',[])
        self.assertIn('$575 USD (ISACA member)',reply['answer'])
        self.assertIn('$760 USD (Non-member)',reply['answer'])
        self.assertIn('separate',reply['answer'])
        reply=catalog.answer('Security+ price?',[])
        self.assertIn('$439 USD',reply['answer'])
        self.assertIn('not verified at issuer checkout',reply['answer'])
        self.assertTrue(any(s['publisher']=='Training Camp' for s in reply['sources']))

    def test_every_catalog_entry_has_dated_fee_evidence(self):
        for row in catalog.load():
            fee=row['examFees']
            catalog.validate_fees(fee)
            self.assertEqual(fee['currency'],'USD')
            self.assertTrue(fee['source']['url'].startswith('https://'))
            self.assertIn('Exam fee:',catalog.fee_text(row))

    def test_fee_validation_rejects_invalid_or_unattributed_amounts(self):
        import copy
        fee=catalog.load()[0]['examFees']
        for amount in [True,-1,float('nan'),float('inf'),'749']:
            invalid=copy.deepcopy(fee);invalid['options'][0]['amount']=amount
            with self.assertRaises(ValueError):catalog.validate_fees(invalid)
        invalid=copy.deepcopy(fee);invalid['source']['url']='javascript:alert(1)'
        with self.assertRaises(ValueError):catalog.validate_fees(invalid)

    def test_missing_price_keeps_supported_exam_information(self):
        row=catalog.load()[0].copy();row.pop('examFees')
        with patch.object(catalog,'load',return_value=[row]):
            reply=catalog.answer('List certifications and prices',[])
        self.assertIn(row['title'],reply['answer'])
        self.assertIn('not yet verified',reply['answer'])

    def test_exact_user_top_three_request_limits_exams_and_sources(self):
        import re
        question='Helllo, I want to know top 3 certified exam for cyber security fees and their respective costs.'
        reply=catalog.answer(question,[])
        exams=[s for s in reply['sources'] if not s['id'].endswith('-price')]
        self.assertEqual(len(exams),3)
        self.assertEqual(len(re.findall(r'^\d+\. ',reply['answer'],re.M)),3)
        self.assertEqual(reply['answer'].count('Exam fee:'),3)
        self.assertIn('3 matching exams',reply['answer'])
        self.assertIn('USD',reply['answer'])
        allowed={s['id'] for s in exams}
        self.assertTrue(all(s['id'].removesuffix('-price') in allowed for s in reply['sources']))

    def test_count_wordings_and_followup_limits(self):
        for question in ['top three cybersecurity exams and prices','List 2 cybersecurity certifications',
                         'Show me only 4 cybersecurity certifications','What are 3 certified exams for cybersecurity?',
                         'top3 cybersecurity exams','Give me five cybersecurity exams']:
            reply=catalog.answer(question,[])
            self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),catalog.requested_count(question),question)
        history=[{'role':'user','content':'Which cybersecurity certifications are there?'}]
        reply=catalog.answer('only three please',history)
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),3)
        self.assertNotIn('CCNA',reply['answer'])

    def test_limit_is_applied_after_filters_and_never_pads_results(self):
        reply=catalog.answer('top 3 cybersecurity exams for beginners',[])
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),2)
        self.assertIn('you requested 3',reply['answer'])
        self.assertNotIn('CISSP',reply['answer'])
        for question in ['top 0 cybersecurity exams','top -3 cybersecurity exams']:
            reply=catalog.answer(question,[])
            self.assertEqual(reply['sources'],[])
            self.assertIn('positive number',reply['answer'])
        self.assertIsNone(catalog.requested_count('CISSP costs 749 USD, checked 2026-12-05'))

    @patch.dict(os.environ,{'GEMINI_API_KEY':'test'})
    @patch('backend.coach_chat.generate')
    @patch('backend.coach_research.research')
    def test_top_three_api_request_is_limited_without_model_or_search(self,research,generate):
        reply=ask_coach({'question':'Helllo, I want to know top 3 certified exam for cyber security fees and their respective costs.','cloudConsent':True})
        self.assertEqual(reply['origin'],'local_catalog')
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),3)
        generate.assert_not_called();research.assert_not_called()

    def test_price_followup_retains_previous_list_limit(self):
        reply=catalog.answer('What are their costs?',[
            {'role':'user','content':'top 3 cybersecurity exams'},
            {'role':'assistant','content':'Here are three matching exams.'}])
        self.assertEqual(len([s for s in reply['sources'] if not s['id'].endswith('-price')]),3)
        self.assertEqual(reply['answer'].count('Exam fee:'),3)
