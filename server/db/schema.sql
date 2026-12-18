CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  fio TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  organization TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS conferences (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conference_roles (
  id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_conference_roles_conf ON conference_roles(conference_id);

CREATE TABLE IF NOT EXISTS conference_fields (
  id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('text', 'textarea', 'select')),
  options_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_conference_fields_conf ON conference_fields(conference_id);

CREATE TABLE IF NOT EXISTS conference_field_roles (
  field_id TEXT NOT NULL REFERENCES conference_fields(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES conference_roles(id) ON DELETE CASCADE,
  required INTEGER NOT NULL CHECK (required IN (0, 1)),
  PRIMARY KEY (field_id, role_id)
);

CREATE TABLE IF NOT EXISTS conference_file_slots (
  id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL REFERENCES conferences(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_conference_file_slots_conf ON conference_file_slots(conference_id);

CREATE TABLE IF NOT EXISTS conference_file_slot_roles (
  slot_id TEXT NOT NULL REFERENCES conference_file_slots(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES conference_roles(id) ON DELETE CASCADE,
  required INTEGER NOT NULL CHECK (required IN (0, 1)),
  PRIMARY KEY (slot_id, role_id)
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO counters (name, value) VALUES ('application', 0);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conference_id TEXT NOT NULL REFERENCES conferences(id) ON DELETE RESTRICT,
  role_id TEXT NOT NULL REFERENCES conference_roles(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('new', 'revision', 'resubmitted', 'accepted')),
  received_at TEXT NOT NULL,
  status_changed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, conference_id)
);

CREATE INDEX IF NOT EXISTS idx_applications_user ON applications(user_id);
CREATE INDEX IF NOT EXISTS idx_applications_conf ON applications(conference_id);
CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);

CREATE TABLE IF NOT EXISTS application_values (
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  field_id TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (application_id, field_id)
);

CREATE TABLE IF NOT EXISTS application_files (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  slot_id TEXT NOT NULL,
  original_name TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  uploaded_at TEXT NOT NULL,
  replaced_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_application_files_app ON application_files(application_id);

CREATE TABLE IF NOT EXISTS application_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('new', 'revision', 'resubmitted', 'accepted')),
  at TEXT NOT NULL,
  by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_history_app ON application_status_history(application_id);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  admin_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('new', 'revision', 'resubmitted', 'accepted')),
  text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_comments_app ON comments(application_id);

CREATE UNIQUE INDEX IF NOT EXISTS single_admin ON users(role) WHERE role = 'admin';
CREATE TABLE IF NOT EXISTS installation (
  admin_id TEXT PRIMARY KEY REFERENCES users(id)
);
CREATE TRIGGER IF NOT EXISTS record_admin AFTER INSERT ON users WHEN NEW.role = 'admin'
BEGIN
  INSERT INTO installation(admin_id) VALUES (NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS keep_admin BEFORE UPDATE OF role ON users
WHEN OLD.role = 'admin' AND NEW.role <> 'admin'
BEGIN
  SELECT RAISE(ABORT, 'Cannot demote administrator');
END;
