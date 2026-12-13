CREATE TABLE users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email             TEXT UNIQUE,
  password_hash     TEXT,
  display_name      VARCHAR(80) NOT NULL,
  timezone          TEXT NOT NULL DEFAULT 'UTC',
  theme_preference  VARCHAR(16) NOT NULL DEFAULT 'system'
                      CHECK (theme_preference IN ('light', 'dark', 'system')),
  is_demo           BOOLEAN NOT NULL DEFAULT false,
  demo_expires_at   TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (is_demo = true OR (email IS NOT NULL AND password_hash IS NOT NULL)),
  CHECK (is_demo = false OR demo_expires_at IS NOT NULL)
);

CREATE INDEX idx_users_expired_demos
  ON users (demo_expires_at)
  WHERE is_demo = true;

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

CREATE TABLE habits (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          VARCHAR(80) NOT NULL,
  description   VARCHAR(280),
  color_key     VARCHAR(32) NOT NULL,
  icon_key      VARCHAR(32),
  goal_type     TEXT NOT NULL CHECK (goal_type IN ('binary', 'numeric')),
  target_value  INTEGER NOT NULL CHECK (target_value >= 1),
  goal_unit     VARCHAR(24),
  created_date  DATE NOT NULL,
  archived_at   DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_habits_user_id ON habits (user_id);

CREATE TABLE habit_schedules (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habit_id              UUID NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  effective_from        DATE NOT NULL,
  schedule_type         TEXT NOT NULL CHECK (schedule_type IN ('daily', 'weekdays', 'weekly_quota')),
  weekdays_mask         SMALLINT NOT NULL DEFAULT 127 CHECK (weekdays_mask BETWEEN 0 AND 127),
  weekly_target         SMALLINT CHECK (weekly_target IS NULL OR weekly_target BETWEEN 1 AND 7),
  is_paused             BOOLEAN NOT NULL DEFAULT false,
  allow_partial_credit  BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (habit_id, effective_from)
);

CREATE INDEX idx_habit_schedules_lookup
  ON habit_schedules (habit_id, effective_from DESC);

CREATE TABLE habit_logs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habit_id       UUID NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  log_date       DATE NOT NULL,
  value          INTEGER NOT NULL CHECK (value >= 1),
  target_at_log  INTEGER NOT NULL CHECK (target_at_log >= 1),
  status         TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'frozen', 'skipped')),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (habit_id, log_date)
);

CREATE INDEX idx_habit_logs_habit_date ON habit_logs (habit_id, log_date);

CREATE TABLE routines (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         VARCHAR(80) NOT NULL,
  description  VARCHAR(280),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_routines_user_id ON routines (user_id);

CREATE TABLE routine_steps (
  routine_id  UUID NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  habit_id    UUID NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (routine_id, habit_id),
  CONSTRAINT uq_routine_step_position UNIQUE (routine_id, position) DEFERRABLE INITIALLY DEFERRED
);
