package com.nexora.api.wishlist;

import com.nexora.api.config.OperationalPolicy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

@Component
@Profile("dev")
public class RefreshCoordinator {
    record Candidate(long id, long userId) {}
    private final JdbcTemplate jdbc;
    private final OperationalPolicy policy;
    private final TransactionTemplate write;
    private final long delay;

    public RefreshCoordinator(JdbcTemplate jdbc, PlatformTransactionManager transactions, OperationalPolicy policy,
                              @Value("${nexora.wishlist.price-refresh.fixed-delay-ms:3600000}") long delayMillis) {
        this.jdbc = jdbc;
        this.policy = policy;
        this.write = new TransactionTemplate(transactions);
        this.delay = Math.max(60, Math.min(86400, delayMillis / 1000));
    }

    List<Candidate> due() {
        if (!policy.scheduled()) return List.of();
        return jdbc.query("""
                select w.id, w.user_id from wishlist_items w join users u on u.id = w.user_id and u.is_active
                where w.is_active and w.alert_active and w.currency = 'USD' and w.refresh_due <= now()
                    and (w.refresh_until is null or w.refresh_until <= now())
                order by w.refresh_due, w.id limit ?
                """, (rs, i) -> new Candidate(rs.getLong(1), rs.getLong(2)), policy.batch());
    }

    UUID claim(long userId, long id, boolean scheduled) {
        UUID owner = UUID.randomUUID();
        int count = jdbc.update("""
                update wishlist_items set refresh_owner = ?, refresh_until = now() + interval '3 minutes'
                where id = ? and user_id = ? and is_active
                  and (refresh_until is null or refresh_until <= now())
                  and (not ? or (alert_active and currency = 'USD' and refresh_due <= now()))
                """, owner, id, userId, scheduled);
        return count == 1 ? owner : null;
    }

    // Complete under the same transaction as the locked item, history and alert write.
    boolean complete(long id, UUID owner, boolean success) {
        return owner != null && jdbc.update("""
                update wishlist_items set refresh_owner = null, refresh_until = null,
                    refresh_due = now() + interval '1 second' *
                        (case when ? then ? else least(21600, 300 * (1 << refresh_failures)) end),
                    refresh_failures = case when ? then 0 else least(8, refresh_failures + 1) end
                where id = ? and refresh_owner = ? and refresh_until > clock_timestamp()
                """, success, delay, success, id, owner) == 1;
    }

    <T> T persist(Supplier<T> operation) {
        return write.execute(ignored -> operation.get());
    }
}
