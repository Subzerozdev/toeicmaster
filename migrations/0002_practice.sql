-- Lịch sử các bộ đề luyện (Part 5 / Part 6)
CREATE TABLE practice_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  part INTEGER NOT NULL,
  total INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  secs INTEGER
);
CREATE INDEX idx_practice_user_ts ON practice_sets(user_id, ts);
