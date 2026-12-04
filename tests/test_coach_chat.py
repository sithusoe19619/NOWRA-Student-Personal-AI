import json
import os
import unittest
from datetime import date
from unittest.mock import patch
from urllib.error import HTTPError

from backend import coach_catalog
from backend.coach_chat import ask_coach
from backend.providers import LocalModelRequired, ProviderBlocked, generate_local_coach


class CoachChatTests(unittest.TestCase):
    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate')
    def test_harmless_identity_and_record_guidance_are_not_private_output(self, generate):
        for question, answer in (
            ('What is your name?', 'My name is NOWRA, your AI career and learning coach.'),
            ('Who are you?', 'I’m NOWRA, your AI coach.'),
            ('Introduce yourself', 'My full name is NOWRA. I help with learning and career planning.'),
            ('What documents do colleges issue?', 'An official transcript is a record issued by an institution.'),
            ('What is DegreeWorks?', 'A DegreeWorks audit helps students review academic progress.'),
        ):
            with self.subTest(question=question):
                generate.reset_mock()
                generate.return_value = json.dumps({'kind': 'answer', 'answer': answer, 'sourceIds': []})
                reply = ask_coach({'question': question, 'cloudConsent': True})
                self.assertEqual(reply['answer'], answer)
                self.assertEqual(reply['origin'], 'gemini')
                generate.assert_called_once()

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"How can I help?"}')
    def test_user_disclosures_follow_chat_permission_without_content_filtering(self, generate):
        for question in (
            'My name is Alex', 'My address is 42 Example Street',
            'Here is an official transcript', 'Read this DegreeWorks audit',
            'My email is learner@example.org', 'My phone is 212-555-0100',
            'student ID: 12345678', 'password: secret123',
        ):
            for consent, selected in ((True, 'gemini'), (False, 'ollama')):
                with self.subTest(question=question, consent=consent):
                    generate.reset_mock()
                    reply = ask_coach({'question': question, 'cloudConsent': consent})
                    self.assertEqual(reply['origin'], selected)
                    generate.assert_called_once()
                    self.assertEqual(generate.call_args.kwargs['selected'], selected)
                    self.assertEqual(generate.call_args.args[0][-1]['content'], question)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate')
    def test_personal_questions_and_all_modes_require_cloud_permission_before_transport(self, generate):
        for mode in ('concept', 'plan', 'review', 'career'):
            for question in ('My name is Alex', 'Plan my study', 'gf', 'What is the latest Python version?', 'Will these courses count toward my degree?'):
                response = ask_coach({'question': question, 'mode': mode})
                self.assertEqual(response.status_code, 428)
                self.assertEqual(json.loads(response.body)['code'], 'cloud_consent')
        generate.assert_not_called()

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"Let’s continue your learning plan."}')
    def test_whole_chat_permission_includes_personal_and_backup_history(self, generate):
        history = [
            {'r': 'u', 'm': 'My name is Alex and my email is learner@example.org', 'origin': 'gemini', 'sharedLearningContext': True},
            {'r': 'c', 'm': 'Which topic would you like to study?', 'origin': 'gemini', 'sharedLearningContext': True},
            {'r': 'u', 'm': 'Plan my Python study', 'origin': 'ollama'},
            {'r': 'c', 'm': 'Start with a loops exercise.', 'origin': 'ollama'},
        ]
        reply = ask_coach({
            'question': 'Continue that plan', 'cloudConsent': True, 'shareChatHistory': True,
            'history': history,
        })
        self.assertEqual(reply['origin'], 'gemini')
        self.assertEqual([turn['content'] for turn in generate.call_args.args[0][1:-1]], [turn['m'] for turn in history])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"You can practice loops next."}')
    def test_whole_chat_history_flag_never_overrides_an_on_device_choice(self, generate):
        result = ask_coach({
            'question': 'Plan my Python study', 'cloudConsent': False, 'shareChatHistory': True,
            'mode': 'plan',
        })
        self.assertEqual(result['origin'], 'ollama')
        generate.assert_called_once()
        self.assertEqual(generate.call_args.kwargs['selected'], 'ollama')

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"Email learner@example.org"}')
    def test_on_device_replies_receive_the_same_output_privacy_check(self, generate):
        response = ask_coach({'question': 'What should I study?', 'cloudConsent': False})
        self.assertEqual(json.loads(response.body)['code'], 'reply_privacy')
        self.assertNotIn(b'learner@example.org', response.body)
        generate.assert_called_once()
        self.assertEqual(generate.call_args.kwargs['selected'], 'ollama')

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate')
    def test_sensitive_cloud_reply_is_withheld_without_misreporting_a_provider_block(self, generate):
        for sensitive in ('learner@example.org', '123-45-6789', 'password: secret123'):
            with self.subTest(sensitive=sensitive):
                generate.reset_mock()
                generate.return_value = json.dumps({'answer': sensitive})
                response = ask_coach({'question': 'Who are you?', 'cloudConsent': True})
                self.assertEqual(response.status_code, 422)
                self.assertEqual(json.loads(response.body)['code'], 'reply_privacy')
                self.assertNotIn(sensitive.encode(), response.body)
                generate.assert_called_once()
        generate.return_value = '{"answer":"learner\\u0040example.org"}'
        response = ask_coach({'question': 'Who are you?', 'cloudConsent': True})
        self.assertEqual(json.loads(response.body)['code'], 'reply_privacy')

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"DNS resolves names.","sourceIds":["network-dns"]}',
        '{"supported":false,"correctedAnswer":"My name is NOWRA. DNS resolves domain names to IP addresses.","sourceIds":["network-dns"]}',
    ])
    def test_reviewed_correction_can_include_assistant_identity(self, generate):
        reply = ask_coach({'question': 'What is your name? Explain DNS.', 'cloudConsent': True})
        self.assertIn('My name is NOWRA', reply['answer'])
        self.assertEqual(reply['origin'], 'gemini')
        self.assertEqual(generate.call_count, 2)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"DNS resolves names.","sourceIds":["network-dns"]}',
        '{"supported":false,"correctedAnswer":"Email learner@example.org","sourceIds":[]}',
    ])
    def test_reviewed_correction_cannot_reintroduce_sensitive_identifiers(self, generate):
        response = ask_coach({'question': 'Explain DNS', 'cloudConsent': True})
        self.assertEqual(json.loads(response.body)['code'], 'reply_privacy')
        self.assertNotIn(b'learner@example.org', response.body)
        self.assertEqual(generate.call_count, 2)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"DNS resolves names.","sourceIds":["network-dns"]}', ProviderBlocked(),
    ])
    def test_provider_block_during_review_is_preserved_without_fallback(self, generate):
        response = ask_coach({'question': 'Explain DNS', 'cloudConsent': True})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(json.loads(response.body)['code'], 'blocked')
        self.assertEqual(generate.call_count, 2)
        self.assertTrue(all(call.kwargs['selected'] == 'gemini' for call in generate.call_args_list))

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"I can explain networking."}')
    def test_assistant_identity_does_not_force_public_followups_to_the_local_model(self, generate):
        reply = ask_coach({
            'question': 'Tell me more about that', 'cloudConsent': True,
            'history': [
                {'r': 'u', 'm': 'What is your name?', 'origin': 'gemini'},
                {'r': 'c', 'm': 'My name is NOWRA, your AI learning coach.', 'origin': 'gemini'},
            ],
        })
        self.assertEqual(reply['origin'], 'gemini')
        self.assertIn('My name is NOWRA', generate.call_args.args[0][2]['content'])

    @patch('backend.coach_chat.generate', side_effect=[
        '{"kind":"study","answer":"Practice Python.","sourceIds":[],"activities":[{"title":"Write a loop","minutes":15,"sourceIds":[]}]}',
        '{"supported":true,"correctedAnswer":"","sourceIds":[]}',
    ])
    def test_compact_schema_still_supports_reviewed_study_plans(self, generate):
        reply = ask_coach({'question': 'Plan my Python study', 'cloudConsent': False})
        schema = generate.call_args_list[0].kwargs['schema']
        self.assertEqual(schema['required'], ['kind', 'answer', 'sourceIds'])
        self.assertEqual(reply['studyActivities'][0]['title'], 'Write a loop')
        self.assertEqual(generate.call_count, 2)
        evidence = json.loads(generate.call_args_list[1].args[0][-1]['content'])
        self.assertEqual(evidence['citedExcerpts'], [])

    @patch('backend.coach_chat.generate', side_effect=[
        '{"kind":"answer","answer":"DNS resolves domain names to IP addresses.","sourceIds":["network-dns"]}',
        '{"supported":true,"correctedAnswer":"","sourceIds":[]}',
    ])
    def test_review_receives_the_cited_passages_without_unrelated_retrieval(self, generate):
        reply = ask_coach({'question': 'Explain DNS and Python', 'cloudConsent': False})
        self.assertEqual(reply['sources'][0]['id'], 'network-dns')
        evidence = json.loads(generate.call_args_list[1].args[0][-1]['content'])
        self.assertEqual([entry['id'] for entry in evidence['citedExcerpts']], ['network-dns'])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.verify_reply', side_effect=AssertionError('A conversational reply must not need a second model request'))
    @patch('backend.coach_chat.generate', return_value='{"answer":"What would you like help with?"}')
    def test_acknowledgements_use_one_model_request_with_no_retrieval_or_verification(self, generate, verify):
        for question in ('ok', 'Okay!', 'got it', 'thanks', 'Sounds good', 'yep', 'nope'):
            generate.reset_mock()
            reply = ask_coach({'question': question, 'cloudConsent': True})
            self.assertEqual(reply['origin'], 'gemini')
            self.assertEqual(reply['answer'], 'What would you like help with?')
            self.assertEqual(reply['sources'], [])
            generate.assert_called_once()
            self.assertEqual(list(generate.call_args.kwargs['schema']['properties']), ['answer'])
        verify.assert_not_called()

    @patch.dict(os.environ, {'GEMINI_API_KEY': ''})
    @patch('backend.coach_chat.verify_reply', side_effect=AssertionError('No second request for acknowledgements'))
    @patch('backend.coach_chat.generate', return_value='{"answer":"You’re welcome. What would you like to work on?"}')
    def test_on_device_acknowledgement_uses_the_model_and_keeps_context(self, generate, verify):
        reply = ask_coach({
            'question': 'thank you', 'cloudConsent': False,
            'history': [
                {'r': 'u', 'm': 'Can you help with my plan?', 'origin': 'ollama'},
                {'r': 'c', 'm': 'Which topic do you want to study?', 'origin': 'ollama'},
            ],
        })
        self.assertEqual(reply['origin'], 'ollama')
        generate.assert_called_once()
        self.assertEqual(generate.call_args.args[0][2]['content'], 'Which topic do you want to study?')

    @patch('backend.coach_chat.generate', return_value='{"answer":"What do you mean by gf?"}')
    def test_unknown_fragment_reaches_the_model_without_unrelated_profile_retrieval(self, generate):
        reply = ask_coach({'question': 'gf', 'cloudConsent': False, 'career': 'Linux Administrator', 'unfinishedTopics': ['shell navigation']})
        self.assertIn('What do you mean by gf', reply['answer'])
        self.assertEqual(reply['sources'], [])
        generate.assert_called_once()
        self.assertEqual(generate.call_args.args[0][-1]['content'], 'gf')
        prompt = generate.call_args.args[0][0]['content']
        self.assertIn('"excerpts": []', prompt)
        self.assertIn('If its meaning is unclear', prompt)

    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"A model answer.","sourceIds":["linux-shell"]}',
        '{"supported":false,"correctedAnswer":"Badminton is a racket sport.","sourceIds":[]}',
    ])
    def test_unrelated_question_does_not_get_linux_sources_from_history(self, generate):
        reply = ask_coach({
            'question': 'What is badminton?', 'career': 'Linux Administrator',
            'unfinishedTopics': ['shell navigation'], 'cloudConsent': False,
            'history': [{'r': 'u', 'm': 'Explain the Linux shell', 'origin': 'ollama'}],
        })
        self.assertEqual(reply['sources'], [])
        self.assertNotIn('linux-shell', generate.call_args_list[0].args[0][0]['content'])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.current_date', return_value=date(2026, 12, 4))
    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"Today is December 4, 2026."}',
        '{"answer":"Today is December 4, 2026."}',
    ])
    def test_both_providers_receive_the_current_date_for_relative_questions(self, generate, current_date):
        for index, (approved, provider) in enumerate(((True, 'gemini'), (False, 'ollama'))):
            reply = ask_coach({'question': 'What date is it today?', 'today': '2026-12-04', 'cloudConsent': approved})
            prompt = generate.call_args_list[index].args[0][0]['content']
            self.assertIn('"currentDate": "2026-12-04"', prompt)
            self.assertIn('Use the supplied current date', prompt)
            self.assertEqual(reply['origin'], provider)
        current_date.assert_called_with('2026-12-04')

    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"DNS assigns MAC addresses.","sourceIds":["network-dns"]}', '{"supported":false}',
    ])
    def test_a_real_source_cannot_pass_an_unsupported_claim(self, generate):
        result = ask_coach({'question': 'Explain DNS', 'cloudConsent': False})
        self.assertIn('couldn’t verify', result['answer'])
        self.assertEqual(result['sources'], [])
        check = json.loads(generate.call_args.args[0][-1]['content'])
        self.assertIn('network-dns', [excerpt['id'] for excerpt in check['citedExcerpts']])

    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"DNS assigns MAC addresses.","sourceIds":["network-dns"]}', 'invalid JSON',
    ])
    def test_verifier_failure_withholds_the_unchecked_claim(self, generate):
        result = ask_coach({'question': 'Explain DNS', 'cloudConsent': False})
        self.assertEqual(result.status_code, 503)
        self.assertEqual(json.loads(result.body)['code'], 'verification')
        self.assertNotIn(b'MAC addresses', result.body)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"Python lists cannot change. Your name is Alex.","sourceIds":["python-basics"]}',
        '{"supported":false,"correctedAnswer":"Python lists are mutable. I don’t know your name from this chat.","sourceIds":[]}',
    ])
    def test_mixed_question_keeps_supported_parts_and_acknowledges_unknown_details(self, generate):
        reply = ask_coach({
            'question': 'Are Python lists mutable? What is my name?', 'cloudConsent': True,
        })
        self.assertEqual(reply['answer'], 'Python lists are mutable. I don’t know your name from this chat.')
        self.assertEqual(reply['origin'], 'gemini')
        self.assertEqual(reply['sources'], [])
        self.assertEqual(generate.call_count, 2)
        self.assertTrue(all(call.kwargs['selected'] == 'gemini' for call in generate.call_args_list))

    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"A triangle has three sides."}',
        '{"supported":true,"correctedAnswer":"","sourceIds":[]}',
    ])
    def test_general_knowledge_can_pass_without_a_catalog_source(self, generate):
        reply = ask_coach({'question': 'How many sides does a triangle have?', 'cloudConsent': False})
        self.assertEqual(reply['answer'], 'A triangle has three sides.')
        self.assertEqual(reply['sources'], [])
        self.assertEqual(reply['origin'], 'ollama')

    @patch('backend.coach_chat.generate', side_effect=[
        '{"kind":"study","answer":"Become an expert immediately.","activities":[{"title":"Guaranteed expertise","minutes":15}]}',
        '{"supported":false,"correctedAnswer":"Start with a short practice exercise. Expertise takes sustained practice.","sourceIds":[]}',
    ])
    def test_correcting_a_rejected_draft_removes_unchecked_calendar_activities(self, generate):
        reply = ask_coach({'question': 'Plan my study', 'cloudConsent': False})
        self.assertIn('sustained practice', reply['answer'])
        self.assertNotIn('studyActivities', reply)

    @patch('backend.coach_chat.generate', side_effect=[
        '{"answer":"DNS resolves names.","sourceIds":["invented-source"]}',
        '{"supported":false,"correctedAnswer":"DNS resolves domain names to IP addresses.","sourceIds":["network-dns"]}',
    ])
    def test_a_corrected_citation_must_resolve_to_a_retrieved_resource(self, generate):
        reply = ask_coach({'question': 'Explain DNS', 'cloudConsent': False})
        self.assertEqual([source['id'] for source in reply['sources']], ['network-dns'])
        self.assertNotIn('invalidSourceIds', reply)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.verify_reply', side_effect=AssertionError('Ordinary replies should finish in one request'))
    @patch('backend.coach_chat.generate', return_value='{"answer":"A general explanation.","sourceIds":[]}')
    def test_general_questions_do_not_fail_because_a_second_request_is_unavailable(self, generate, verify):
        for question in (
            'What can you help me with?',
            'How does recursion work?',
            'What is the difference between a list and a tuple?',
            'How can someone choose a career?',
        ):
            for consent, provider in ((True, 'gemini'), (False, 'ollama')):
                generate.reset_mock()
                reply = ask_coach({'question': question, 'cloudConsent': consent})
                self.assertEqual(reply['origin'], provider)
                self.assertEqual(reply['answer'], 'A general explanation.')
                generate.assert_called_once()
        verify.assert_not_called()

    @patch('backend.coach_chat.generate', return_value='{"answer":"Check a current source; I cannot verify the latest version here."}')
    def test_live_fact_queries_reach_the_model_with_uncertainty_instructions(self, generate):
        question = 'What is the latest Python version?'
        result = ask_coach({'question': question, 'cloudConsent': False})
        self.assertIn('current source', result['answer'])
        self.assertEqual(result['origin'], 'ollama')
        generate.assert_called_once()
        self.assertEqual(generate.call_args.args[0][-1]['content'], question)
        self.assertIn('Never invent live facts', generate.call_args.args[0][0]['content'])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"A model answer."}')
    @patch('backend.coach_chat.verify_reply', return_value=True)
    def test_new_chat_options_and_approved_snapshot(self, verify_reply, generate):
        options = ask_coach({
            'action': 'consent_options', 'career': 'Network Engineer', 'experience': 'Beginner', 'dailyMinutes': 30,
        })
        generate.assert_not_called()
        self.assertEqual(options['learningContext']['goal'], 'Network Engineer')
        ask_coach({
            'question': 'Explain DNS', 'cloudConsent': True, 'shareLearningContext': True,
            'career': 'Linux Administrator', 'experience': 'Advanced', 'dailyMinutes': 90,
            'approvedLearningContext': options['learningContext'],
        })
        system = generate.call_args.args[0][0]['content']
        self.assertIn('"goal": "Network Engineer"', system)
        self.assertIn('"dailyMinutes": 30', system)
        self.assertNotIn('"goal": "Linux Administrator"', system)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"A greeting from the model."}')
    def test_informal_greeting_uses_gemini_after_consent_with_a_small_request(self, generate):
        body = {'question': 'sup', 'career': 'Network Engineer', 'dailyMinutes': 30}
        consent = ask_coach(body)
        self.assertEqual(consent.status_code, 428)
        self.assertEqual(json.loads(consent.body)['learningContext'], {})
        generate.assert_not_called()
        reply = ask_coach({**body, 'cloudConsent': True})
        self.assertEqual(reply, {'answer': 'A greeting from the model.', 'sources': [], 'origin': 'gemini'})
        generate.assert_called_once()
        self.assertEqual(generate.call_args.kwargs['selected'], 'gemini')
        self.assertEqual(list(generate.call_args.kwargs['schema']['properties']), ['answer'])
        self.assertEqual(generate.call_args.args[0][-1]['content'], 'sup')
        self.assertNotIn('Network Engineer', generate.call_args.args[0][0]['content'])

    @patch.dict(os.environ, {'GEMINI_API_KEY': ''})
    @patch('backend.coach_chat.generate', return_value='{"answer":"A local greeting from the model."}')
    def test_hello_uses_ollama_when_gemini_is_unavailable(self, generate):
        reply = ask_coach({'question': 'Hello'})
        self.assertEqual(reply['answer'], 'A local greeting from the model.')
        self.assertEqual(reply['origin'], 'ollama')
        self.assertEqual(reply['fallback'], 'gemini_unconfigured')
        self.assertEqual(generate.call_args.kwargs['selected'], 'ollama')

    def test_catalog_retrieves_current_topic_and_resolves_followups(self):
        fresh = coach_catalog.retrieve('Python loops', previous='I was studying DNS')
        followup = coach_catalog.retrieve('What about the second option?', previous='I was studying DNS')
        self.assertEqual(fresh[0]['id'], 'python-control-flow')
        self.assertEqual(followup[0]['id'], 'network-dns')
        self.assertEqual(coach_catalog.retrieve('xyzzy'), [])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate')
    def test_general_question_requires_consent_and_previews_only_allowed_fields(self, generate):
        result = ask_coach({
            'question': 'Explain DNS', 'career': 'Network Engineer', 'experience': 'Beginner', 'dailyMinutes': 30,
            'unfinishedTopics': ['Private Topic'], 'schedule': [{'title': 'Private Calendar Entry'}],
        })
        self.assertEqual(result.status_code, 428)
        self.assertIn(b'cloud AI service', result.body)
        self.assertNotIn(b'Gemini', result.body)
        self.assertEqual(json.loads(result.body)['learningContext'], {
            'goal': 'Network Engineer', 'level': 'Beginner', 'dailyMinutes': 30,
        })
        generate.assert_not_called()

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test', 'NOWRA_PROVIDER': 'gemini'})
    @patch('backend.coach_chat.generate')
    def test_gemini_keeps_profile_and_private_history_local_and_validates_sources(self, generate):
        draft = json.dumps({
            'kind': 'career', 'answer': 'Practice drawing a network.', 'targetRole': 'Network Engineer',
            'assumptions': ['Beginner'], 'sourceIds': ['network-basics'],
            'milestones': [{
                'title': 'Network map', 'project': 'Draw a home network', 'sourceIds': ['network-basics'],
            }],
        })
        generate.side_effect = [draft, '{"supported":true}']
        result = ask_coach({
            'cloudConsent': True, 'question': 'Make a networking career plan',
            'career': 'Network Engineer', 'experience': 'Beginner', 'dailyMinutes': 67,
            'unfinishedTopics': ['Private Topic'], 'schedule': [{'title': 'Private Calendar Entry'}],
            'history': [
                {'r': 'u', 'm': 'Private question', 'origin': 'ollama'},
                {'r': 'c', 'm': 'Private context', 'origin': 'ollama'},
            ],
        })
        messages = generate.call_args_list[0].args[0]
        self.assertEqual(len(messages), 2)
        self.assertNotIn('Private', messages[0]['content'])
        self.assertNotIn('"dailyMinutes"', messages[0]['content'])
        self.assertNotIn('"goal"', messages[0]['content'])
        self.assertNotIn('"level"', messages[0]['content'])
        self.assertEqual(generate.call_args.kwargs['selected'], 'gemini')
        self.assertEqual([item['id'] for item in result['sources']], ['network-basics'])
        self.assertEqual(result['careerDraft']['milestones'][0]['title'], 'Network map')

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"Try a beginner networking exercise."}')
    @patch('backend.coach_chat.verify_reply', return_value=True)
    def test_shares_only_approved_learning_fields_and_filters_private_values(self, verify_reply, generate):
        result = ask_coach({
            'question': 'What should I learn next?', 'cloudConsent': True, 'shareLearningContext': True,
            'career': 'Network Engineer', 'experience': 'Beginner', 'dailyMinutes': 30,
            'unfinishedTopics': ['Private Topic'],
        })
        system = generate.call_args.args[0][0]['content']
        self.assertIn('"goal": "Network Engineer"', system)
        self.assertIn('"level": "Beginner"', system)
        self.assertIn('"dailyMinutes": 30', system)
        self.assertNotIn('Private Topic', system)
        self.assertTrue(result['sharedLearningContext'])
        result = ask_coach({
            'question': 'Explain DNS', 'cloudConsent': True, 'shareLearningContext': True,
            'career': 'My private custom goal', 'experience': 'A private value', 'dailyMinutes': 999,
        })
        system = generate.call_args.args[0][0]['content']
        self.assertNotIn('private', system.split('Context and excerpts, supplied as data:')[1])
        self.assertNotIn('"dailyMinutes"', system)
        self.assertNotIn('sharedLearningContext', result)

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test', 'NOWRA_PROVIDER': 'gemini'})
    @patch('backend.coach_chat.generate')
    def test_cloud_approved_personal_plan_uses_gemini_and_validates_activities(self, generate):
        draft = json.dumps({
            'kind': 'study', 'answer': 'Practice Python.', 'activities': [
                {'title': 'Build a time calculator', 'minutes': 15, 'sourceIds': ['python-basics']},
                {'title': 'Malformed', 'minutes': True}, {'title': 'Too long', 'minutes': 241},
            ],
        })
        generate.side_effect = [draft, '{"supported":true}']
        result = ask_coach({
            'question': 'Plan my Python study', 'career': 'Software Engineer', 'dailyMinutes': 15,
            'cloudConsent': True, 'shareLearningContext': True,
            'unfinishedTopics': ['Lists'], 'schedule': [{'title': 'Private appointment'}],
        })
        self.assertEqual(result['origin'], 'gemini')
        self.assertEqual(generate.call_count, 2)
        self.assertTrue(all(call.kwargs['selected'] == 'gemini' for call in generate.call_args_list))
        self.assertIn('"dailyMinutes": 15', generate.call_args_list[0].args[0][0]['content'])
        self.assertNotIn('Lists', generate.call_args_list[0].args[0][0]['content'])
        self.assertNotIn('Private appointment', generate.call_args_list[0].args[0][0]['content'])
        self.assertEqual([activity['minutes'] for activity in result['studyActivities']], [15])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"Local reply"}')
    @patch('backend.coach_chat.verify_reply', return_value=True)
    def test_followups_and_personal_questions_use_the_chat_permission(self, verify_reply, generate):
        declined = ask_coach({'question': 'Explain DNS', 'cloudConsent': False})
        self.assertEqual(declined['origin'], 'ollama')
        followup = ask_coach({
            'question': 'How do I do that?', 'cloudConsent': True,
            'history': [{'r': 'c', 'm': 'Private result', 'origin': 'gemini', 'sharedLearningContext': True}],
        })
        self.assertEqual(followup['origin'], 'gemini')
        private = ask_coach({'question': 'Send the plan to learner@example.org', 'cloudConsent': True})
        self.assertEqual(private['origin'], 'gemini')
        self.assertEqual([call.kwargs['selected'] for call in generate.call_args_list], ['ollama', 'gemini', 'gemini'])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', return_value='{"answer":"The resolver looks up the name."}')
    @patch('backend.coach_chat.verify_reply', return_value=True)
    def test_public_followup_sends_only_public_turns_after_private_context(self, verify_reply, generate):
        result = ask_coach({
            'question': 'How does that work?', 'cloudConsent': True,
            'history': [
                {'r': 'u', 'm': 'Review my calendar', 'origin': 'ollama'},
                {'r': 'c', 'm': 'Private calendar result', 'origin': 'ollama'},
                {'r': 'u', 'm': 'What is DNS?', 'origin': 'gemini'},
                {'r': 'c', 'm': 'DNS resolves hostnames.', 'origin': 'gemini'},
            ],
        })
        self.assertEqual(result['origin'], 'gemini')
        messages = generate.call_args.args[0]
        self.assertEqual([item['content'] for item in messages[1:]], [
            'What is DNS?', 'DNS resolves hostnames.', 'How does that work?',
        ])

    @patch.dict(os.environ, {'GEMINI_API_KEY': ''})
    @patch('backend.coach_chat.generate', return_value='{"answer":"Local reply"}')
    @patch('backend.coach_chat.verify_reply', return_value=True)
    def test_missing_gemini_key_selects_local_backup_without_consent_round_trip(self, verify_reply, generate):
        result = ask_coach({'question': 'Explain DNS'})
        self.assertEqual(result['fallback'], 'gemini_unconfigured')
        self.assertEqual(generate.call_args.kwargs['selected'], 'ollama')

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate')
    @patch('backend.coach_chat.verify_reply', return_value=True)
    def test_quota_falls_back_to_ollama_without_provider_details(self, verify_reply, generate):
        generate.side_effect = [
            HTTPError('https://provider.example', 429, 'Private details', {}, None),
            '{"answer":"Local backup"}',
        ]
        result = ask_coach({'question': 'Explain DNS', 'cloudConsent': True})
        self.assertEqual(result['fallback'], 'gemini_unavailable')
        self.assertEqual(result['origin'], 'ollama')
        self.assertEqual([call.kwargs['selected'] for call in generate.call_args_list], ['gemini', 'ollama'])

    @patch.dict(os.environ, {'GEMINI_API_KEY': 'test'})
    @patch('backend.coach_chat.generate', side_effect=ProviderBlocked)
    def test_blocked_cloud_content_keeps_the_provider_block(self, generate):
        result = ask_coach({'question': 'Explain DNS', 'cloudConsent': True})
        self.assertEqual(result.status_code, 422)
        self.assertNotIn(b'Gemini', result.body)
        generate.assert_called_once()

    @patch('backend.coach_chat.generate')
    def test_pilot_withholds_unsupported_exact_price(self, generate):
        generate.return_value = '{"kind":"answer","answer":"The exam fee is $300."}'
        result = ask_coach({'question': 'Tell me about the certification exam.', 'cloudConsent': False})
        self.assertIn('official issuer', result['answer'])
        self.assertNotIn('$300', result['answer'])

    @patch('backend.coach_chat.generate', return_value='{"answer":"Confirm this with the official institution; I cannot verify degree requirements here."}')
    def test_official_requirement_question_reaches_the_model_with_grounding_instructions(self, generate):
        question = 'Will these courses count toward my degree?'
        result = ask_coach({'question': question, 'cloudConsent': False})
        self.assertEqual(result['origin'], 'ollama')
        generate.assert_called_once()
        self.assertEqual(generate.call_args.args[0][-1]['content'], question)
        self.assertIn('check it with the official issuer or institution', generate.call_args.args[0][0]['content'])

    @patch.dict(os.environ, {'NOWRA_MODEL': 'qwen:cloud'})
    @patch('backend.providers.urllib.request.build_opener')
    def test_ollama_cloud_model_is_rejected_before_transport(self, opener):
        with self.assertRaises(LocalModelRequired):
            generate_local_coach([], {})
        opener.assert_not_called()

    @patch.dict(os.environ, {'NOWRA_MODEL': 'qwen2.5:3b'})
    @patch('backend.providers.urllib.request.build_opener')
    def test_downloaded_ollama_model_uses_loopback_and_response_schema(self, build_opener):
        opener = build_opener.return_value
        opener.open.return_value.__enter__.return_value.read.side_effect = [
            b'{"models":[{"name":"qwen2.5:3b","size":100,"details":{"format":"gguf"}}]}',
            json.dumps({'message': {'content': '{"answer":"reply"}'}}).encode(),
        ]
        schema = {'type': 'object'}
        self.assertEqual(generate_local_coach([], schema), '{"answer":"reply"}')
        request = opener.open.call_args.args[0]
        self.assertEqual(request.full_url, 'http://127.0.0.1:11434/api/chat')
        self.assertEqual(json.loads(request.data)['format'], schema)
