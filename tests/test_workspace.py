import unittest
from backend import workspace
from backend.coach_chat import coach_context, validated_reply
import json
class WorkspaceTests(unittest.TestCase):
    def test_expanded_permission_required(self):
        self.assertIsNone(coach_context({'workspaceContext':{'goal':'Python'}})['workspace'])
        self.assertEqual(coach_context({'workspaceContext':{'goal':'Python'},'workspacePermission':2})['workspace']['goal'],'Python')
    def test_context_excludes_other_tools(self):
        self.assertEqual(workspace.context({'goal':'Python','resume':'private','password':'secret'}),{'goal':'Python'})
    def test_structured_actions_are_validated(self):
        r=validated_reply(json.dumps({'answer':'Review this change.','workspaceOperations':json.dumps([{'entity':'session','action':'update','id':'s','data':{'title':'Loops'}}])}),[])
        self.assertEqual(r['workspaceOperations'][0]['id'],'s')
        with self.assertRaises(ValueError):
            workspace.operations([{'entity':'code','action':'execute','data':{}}])

class ProceduralReviewTests(unittest.TestCase):
    def test_plan_edits_return_review_without_second_model_call(self):
        from unittest.mock import patch
        from datetime import date
        from backend.coach_chat import run_coach
        payload={'answer':'Unchecked claim that should not be shown.','workspaceOperations':json.dumps([{'entity':'session','action':'add','data':{'title':'Practice loops','date':'2099-01-01','time':'18:00','minutes':30,'planName':'Python'}}])}
        with patch('backend.coach_chat.generate',return_value=json.dumps(payload)) as generate, patch('backend.coach_chat.verify_reply',side_effect=TimeoutError) as verify:
            reply=run_coach('Add a three day plan',[],{'mode':'plan','unfinishedTopics':[],'goal':'Python','dailyMinutes':30,'level':'Beginner','workspace':{'plans':[],'tasks':[]}},'ollama',date(2026,12,5))
        self.assertEqual(len(reply['workspaceOperations']),1)
        self.assertIn('not been changed',reply['answer'])
        self.assertNotIn('Unchecked',reply['answer'])
        generate.assert_called_once()
        verify.assert_not_called()

    def test_learning_content_still_needs_verification(self):
        self.assertFalse(workspace.procedural_changes([{'entity':'quiz','action':'add','data':{}}],{'plans':[]}))
        self.assertFalse(workspace.procedural_changes([{'entity':'session','action':'update','id':'unknown','data':{'title':'X'}}],{'plans':[]}))

    def test_chat_cannot_claim_a_write_without_a_proposal(self):
        from unittest.mock import patch
        from datetime import date
        from backend.coach_chat import run_coach, coach_context
        context=coach_context({'career':'Python','workspacePermission':2,'workspaceContext':{'plans':[],'tasks':[]}})
        with patch('backend.coach_chat.generate',return_value=json.dumps({'answer':'I have updated your Friday schedule.'})):
            reply=run_coach('sorry it was 3pm',[],context,'ollama',date(2026,12,5))
        self.assertIn('No changes have been saved',reply['answer'])
        self.assertNotIn('I have updated',reply['answer'])
