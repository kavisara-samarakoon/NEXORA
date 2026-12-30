-- A public selector identifies a sign-in across refresh rotations. Never a credential.
ALTER TABLE auth_sessions ADD COLUMN family_id UUID;
CREATE INDEX ix_auth_sessions_parent ON auth_sessions (rotated_from_id);

WITH RECURSIVE families(id, user_id, family_id) AS (
    SELECT id, user_id, gen_random_uuid() FROM auth_sessions WHERE rotated_from_id IS NULL
    UNION ALL
    SELECT s.id, s.user_id, f.family_id FROM auth_sessions s
    JOIN families f ON s.rotated_from_id = f.id AND s.user_id = f.user_id
)
UPDATE auth_sessions s SET family_id = f.family_id FROM families f WHERE s.id = f.id;

ALTER TABLE auth_sessions ALTER COLUMN family_id SET NOT NULL;
CREATE UNIQUE INDEX ux_auth_sessions_live_family ON auth_sessions (user_id, family_id)
    WHERE revoked_at IS NULL;
CREATE INDEX ix_auth_sessions_recent ON auth_sessions (user_id, issued_at DESC, id DESC)
    WHERE revoked_at IS NULL;

ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMP;
CREATE TABLE account_challenges (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose VARCHAR(24) NOT NULL CHECK (purpose IN ('VERIFY_EMAIL', 'RESET_PASSWORD')),
    token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (length(token_hash) = 64),
    issued_at TIMESTAMP NOT NULL,
    expires_at TIMESTAMP NOT NULL CHECK (expires_at > issued_at),
    PRIMARY KEY (user_id, purpose)
);
CREATE INDEX ix_account_challenges_expiry ON account_challenges (expires_at);
