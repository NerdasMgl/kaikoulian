import json
import sys
import tempfile
import unittest
from pathlib import Path

from flask import Flask, abort, request

DESK = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(DESK), str(DESK.parent / "review-notebook")]
from app_api import init_app_storage
from direct_review import install_direct_review
from learner_web import browser_identity, cookie_identity, install_learner_web, web_invite
from storage import initialize, connect


class LearnerComparison(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        initialize(self.folder)
        app = self.app = Flask(__name__)
        app.extensions.update(desk_secrets={"session": "fixture"}, notebook=True)
        self.words = '📚我先和馆员确定值班时间，然后通知读者。'
        with connect(self.folder) as db:
            init_app_storage(db)
            db.execute("""INSERT INTO app_attempts(device_id,attempt_id,app_key,release_version,rubric_version,
                title,question,transcript,recorded_at,duration,input,report_json,rubric_snapshot)
                VALUES('a','test-q','lib',1,'v0','图书馆','怎样延时开放？',?,1,0,'text',?,?)""",
                (self.words, json.dumps(dict(model='local',score=99,transcriptComplete=True)), 'secret-rubric'))
        install_learner_web(app,self.folder)
        install_direct_review(app,self.folder,lambda: request.headers.get('X-Test-Owner') or abort(401),start_worker=False)
        self.calls = []
        def run(purpose, payload):
            self.assertEqual(purpose,'independent')
            self.calls.append(json.loads(payload))
            return json.dumps(dict(score=75, summary='考虑到排班。', observations=[dict(text='说明了与谁确认。',refs=[1])], next='可以增加通知方式。'))
        app.config['EDITORIAL_RUNNER'] = run
        self.client = app.test_client()
        self.url = '/api/app/practices/test-q/direct-review'
        self.a = {'X-Test-Owner':'a'}

    def test_blind_inputs_priority_and_reuse(self):
        self.assertEqual(self.client.get(self.url,headers=self.a).json['state'],'new')
        for _ in range(3):
            self.assertEqual(self.client.post(self.url,headers=self.a).status_code,202)
        with self.app.app_context():
            self.app.extensions['learner_review_busy'] = lambda: True
            self.assertFalse(self.app.extensions['run_direct_review']())
            self.app.extensions['learner_review_busy'] = lambda: False
            self.assertTrue(self.app.extensions['run_direct_review']())
            self.assertFalse(self.app.extensions['run_direct_review']())
        self.assertEqual(len(self.calls),1)
        self.assertEqual(set(self.calls[0]),{'作答','题目','作答完整','原话短句'})
        self.assertNotIn('secret-rubric',str(self.calls))
        self.assertNotIn('99',str(self.calls))
        result = self.client.post(self.url,headers=self.a).json['report']
        ref = result['observations'][0]['refs'][0]
        self.assertEqual(ref['quote'],self.words[ref['left']:ref['right']])
        self.assertEqual(self.client.get(self.url,headers={'X-Test-Owner':'b'}).status_code,404)
        with connect(self.folder) as db:
            self.assertEqual(json.loads(db.execute('SELECT report_json FROM app_attempts').fetchone()[0])['score'],99)
            db.execute("UPDATE app_attempts SET transcript=transcript || '我会再核对。'")
        self.assertEqual(self.client.get(self.url,headers=self.a).json['state'],'new')

    def test_direct_request_survives_rewrite_in_progress(self):
        with connect(self.folder) as db:
            db.execute("UPDATE app_attempts SET report_json=NULL")
            db.execute("""INSERT INTO app_review_jobs(attempt,category,rubric,source_status,complete,enqueued,preview)
                VALUES(1,'题型','细则','typed',1,1,?)""", (json.dumps(dict(model='local',transcriptComplete=True)),))
        self.assertEqual(self.client.post(self.url,headers=self.a).json['state'],'queued')
        with connect(self.folder) as db:
            db.execute("UPDATE app_attempts SET report_json=?", (json.dumps(dict(score=85,model='local',transcriptComplete=True)),))
            db.execute("DELETE FROM app_review_jobs")
        self.assertTrue(self.app.extensions['run_direct_review']())
        self.assertEqual(self.client.get(self.url,headers=self.a).json['state'],'ready')

    def test_retry_after_invalid_quote(self):
        good = self.app.config['EDITORIAL_RUNNER']
        self.app.config['EDITORIAL_RUNNER'] = lambda *args: '{"score":78,"summary":"测试","observations":[{"text":"测试","refs":[198]}],"next":""}'
        self.client.post(self.url,headers=self.a)
        self.app.extensions['run_direct_review']()
        self.assertEqual(self.client.get(self.url,headers=self.a).json['state'],'failed')
        self.app.config['EDITORIAL_RUNNER'] = good
        self.client.post(self.url,headers=self.a)
        self.app.extensions['run_direct_review']()
        self.assertEqual(self.client.get(self.url,headers=self.a).json['state'],'ready')

    def test_browser_sessions(self):
        @self.app.get('/check-owner')
        def owner():
            return browser_identity(self.app) or abort(401)
        link='/learn/join/'+web_invite('fixture')
        self.assertEqual(self.client.get('/learn/').status_code,401)
        ids=[]
        for client in [self.client,self.app.test_client()]:
            response=client.get(link,base_url='https://localhost')
            self.assertIn('HttpOnly',response.headers['Set-Cookie'])
            runtime=client.get('/learn/mobile-runtime.js').get_data(as_text=True)
            scope=json.loads(runtime.rsplit(')(',1)[1][:-2])['scope']
            self.assertEqual(client.get('/check-owner').status_code,403)
            ids.append(client.get('/check-owner',headers={'X-Practice-Cloud':scope}).text)
        self.assertNotEqual(*ids)


if __name__ == '__main__':
    unittest.main()
