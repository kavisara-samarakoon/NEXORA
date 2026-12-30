package com.nexora.api.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@Profile("dev")
public class OperationalRetention {
    private static final Logger LOG = LoggerFactory.getLogger(OperationalRetention.class);
    private final OperationalPolicy policy;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public OperationalRetention(OperationalPolicy policy, JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.policy = policy;
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
        tx.setTimeout(15);
    }

    @Scheduled(cron = "0 17 * * * *", zone = "UTC")
    public void sweep() {
        if (!policy.cleanup()) return;
        try {
            Integer removed = tx.execute(ignored -> removeExpired());
            if (removed != null) LOG.info("Operational retention removed={}", removed);
        } catch (RuntimeException failure) {
            LOG.warn("Retention rolled back type={}", failure.getClass().getSimpleName());
        }
    }

    private Integer removeExpired() {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("select pg_try_advisory_xact_lock(7031501)", Boolean.class))) {
            return null;
        }
        int removed = jdbc.update("""
                delete from account_challenges where token_hash in (
                  select token_hash from account_challenges where expires_at <= now() at time zone 'UTC'
                  order by expires_at limit 250 for update skip locked)
                """);
        removed += jdbc.update("""
                delete from operational_limits where subject in (
                  select subject from operational_limits where window_end < now() - interval '1 hour'
                  order by window_end limit 500 for update skip locked)
                """);
        removed += jdbc.update("""
                delete from notification_deliveries where event_id in (
                  select event_id from notification_deliveries
                  where state in ('failed','delivered') and not retention_hold
                    and updated_at < now() - ? * interval '1 day'
                  order by updated_at limit 250 for update skip locked)
                """, policy.retentionDays());
        // Remove leaves first. Keep every ancestor until the entire family is past retention.
        removed += jdbc.update("""
                delete from auth_sessions where id in (
                  select s.id from auth_sessions s
                  where s.expires_at < (now() at time zone 'UTC') - ? * interval '1 day'
                    and not exists (select 1 from auth_sessions c where c.rotated_from_id = s.id)
                    and not exists (
                      select 1 from auth_sessions f where f.user_id = s.user_id and f.family_id = s.family_id
                        and (f.retention_hold or greatest(f.expires_at, f.updated_at) >=
                          (now() at time zone 'UTC') - ? * interval '1 day'))
                  order by s.expires_at limit 250 for update of s skip locked)
                """, policy.retentionDays(), policy.retentionDays());
        return removed;
    }
}
