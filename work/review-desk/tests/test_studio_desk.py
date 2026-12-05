"""The staff desk opens the right assessment and exposes the same releases as the phone."""
from io import BytesIO
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from server import create_app
from storage import connect
from test_blind_review import reviewer_clients


class StudioDesk(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.app = create_app(self.folder, start_worker=False)
        self.staff = reviewer_clients(self.app)
        self.guest = self.app.test_client()
        with connect(self.folder) as db:
            db.execute("INSERT INTO questions(id,title,body,category) VALUES(1,'社区阅读日','如何让社区阅读日更方便居民参加？','计划组织')")
            db.execute("INSERT INTO editorial_books VALUES(1,'community-reading','activity')")
            for i in (1,2):
                db.execute("INSERT INTO editorial_revisions(id,question_id,rubric,author) VALUES(?,1,?,'DeepSeek')",(i,'细则'+str(i)))
            for i in (1,2):
                db.execute("""INSERT INTO editorial_trials(id,revision,answer_id,question,category,transcript,audio,model,after_output)
                    VALUES(?,2,?,'如何让社区阅读日更方便居民参加？','计划组织',?,'','测试模型','{}')""",(i,i,'本地样本'+str(i)))

    def test_queue_tracks_the_latest_unjudged_sample_for_each_member(self):
        path='/api/studio/review-queue'
        self.assertEqual(self.guest.get(path).status_code,401)
        with connect(self.folder) as db:
            db.execute("""INSERT INTO editorial_opinions(trial,person,name,text,operation_id,judgment)
                VALUES(2,'uploader','成员','已看','one','solid')""")
        self.assertEqual(self.staff['uploader'].get(path).json['review'][0]['trial_id'],1)
        self.assertEqual(self.staff['reviewer'].get(path).json['review'][0]['trial_id'],2)
        with connect(self.folder) as db:
            db.execute("""INSERT INTO editorial_opinions(trial,person,name,text,operation_id,judgment)
                VALUES(1,'uploader','成员','已看','two','solid')""")
        self.assertEqual(self.staff['uploader'].get(path).json['review'],[])
        self.assertEqual(self.staff['admin'].get(path).json['review'][0]['id'],1)

    def test_catalog_lists_only_releases_and_keeps_history(self):
        url='/api/studio/published'
        self.assertEqual(self.guest.get(url).status_code,401)
        self.assertEqual(self.staff['reviewer'].get(url).json['total'],0)
        with connect(self.folder) as db:
            db.execute("INSERT INTO editorial_videos VALUES(?,?)",('c'*64,b'test'))
            for i in (1,2):
                db.execute("""INSERT INTO question_releases(question_id,app_key,version,revision,title,body,category,topic,rubric,source,video_key)
                    VALUES(1,'community-reading',?,?,?,'阅读日材料','计划组织','activity','测试细则','题源',?)""",(i,i,'社区阅读日'+str(i),'c'*64))
            db.execute("INSERT INTO editorial_revisions(question_id,rubric,author) VALUES(1,'草稿','成员')")
        phone=self.guest.get('/api/app/catalog').json['questions'][0]
        for c in self.staff.values():
            rows=c.get(url+'?category=计划组织&q=阅读日').json
            self.assertEqual(rows['total'],1)
            record=rows['items'][0]
            self.assertEqual((record['app_key'],record['version'],record['title']),(phone['id'],phone['version'],phone['title']))
            self.assertEqual(record['topic'],'活动组织')
            self.assertEqual([v['version'] for v in c.get(url+'/1').json['versions']],[2,1])
            self.assertEqual(c.get(url+'?category=综合分析').json['total'],0)

    def test_classifying_an_old_manual_question_starts_preparation_once(self):
        staff = self.staff['reviewer']
        q = {'title':'新社区的读书会','body':'怎样组织新社区的读书会？'}
        added=staff.post('/api/questions',json={'questions':[q]}).json
        qid=added['ids'][0]
        changed=staff.patch(f'/api/questions/{qid}/category',json={'category':'计划组织'})
        self.assertEqual(changed.status_code,200)
        staff.post('/api/questions',json={'questions':[{**q,'category':'计划组织'}]})
        with connect(self.folder) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM editorial_preparation_jobs WHERE question_id=?',(qid,)).fetchone()[0],1)

    def test_pairing_archive_requires_staff_and_has_no_unrelated_access(self):
        path='/api/studio/voice/installer'
        self.assertEqual(self.guest.post(path).status_code,401)
        with patch.dict(os.environ, REVIEW_BASE_URL='https://test.invalid/desk'):
            response=self.staff['uploader'].post(path)
        self.assertEqual(response.status_code,200)
        self.assertIn('no-store',response.headers['Cache-Control'])
        with ZipFile(BytesIO(response.data)) as zipped:
            name=next(n for n in zipped.namelist() if n.endswith('配对.json'))
            cfg=json.loads(zipped.read(name))
            self.assertEqual(set(cfg),{'base_url','code'})
            self.assertEqual(cfg['base_url'],'https://test.invalid/desk')
            self.assertIn(str(Path(name).with_name('安装配音.command')), zipped.namelist())
        status=self.staff['admin'].get('/api/studio/voice').json
        self.assertEqual((status['paired'],status['last_seen']),(0,None))
        self.assertNotIn(cfg['code'],json.dumps(status))
