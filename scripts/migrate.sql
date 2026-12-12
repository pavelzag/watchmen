-- One-time migration: create tables in Vercel Postgres.
-- Run via Vercel Postgres dashboard query editor or psql.
-- Note: user_api_keys is also auto-created on first request (ensureApiKeysTable).

CREATE TABLE IF NOT EXISTS user_snapshots (
  user_email  TEXT PRIMARY KEY,
  snapshot    JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_api_keys (
  user_email    TEXT NOT NULL,
  provider      TEXT NOT NULL,           -- 'google' | 'openai' | 'anthropic'
  encrypted_key TEXT NOT NULL,           -- AES-256-GCM encrypted, format: iv:authTag:ciphertext
  key_hint      TEXT NOT NULL,           -- last 4 chars of the original key
  is_active     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, provider)
);

CREATE TABLE IF NOT EXISTS compliance_history (
  id               BIGSERIAL PRIMARY KEY,
  user_email       TEXT NOT NULL,
  standard         TEXT NOT NULL,
  score            INT NOT NULL,
  total_controls   INT NOT NULL,
  failing_controls INT NOT NULL,
  warning_controls INT NOT NULL,
  recorded_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_compliance_history_lookup
  ON compliance_history (user_email, standard, recorded_at DESC);

CREATE TABLE IF NOT EXISTS aws_snapshots (
  user_email  TEXT PRIMARY KEY,
  snapshot    JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS compliance_suppressions (
  user_email    TEXT NOT NULL,
  control_id    TEXT NOT NULL,
  justification TEXT NOT NULL DEFAULT '',
  suppressed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, control_id)
);

CREATE TABLE IF NOT EXISTS user_cloud_credentials (
  user_email   TEXT NOT NULL,
  provider     TEXT NOT NULL,        -- 'gcp' | 'aws'
  credentials  TEXT NOT NULL,        -- AES-256-GCM encrypted JSON (iv:authTag:ciphertext)
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, provider)
);

