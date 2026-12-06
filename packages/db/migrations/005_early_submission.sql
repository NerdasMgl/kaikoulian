ALTER TABLE practice_sessions DROP CONSTRAINT practice_sessions_check;
ALTER TABLE practice_sessions ADD CHECK (started_at<deadline_at AND upload_until>=started_at);
