import unittest
from unittest.mock import Mock
from backend.long_plan import generate_batch
import json
class LongPlanTests(unittest.TestCase):
 def test_outline_requires_exact_session_count(self):
  gen=Mock(return_value=json.dumps({'outline':[{'id':'p','title':'Networking','objective':'Study','sessions':60}]}))
  with self.assertRaises(ValueError):generate_batch({'action':'plan_outline','planSpec':{'goal':'Network Engineer','minutes':45},'slotCount':65},'gemini',gen,lambda _:None,lambda *a:True)
 def test_lesson_batch_cannot_overrun_the_time_budget(self):
  lesson={'slotId':'s','title':'DNS','objective':'Understand','exercise':'Query','completionCheck':'Explain','steps':[{'minutes':60,'instructions':'Practice','resourceId':''}]}
  gen=Mock(return_value=json.dumps({'lessons':[lesson]}))
  with self.assertRaises(ValueError):generate_batch({'action':'plan_lessons','planSpec':{'goal':'Network Engineer','minutes':45},'slots':[{'id':'s','minutes':45}]},'gemini',gen,lambda _:None,lambda *a:True)

 def test_long_request_uses_required_schema_instead_of_optional_chat_fields(self):
  from unittest.mock import patch
  from datetime import date
  from backend.coach_chat import run_coach,coach_context
  from backend.long_plan import PLAN_REQUEST
  question='Can you generate a plan to become a network engineer for 5 days a week 45 mins a day and weekends off for 3 months?'
  spec={'goal':'Network Engineer','durationUnit':'months','durationCount':3,'minutes':45,'weekdays':[1,2,3,4,5],'startDate':'','startTime':''}
  context=coach_context({'workspacePermission':2,'workspaceContext':{'plans':[],'goal':'System Engineer'}})
  with patch('backend.coach_chat.generate',return_value=json.dumps(spec)) as generate,patch('backend.coach_chat.verify_reply') as verify:
   reply=run_coach(question,[],context,'ollama',date(2026,12,5))
  self.assertEqual(reply['planRequest'],spec)
  self.assertEqual(generate.call_args.kwargs['schema'],PLAN_REQUEST)
  self.assertEqual(set(PLAN_REQUEST['required']),set(PLAN_REQUEST['properties']))
  self.assertNotIn('prepared a study plan',reply['answer'])
  verify.assert_not_called()

 def test_where_recovers_a_request_from_a_previous_unstructured_reply(self):
  from backend.long_plan import planning_input
  request='Generate a network engineer study plan for three months'
  history=[{'role':'user','content':request},{'role':'assistant','content':'I have prepared your plan.'}]
  self.assertEqual(planning_input('where?',history,{'plans':[]}),request)
  self.assertIsNone(planning_input('What is a three month study plan?',[],{'plans':[]}))
  self.assertEqual(planning_input('3pm',[],{'planningDraft':{'status':'needs-details','spec':{}}}),'3pm')