CREATE TABLE IF NOT EXISTS agent_hosts (
  id              TEXT PRIMARY KEY,
  user_email      TEXT NOT NULL,
  provider        TEXT NOT NULL,
  project_id      TEXT NOT NULL,
  zone            TEXT NOT NULL,
  instance_id     TEXT NOT NULL,
  instance_name   TEXT NOT NULL,
  hostname        TEXT NOT NULL DEFAULT '',
  agent_version   TEXT NOT NULL DEFAULT '',
  kernel_version  TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'registered',
  secret_hash     TEXT NOT NULL DEFAULT '',
  metadata        JSONB NOT NULL DEFAULT '{}',
  registered_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_email, provider, project_id, zone, instance_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_hosts_lookup
  ON agent_hosts (user_email, provider, project_id, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS agent_events (
  id            BIGSERIAL PRIMARY KEY,
  agent_id      TEXT NOT NULL,
  provider      TEXT NOT NULL,
  project_id    TEXT NOT NULL,
  event         JSONB NOT NULL,
  event_type    TEXT,
  http_status   INT,
  http_method   TEXT,
  http_path     TEXT,
  cluster_name  TEXT,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE agent_events ADD COLUMN IF NOT EXISTS event_type TEXT;
ALTER TABLE agent_events ADD COLUMN IF NOT EXISTS http_status INT;
ALTER TABLE agent_events ADD COLUMN IF NOT EXISTS http_method TEXT;
ALTER TABLE agent_events ADD COLUMN IF NOT EXISTS http_path TEXT;
ALTER TABLE agent_events ADD COLUMN IF NOT EXISTS cluster_name TEXT;

UPDATE agent_events e
SET
  event_type = COALESCE(event_type, e.event->>'type'),
  http_status = COALESCE(
    http_status,
    CASE WHEN e.event->>'status' ~ '^[0-9]{3}$' THEN (e.event->>'status')::int ELSE NULL END
  ),
  http_method = COALESCE(http_method, e.event->>'method'),
  http_path = COALESCE(http_path, e.event->>'path'),
  cluster_name = COALESCE(cluster_name, h.metadata->>'clusterName')
FROM agent_hosts h
WHERE h.id = e.agent_id
  AND (
    e.event_type IS NULL
    OR e.http_status IS NULL
    OR e.http_method IS NULL
    OR e.http_path IS NULL
    OR e.cluster_name IS NULL
  );

CREATE INDEX IF NOT EXISTS idx_agent_events_lookup
  ON agent_events (agent_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_events_retention
  ON agent_events (received_at);

CREATE INDEX IF NOT EXISTS idx_agent_events_http_requests_by_agent
  ON agent_events (agent_id, received_at DESC)
  WHERE event_type = 'http_request';

CREATE INDEX IF NOT EXISTS idx_agent_events_http_responses_by_agent
  ON agent_events (agent_id, received_at DESC)
  WHERE event_type = 'http_response';

CREATE INDEX IF NOT EXISTS idx_agent_events_http_errors_by_agent
  ON agent_events (agent_id, received_at DESC)
  WHERE event_type = 'http_response' AND http_status >= 400;

CREATE INDEX IF NOT EXISTS idx_agent_events_cluster_analytics
  ON agent_events (cluster_name, event_type, http_status, received_at DESC);

DELETE FROM agent_events
WHERE received_at < NOW() - INTERVAL '30 days';

CREATE TABLE IF NOT EXISTS agent_runs (
  id              TEXT PRIMARY KEY,
  user_email      TEXT NOT NULL,
  workflow        TEXT NOT NULL,
  status          TEXT NOT NULL,
  prompt          TEXT NOT NULL DEFAULT '',
  input           JSONB NOT NULL DEFAULT '{}',
  output          JSONB NOT NULL DEFAULT '{}',
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_lookup
  ON agent_runs (user_email, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_steps (
  id                BIGSERIAL PRIMARY KEY,
  run_id            TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  step_index        INT NOT NULL,
  tool_name         TEXT NOT NULL,
  status            TEXT NOT NULL,
  input             JSONB NOT NULL DEFAULT '{}',
  output            JSONB NOT NULL DEFAULT '{}',
  error             TEXT,
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at      TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_steps_run_order
  ON agent_steps (run_id, step_index);

CREATE TABLE IF NOT EXISTS runtime_security_rules (
  user_email       TEXT NOT NULL,
  id               TEXT NOT NULL,
  name             TEXT NOT NULL,
  enabled          BOOLEAN NOT NULL DEFAULT TRUE,
  action           TEXT NOT NULL,
  mode             TEXT NOT NULL DEFAULT 'detect',
  condition_kind   TEXT NOT NULL,
  condition_value  TEXT NOT NULL,
  severity         TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, id)
);

ALTER TABLE runtime_security_rules ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'detect';

CREATE TABLE IF NOT EXISTS runtime_request_events (
  user_email              TEXT NOT NULL,
  id                      TEXT NOT NULL,
  ts                      TIMESTAMPTZ NOT NULL,
  source_ip               TEXT,
  source_port             INT,
  source_ip_class         TEXT,
  source_geo_lat          DOUBLE PRECISION,
  source_geo_lon          DOUBLE PRECISION,
  source_geo_region       TEXT,
  source_geo_city         TEXT,
  source_geo_country      TEXT,
  method                  TEXT,
  path                    TEXT,
  content_type            TEXT,
  body_size               INT,
  body_sample             TEXT,
  status_code             INT,
  destination_service     TEXT,
  destination_namespace   TEXT,
  destination_pod         TEXT,
  destination_workload    TEXT,
  decision                TEXT NOT NULL,
  matched_rule_ids        JSONB NOT NULL DEFAULT '[]',
  reasons                 JSONB NOT NULL DEFAULT '[]',
  highest_severity        TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, id)
);

ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_geo_lat DOUBLE PRECISION;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_geo_lon DOUBLE PRECISION;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_geo_region TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_geo_city TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_geo_country TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS project_id TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS host TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_kind TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS source_event_id TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS attack_category TEXT;
ALTER TABLE runtime_request_events ADD COLUMN IF NOT EXISTS is_proxied_ip BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_runtime_request_events_lookup
  ON runtime_request_events (user_email, ts DESC);

CREATE TABLE IF NOT EXISTS runtime_log_sync_state (
  user_email        TEXT NOT NULL,
  project_id        TEXT NOT NULL,
  last_synced_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_entry_ts     TIMESTAMPTZ,
  events_ingested   INT NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'ok',
  error             TEXT,
  excluded_services JSONB NOT NULL DEFAULT '[]',
  PRIMARY KEY (user_email, project_id)
);

CREATE TABLE IF NOT EXISTS live_trace_events (
  id          TEXT NOT NULL,
  user_email  TEXT NOT NULL,
  event       JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, id)
);

CREATE INDEX IF NOT EXISTS idx_live_trace_events_lookup
  ON live_trace_events (user_email, created_at DESC);

CREATE TABLE IF NOT EXISTS user_api_tokens (
  id            TEXT PRIMARY KEY,
  user_email    TEXT NOT NULL,
  name          TEXT NOT NULL,
  token_prefix  TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_api_tokens_lookup
  ON user_api_tokens (user_email, created_at DESC);

CREATE TABLE IF NOT EXISTS cli_handoff_tasks (
  id              TEXT PRIMARY KEY,
  user_email      TEXT NOT NULL,
  fingerprint     TEXT NOT NULL,
  title           TEXT NOT NULL,
  target_tool     TEXT NOT NULL DEFAULT 'any',
  batch_mode      TEXT NOT NULL DEFAULT 'grouped',
  status          TEXT NOT NULL DEFAULT 'open',
  severity        TEXT NOT NULL DEFAULT 'medium',
  issue_count     INT NOT NULL DEFAULT 1,
  payload         JSONB NOT NULL DEFAULT '{}',
  prompt_markdown TEXT NOT NULL DEFAULT '',
  pr_url          TEXT,
  session_ref     TEXT,
  claimed_by      TEXT,
  claimed_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cli_handoff_tasks_lookup
  ON cli_handoff_tasks (user_email, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_cli_handoff_tasks_fingerprint
  ON cli_handoff_tasks (user_email, fingerprint, status);

CREATE TABLE IF NOT EXISTS container_scan_cache (
  image_ref        TEXT PRIMARY KEY,
  cloud            TEXT NOT NULL,
  account_id       TEXT NOT NULL,
  scanner          TEXT NOT NULL DEFAULT 'trivy',
  vulnerabilities  JSONB NOT NULL DEFAULT '[]',
  summary          JSONB NOT NULL DEFAULT '{}',
  scanned_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shirudo_nodes (
  user_email               TEXT NOT NULL,
  node_key                 TEXT NOT NULL,
  host_name                TEXT NOT NULL DEFAULT '',
  ak_name                  TEXT,
  quote_present            BOOLEAN NOT NULL DEFAULT FALSE,
  quote_verified           BOOLEAN NOT NULL DEFAULT FALSE,
  tpm_reset_count          BIGINT,
  tpm_clock                BIGINT,
  history_contradiction    BOOLEAN NOT NULL DEFAULT FALSE,
  quote_verification_error TEXT,
  verdict                  TEXT NOT NULL DEFAULT 'unknown',
  cond                     INT NOT NULL DEFAULT 0,
  flags                    INT NOT NULL DEFAULT 0,
  tamper_total             INT NOT NULL DEFAULT 0,
  integrity_total          INT NOT NULL DEFAULT 0,
  kernel_release           TEXT NOT NULL DEFAULT '',
  image_id                 TEXT,
  image_version            TEXT,
  image_root               TEXT,
  tree_id                  TEXT,
  last_seq                 INT,
  loaded_count             INT NOT NULL DEFAULT 0,
  set_sha256               TEXT,
  loaded_upatches          JSONB NOT NULL DEFAULT '[]',
  raw_keepalive            JSONB NOT NULL DEFAULT '{}',
  last_seen_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, node_key)
);

ALTER TABLE shirudo_nodes ADD COLUMN IF NOT EXISTS quote_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE shirudo_nodes ADD COLUMN IF NOT EXISTS tpm_reset_count BIGINT;
ALTER TABLE shirudo_nodes ADD COLUMN IF NOT EXISTS tpm_clock BIGINT;
ALTER TABLE shirudo_nodes ADD COLUMN IF NOT EXISTS history_contradiction BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE shirudo_nodes ADD COLUMN IF NOT EXISTS quote_verification_error TEXT;

CREATE INDEX IF NOT EXISTS idx_shirudo_nodes_lookup
  ON shirudo_nodes (user_email, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS shirudo_attestation_challenges (
  id          TEXT PRIMARY KEY,
  user_email  TEXT NOT NULL,
  node_key    TEXT NOT NULL,
  nonce       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  error       TEXT,
  expires_at  TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shirudo_attestation_lookup
  ON shirudo_attestation_challenges (user_email, created_at DESC);

CREATE TABLE IF NOT EXISTS shirudo_upatch_fixes (
  user_email    TEXT NOT NULL,
  upatch_id     TEXT NOT NULL,
  advisory_id   TEXT NOT NULL,
  tree_id       TEXT NOT NULL DEFAULT '',
  shield_kind   TEXT NOT NULL DEFAULT 'bpf_upatch',
  source        TEXT NOT NULL DEFAULT 'manual',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, upatch_id, advisory_id)
);

CREATE INDEX IF NOT EXISTS idx_shirudo_upatch_fixes_advisory
  ON shirudo_upatch_fixes (user_email, advisory_id);

CREATE TABLE IF NOT EXISTS shirudo_shield_hits (
  id           BIGSERIAL PRIMARY KEY,
  user_email   TEXT NOT NULL,
  node_key     TEXT NOT NULL,
  host_name    TEXT NOT NULL DEFAULT '',
  upatch_id    TEXT NOT NULL,
  map_name     TEXT NOT NULL DEFAULT '',
  advisory_id  TEXT,
  hit_count    BIGINT NOT NULL DEFAULT 1,
  payload      JSONB NOT NULL DEFAULT '{}',
  observed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shirudo_shield_hits_lookup
  ON shirudo_shield_hits (user_email, upatch_id, observed_at DESC);
