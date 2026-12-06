ALTER TABLE users ADD COLUMN nickname text
  CHECK (nickname IS NULL OR char_length(nickname) BETWEEN 1 AND 32);
