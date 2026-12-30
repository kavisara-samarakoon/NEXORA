package com.nexora.api.notifications;

import com.nexora.api.config.OperationalPolicy;
import com.nexora.api.wishlist.persistence.WishlistAlertEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.net.ConnectException;
import java.net.UnknownHostException;
import java.util.UUID;

@Service
@Profile("dev")
public class DeliveryQueue {
    private static final Logger LOG = LoggerFactory.getLogger(DeliveryQueue.class);
    private static final String ELIGIBLE = """
            join users u on u.id = e.user_id and u.is_active and u.email_verified_at is not null
            join notification_preferences p on p.user_id = u.id and p.email_enabled and p.target_reached_enabled
            join wishlist_items w on w.id = e.wishlist_item_id and w.user_id = u.id
                and w.is_active and w.alert_active and w.target_price = e.target_price
            """;
    private final OperationalPolicy policy;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final ObjectProvider<EmailNotificationSender> sender;

    public DeliveryQueue(OperationalPolicy policy, JdbcTemplate jdbc, PlatformTransactionManager manager,
                         ObjectProvider<EmailNotificationSender> sender) {
        this.policy = policy;
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
        this.sender = sender;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueue(WishlistAlertEvent event) {
        if (!policy.alerts()) return;
        int inserted = jdbc.update("""
                insert into notification_deliveries (event_id, user_id)
                select e.id, e.user_id from wishlist_alert_events e
                """ + ELIGIBLE + """
                where e.id = ? and e.user_id = ? and e.target_reached and e.delivery_status = 'not-delivered'
                  and e.observation_source in ('cheapshark-refresh', 'cheapshark-scheduled')
                on conflict (event_id) do nothing
                """, event.getId(), event.getUserId());
        if (inserted == 1) status(event.getId(), "pending");
    }

    private void status(long id, String state) {
        if (jdbc.update("update wishlist_alert_events set delivery_status = ? where id = ?", state, id) != 1) {
            throw new IllegalStateException("Missing delivery event");
        }
    }

    private record Claim(long event, UUID owner, int attempt) {}

    private Claim claim() {
        UUID owner = UUID.randomUUID();
        var claims = jdbc.query("""
                with candidate as (
                    select event_id from notification_deliveries
                    where state = 'pending' and due_at <= now() and attempts < 5
                    order by due_at, event_id limit 1 for update skip locked
                )
                update notification_deliveries d set state = 'processing', attempts = attempts + 1,
                    claimed_by = ?, updated_at = now(), failure_code = null
                from candidate c where d.event_id = c.event_id returning d.event_id, d.attempts
                """, (rs, i) -> new Claim(rs.getLong(1), owner, rs.getInt(2)), owner);
        if (claims.isEmpty()) return null;
        Claim claim = claims.get(0);
        jdbc.update("insert into notification_delivery_attempts(event_id, attempt) values (?, ?)",
                claim.event(), claim.attempt());
        status(claim.event(), "processing");
        return claim;
    }

    private void finish(Claim claim, String state, String failure) {
        int delay = "pending".equals(state) ? 60 << (claim.attempt() - 1) : 0;
        tx.executeWithoutResult(ignored -> {
            int changed = jdbc.update("""
                    update notification_deliveries set state = ?, claimed_by = null, updated_at = now(),
                        due_at = now() + ? * interval '1 second', failure_code = ?
                    where event_id = ? and state = 'processing' and claimed_by = ?
                    """, state, delay, failure, claim.event(), claim.owner());
            if (changed == 1) {
                status(claim.event(), state);
                jdbc.update("""
                        update notification_delivery_attempts set finished_at = now(), outcome = ?
                        where event_id = ? and attempt = ? and finished_at is null
                        """, failure == null ? "accepted" : failure, claim.event(), claim.attempt());
            }
        });
        if (failure != null) LOG.warn("mail state={} attempt={} reason={}", state, claim.attempt(), failure);
    }

    // SMTP cannot deduplicate an uncertain hand-off. Only retry known pre-connection failures.
    static boolean safeToRetry(Throwable error) {
        for (int i = 0; error != null && i < 8; i++, error = error.getCause()) {
            if (error instanceof ConnectException || error instanceof UnknownHostException) return true;
        }
        return false;
    }

    private void deliver(Claim claim) {
        var payloads = jdbc.query("""
                select e.*, u.email from wishlist_alert_events e
                """ + ELIGIBLE + """
                join notification_deliveries d on d.event_id = e.id and d.user_id = e.user_id
                where e.id = ? and d.claimed_by = ? and d.state = 'processing'
                  and d.updated_at > now() - interval '4 minutes'
                """, (rs, i) -> {
            String recipient = rs.getString("email");
            var message = new AlertNotificationRequest(rs.getLong("user_id"), rs.getLong("wishlist_item_id"),
                    rs.getString("item_title"), rs.getString("store"), rs.getString("current_price"),
                    rs.getString("target_price"), rs.getString("evaluation_state"), rs.getString("message"));
            return (Runnable) () -> sender.getObject().sendTo(recipient, message);
        }, claim.event(), claim.owner());
        if (payloads.isEmpty()) {
            finish(claim, "failed", "ineligible");
            return;
        }
        try {
            payloads.get(0).run();
        } catch (RuntimeException failure) {
            boolean safe = safeToRetry(failure);
            finish(claim, safe && claim.attempt() < policy.attempts() ? "pending" : "failed",
                    safe ? "connection_failed" : "handoff_unconfirmed");
            return;
        }
        finish(claim, "delivered", null);
    }

    @Scheduled(fixedDelayString = "${nexora.operations.worker-delay-ms:30000}")
    public void drain() {
        if (!policy.alerts()) return;
        try {
            // A crashed worker may have already sent the message. Quarantine for review.
            int uncertain = jdbc.update("""
                    with stuck as (
                        select event_id from notification_deliveries
                        where state = 'processing' and updated_at < now() - interval '5 minutes'
                        order by updated_at limit 50 for update skip locked
                    ), expired as (
                        update notification_deliveries set state = 'failed', claimed_by = null,
                            updated_at = now(), failure_code = 'handoff_unconfirmed'
                        where event_id in (select event_id from stuck) returning event_id, attempts
                    ), closed as (
                        update notification_delivery_attempts a set finished_at = now(), outcome = 'handoff_unconfirmed'
                        from expired e where a.event_id = e.event_id and a.attempt = e.attempts
                    )
                    update wishlist_alert_events set delivery_status = 'failed' where id in (select event_id from expired)
                    """);
            if (uncertain > 0) LOG.warn("mail uncertain={}", uncertain);
            for (int i = 0; i < policy.batch(); i++) {
                Claim claim = tx.execute(ignored -> claim());
                if (claim == null) break;
                deliver(claim);
            }
        } catch (RuntimeException failure) {
            LOG.error("mail worker unavailable type={}", failure.getClass().getSimpleName());
        }
    }
}
