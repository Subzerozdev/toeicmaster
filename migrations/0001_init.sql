CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  new_per_day INTEGER NOT NULL DEFAULT 15,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Tiến độ học từng thẻ (word_id = id thẻ trong public/vocab.json)
CREATE TABLE progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word_id INTEGER NOT NULL,
  ease REAL NOT NULL DEFAULT 2.5,
  interval REAL NOT NULL DEFAULT 0,      -- số ngày
  reps INTEGER NOT NULL DEFAULT 0,       -- số lần nhớ đúng liên tiếp
  lapses INTEGER NOT NULL DEFAULT 0,     -- số lần quên
  due INTEGER NOT NULL,                  -- epoch ms
  last_review INTEGER NOT NULL,
  correct INTEGER NOT NULL DEFAULT 0,
  wrong INTEGER NOT NULL DEFAULT 0,
  first_seen INTEGER NOT NULL,
  PRIMARY KEY (user_id, word_id)
);
CREATE INDEX idx_progress_due ON progress(user_id, due);

-- Lịch sử từng lần trả lời
CREATE TABLE review_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  grade INTEGER NOT NULL,                -- 1 quên, 2 khó, 3 tốt, 4 dễ
  correct INTEGER NOT NULL,
  mode TEXT NOT NULL,
  ms INTEGER
);
CREATE INDEX idx_log_user_ts ON review_log(user_id, ts);

-- Thống kê theo ngày (giờ Việt Nam)
CREATE TABLE daily (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,                     -- YYYY-MM-DD
  reviews INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  new_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
