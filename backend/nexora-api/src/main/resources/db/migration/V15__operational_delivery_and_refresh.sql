-- Keep the owner in the foreign key. A delivery can only refer to its owner's event.
CREATE UNIQUE INDEX ux_wishlist_alert_events_owner ON wishlist_alert_events (id, user_id);
CREATE TABLE notification_deliveries (
    event_id BIGINT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'processing', 'delivered', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    due_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_by UUID,
    failure_code VARCHAR(32),
    CHECK ((state = 'processing') = (claimed_by IS NOT NULL)),
    FOREIGN KEY (event_id, user_id) REFERENCES wishlist_alert_events(id, user_id)
);
CREATE INDEX ix_delivery_due ON notification_deliveries (state, due_at, event_id);
CREATE INDEX ix_delivery_retention ON notification_deliveries (state, updated_at);
CREATE INDEX ix_delivery_owner ON notification_deliveries (user_id, event_id);

CREATE TABLE notification_delivery_attempts (
    event_id BIGINT NOT NULL REFERENCES notification_deliveries(event_id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL CHECK (attempt BETWEEN 1 AND 5),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ,
    outcome VARCHAR(32),
    PRIMARY KEY (event_id, attempt),
    CHECK ((outcome IS NULL) = (finished_at IS NULL))
);

ALTER TABLE wishlist_items
    ADD COLUMN refresh_owner UUID,
    ADD COLUMN refresh_until TIMESTAMPTZ,
    ADD COLUMN refresh_due TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN refresh_failures INTEGER NOT NULL DEFAULT 0 CHECK (refresh_failures BETWEEN 0 AND 8),
    ADD CONSTRAINT ck_refresh_lease CHECK ((refresh_owner IS NULL) = (refresh_until IS NULL));
CREATE INDEX ix_wishlist_refresh_due ON wishlist_items (refresh_due, id)
    WHERE is_active AND alert_active AND user_id IS NOT NULL AND currency = 'USD';

CREATE TABLE operational_limits (
    subject VARCHAR(100) PRIMARY KEY,
    window_end TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL CHECK (attempts > 0)
);
CREATE INDEX ix_operational_limits_expiry ON operational_limits (window_end);
CREATE INDEX ix_session_family_retention ON auth_sessions (user_id, family_id, expires_at);

-- A hold on any member protects the whole refresh family.
ALTER TABLE auth_sessions ADD COLUMN retention_hold BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE auth_security_events ADD COLUMN retention_hold BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE notification_deliveries ADD COLUMN retention_hold BOOLEAN NOT NULL DEFAULT FALSE;
