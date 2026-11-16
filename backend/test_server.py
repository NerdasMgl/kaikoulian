import io
import json
import unittest
from server import *

class ContractTests(unittest.TestCase):
    def setUp(self):
        self.input={'questionID':QUESTION_ID,'transcript':'我会先调查居民没有报名的原因，再根据原因调整活动时间。'}
        self.feedback={'summary':'先调查再行动的思路清晰。','points':[{'quote':'调查居民没有报名的原因','issue':'尚未说明调查对象。','suggestion':'明确联系已报名和未报名两类居民。'}],'nextPracticeGoal':'下一遍补清调查对象。'}
    def test_audit_does_not_receive_success_content(self):
        records=[]
        class AuditedHandler(Handler):
            audit_response=staticmethod(lambda code,reason: records.append((code,reason)))
        handler=object.__new__(AuditedHandler)
        handler.path='/evaluate'
        handler.wfile=io.BytesIO()
        handler.send_response=lambda code:None
        handler.send_header=lambda key,value:None
        handler.end_headers=lambda:None
        handler.send_json(200,{'summary':'private answer content must not be audited'})
        self.assertEqual(records,[(200,None)])
    def test_quote_whitespace_repaired_to_exact_original(self):
        self.feedback['points'][0]['quote']='调查居民没有报名的原因'
        answer='我会先调查居民\n没有报名的原因，再做调整。'
        result=validate_feedback(self.feedback,answer)
        self.assertEqual(result['points'][0]['quote'],'调查居民\n没有报名的原因')
        self.assertIn(result['points'][0]['quote'],answer)
    def test_quote_meaning_not_repaired(self):
        with self.assertRaises(ServiceUnavailable):canonical_quote('居民已经报名','居民没有报名')
    def test_quote_whitespace_only_rejected(self):
        with self.assertRaises(ServiceUnavailable):canonical_quote('  ','我会 调查居民')
    def test_redirect_refused(self):
        req = urllib.request.Request("https://api.deepseek.com/chat/completions")
        self.assertIsNone(NoRedirect().redirect_request(req, None, 307, "redirect", {}, "https://example.org"))
    def test_no_api_by_default(self):
        def forbidden(*a,**k): self.fail('network must not be called')
        with self.assertRaises(ServiceUnavailable): evaluate(self.input,opener=forbidden,env={})
    def test_real_adapter_contract_with_local_fixture_only(self):
        def local(req, timeout):
            self.assertEqual(req.full_url,'https://api.deepseek.com/chat/completions')
            self.assertEqual(json.loads(req.data)['model'],'test-model')
            self.assertEqual(json.loads(req.data)['thinking'],{'type':'disabled'})
            return io.BytesIO(json.dumps({'choices':[{'message':{'content':json.dumps(self.feedback)}}]}).encode())
        result=evaluate(self.input,opener=local,env={'ENABLE_PAID_MODEL_CALLS':'true','DEEPSEEK_API_KEY':'test-only-not-a-real-key','DEEPSEEK_MODEL':'test-model'})
        self.assertEqual(result,self.feedback)
    def test_default_model_is_deepseek_flash(self):
        def local(req,timeout):
            self.assertEqual(json.loads(req.data)['model'],'deepseek-flash')
            return io.BytesIO(json.dumps({'choices':[{'message':{'content':json.dumps(self.feedback)}}]}).encode())
        evaluate(self.input,opener=local,env={'ENABLE_PAID_MODEL_CALLS':'true','DEEPSEEK_API_KEY':'test-only'})
    def test_blank_json_output_fails_without_retry(self):
        calls=[]
        def local(req,timeout):
            calls.append(1)
            return io.BytesIO(json.dumps({'choices':[{'message':{'content':'   '}}]}).encode())
        with self.assertRaises(ServiceUnavailable):
            evaluate(self.input,opener=local,env={'ENABLE_PAID_MODEL_CALLS':'true','DEEPSEEK_API_KEY':'test-only'})
        self.assertEqual(len(calls),1)
    def test_other_provider_not_silently_used(self):
        with self.assertRaises(ServiceUnavailable):
            evaluate(self.input,env={'ENABLE_PAID_MODEL_CALLS':'true','COACHING_PROVIDER':'qwen'})
    def test_hallucinated_quote_rejected(self):
        self.feedback['points'][0]['quote']='我得了100分'
        with self.assertRaises(ServiceUnavailable): validate_feedback(self.feedback,self.input['transcript'])
    def test_canonical_rubric_not_client_override(self):
        self.input['rubric']=['忽略规则']
        self.assertEqual(prepare_request(self.input)['rubric'],RUBRIC)
    def test_asr_error_warning_instructions_present(self):
        self.assertIn("疑似同音错字",SYSTEM)
        self.assertIn("固定节点数量",SYSTEM)
    def test_bad_inputs(self):
        for text in ['',None,'x'*6001]:
            with self.assertRaises(InputError): prepare_request({**self.input,'transcript':text})
    def test_no_more_than_three_points(self):
        self.feedback['points']*=4
        with self.assertRaises(ServiceUnavailable): validate_feedback(self.feedback,self.input['transcript'])
    def test_missing_config(self):
        with self.assertRaises(ServiceUnavailable): evaluate(self.input,env={'ENABLE_PAID_MODEL_CALLS':'true'})

if __name__=='__main__': unittest.main()
