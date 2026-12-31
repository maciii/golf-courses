-- Uživatelská data webu. Běžné SQL, které přijme SQLite, D1 i Postgres
-- (tam jen BLOB vyměnit za BYTEA). Katalog hřišť sem nepatří, ten je v gitu.
-- E-mail se neukládá: správce se pozná z přihlášení, nikdo jiný ho nepotřebuje.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  blocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- `stars` je zveřejněná známka, `waiting` nová známka před schválením.
CREATE TABLE IF NOT EXISTS ratings (
  user_id TEXT NOT NULL REFERENCES users (id),
  course_id TEXT NOT NULL,
  stars INTEGER,
  waiting INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, course_id)
);

CREATE TABLE IF NOT EXISTS played (
  user_id TEXT NOT NULL REFERENCES users (id),
  course_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, course_id)
);

-- state: pending, question, approving, approved, rejected
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users (id),
  kind TEXT NOT NULL,
  course_id TEXT,
  title TEXT NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL,
  answer TEXT,
  state TEXT NOT NULL,
  note TEXT,
  result_url TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS proposals_state ON proposals (state, created_at);
CREATE INDEX IF NOT EXISTS proposals_user ON proposals (user_id, created_at);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposals (id),
  type TEXT NOT NULL,
  body BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS files_proposal ON files (proposal_id);
