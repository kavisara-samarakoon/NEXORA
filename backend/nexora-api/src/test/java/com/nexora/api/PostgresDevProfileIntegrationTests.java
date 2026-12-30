package com.nexora.api;

import com.nexora.api.auth.AccountChallenges;
import com.nexora.api.config.OperationalPolicy;
import com.nexora.api.config.OperationalRetention;
import com.nexora.api.notifications.DeliveryQueue;
import com.nexora.api.notifications.EmailNotificationSender;
import com.nexora.api.notifications.NotificationProperties;
import com.nexora.api.users.UserAccountStore;
import com.nexora.api.wishlist.persistence.WishlistAlertEventRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.PlatformTransactionManager;
import com.nexora.api.auth.AccountChallenges.Purpose;
import com.nexora.api.auth.session.RefreshSessionService;
import com.nexora.api.auth.session.RefreshSessionStore;
import com.nexora.api.auth.events.AuthSecurityEventReasonCode;
import com.nexora.api.auth.events.AuthSecurityEventService;
import com.nexora.api.auth.events.AuthSecurityEventStore;
import com.nexora.api.deals.CheapSharkDealClient;
import com.nexora.api.deals.CheapSharkDealResponse;
import com.nexora.api.deals.CheapSharkStoreResponse;
import com.nexora.api.wishlist.AddWishlistItemRequest;
import com.nexora.api.wishlist.UserWishlistService;
import com.nexora.api.wishlist.WishlistPriceHistoryPoint;
import com.nexora.api.wishlist.WishlistAlertEventResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Transactional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.when;

@SpringBootTest
@ActiveProfiles("dev")
@EnabledIfEnvironmentVariable(named = "NEXORA_POSTGRES_INTEGRATION_TESTS", matches = "(?i)true")
class PostgresDevProfileIntegrationTests {

    @Autowired
    private DataSource dataSource;

    @Autowired
    private Environment environment;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private AuthSecurityEventService authSecurityEventService;

    @Autowired
    private AuthSecurityEventStore authSecurityEventStore;

    @Autowired
    private UserWishlistService wishlist;

    @Test
    @Transactional
    void challengesAreHashedSingleUseAndPurposeBound(@Autowired AccountChallenges challenges,
            @Autowired RefreshSessionService refresh, @Autowired RefreshSessionStore store) {
        String email = "challenge-" + java.util.UUID.randomUUID() + "@example.com";
        long id = jdbcTemplate.queryForObject("""
                insert into users (email, username, password_hash, display_name)
                values (?, ?, 'fixture', 'Tester') returning id
                """, Long.class, email, java.util.UUID.randomUUID().toString());
        var session = refresh.issue(id);
        var secret = new java.util.concurrent.atomic.AtomicReference<String>();
        AccountChallenges.Delivery capture = (recipient, purpose, token) -> secret.set(token);
        challenges.request(email, Purpose.VERIFY_EMAIL, capture);
        String old = secret.get();
        challenges.request(email, Purpose.VERIFY_EMAIL, capture);
        String verify = secret.get();
        assertTrue(!challenges.consume(old, Purpose.VERIFY_EMAIL, null));
        assertEquals(0, jdbcTemplate.queryForObject(
                "select count(*) from account_challenges where token_hash = ?", Integer.class, verify));
        assertTrue(!challenges.consume(verify, Purpose.RESET_PASSWORD, "another-password"));
        assertTrue(challenges.consume(verify, Purpose.VERIFY_EMAIL, null));
        assertTrue(!challenges.consume(verify, Purpose.VERIFY_EMAIL, null));
        challenges.request(email, Purpose.RESET_PASSWORD, capture);
        jdbcTemplate.update("""
                update account_challenges set issued_at = (now() at time zone 'UTC') - interval '20 minutes',
                expires_at = (now() at time zone 'UTC') - interval '5 minutes' where user_id = ?
                """, id);
        assertTrue(!challenges.consume(secret.get(), Purpose.RESET_PASSWORD, "another-password"));
        challenges.request(email, Purpose.RESET_PASSWORD, capture);
        assertTrue(challenges.consume(secret.get(), Purpose.RESET_PASSWORD, "another-password"));
        assertTrue(store.active(id, session.familyId(), LocalDateTime.now(java.time.ZoneOffset.UTC)).isEmpty());
        assertTrue(!challenges.consume(secret.get(), Purpose.RESET_PASSWORD, "new-password"));
    }

    @Test
    @Transactional
    void deliveryIsUniqueAndOnlyConfirmedAcceptanceMarksTheEventDelivered(
            @Autowired PlatformTransactionManager manager, @Autowired UserAccountStore accounts,
            @Autowired WishlistAlertEventRepository events) {
        // Disposable PostgreSQL fixture only. Never drain an existing queue.
        assertEquals(0, jdbcTemplate.queryForObject("select count(*) from notification_deliveries", Integer.class));
        long user = jdbcTemplate.queryForObject("""
                insert into users(email, username, password_hash, display_name, email_verified_at)
                values ('queue@example.invalid','queue-test','fixture','Queue',now()) returning id
                """, Long.class);
        long item = jdbcTemplate.queryForObject("""
                insert into wishlist_items(user_id,title,store,current_price,target_price,lowest_ever,
                    status,alert_active,priority,currency)
                values (?, 'Game', 'Store', '$5', '$8', '$5', 'tracking', true, 'high', 'USD') returning id
                """, Long.class, user);
        long event = jdbcTemplate.queryForObject("""
                insert into wishlist_alert_events(user_id,wishlist_item_id,item_title,store,current_price,
                    target_price,evaluation_state,target_reached,message,observation_source)
                values (?,?,'Game','Store','$5','$8','target-reached',true,'Reached','cheapshark-refresh')
                returning id
                """, Long.class, user, item);
        var policy = org.mockito.Mockito.mock(OperationalPolicy.class);
        when(policy.alerts()).thenReturn(true);
        when(policy.attempts()).thenReturn(3);
        when(policy.batch()).thenReturn(2);
        var sends = new java.util.concurrent.atomic.AtomicInteger();
        var sender = new EmailNotificationSender(accounts, (to, from, subject, body) -> {
            assertEquals("queue@example.invalid", to);
            if (sends.incrementAndGet() == 1) throw new IllegalStateException(new java.net.ConnectException());
        }, new NotificationProperties());
        ObjectProvider<EmailNotificationSender> adapter = new ObjectProvider<>() {
            @Override public EmailNotificationSender getObject() { return sender; }
        };
        var queue = new DeliveryQueue(policy, jdbcTemplate, manager, adapter);
        var saved = events.findById(event).orElseThrow();
        queue.enqueue(saved);
        assertEquals(0, jdbcTemplate.queryForObject("select count(*) from notification_deliveries", Integer.class));
        jdbcTemplate.update("insert into notification_preferences(user_id,email_enabled) values (?,true)", user);
        queue.enqueue(saved);
        queue.enqueue(saved);
        assertEquals(1, jdbcTemplate.queryForObject("select count(*) from notification_deliveries", Integer.class));
        queue.drain();
        queue.drain();
        assertEquals(1, sends.get());
        String status = "select delivery_status from wishlist_alert_events where id = ?";
        assertEquals("pending", jdbcTemplate.queryForObject(status, String.class, event));
        jdbcTemplate.update("update notification_deliveries set due_at = now() where event_id = ?", event);
        queue.drain();
        queue.drain();
        assertEquals(2, sends.get());
        assertEquals("delivered", jdbcTemplate.queryForObject(status, String.class, event));
        assertEquals(List.of("connection_failed", "accepted"), jdbcTemplate.queryForList(
                "select outcome from notification_delivery_attempts where event_id = ? order by attempt",
                String.class, event));
    }

    @Test
    @Transactional
    void retentionHonorsFamilyHoldsAndRemovesExpiredLeavesFirst(@Autowired PlatformTransactionManager manager) {
        long user = jdbcTemplate.queryForObject("""
                insert into users(email, username, password_hash, display_name)
                values ('retention@example.invalid','retention-test','fixture','Retention') returning id
                """, Long.class);
        long parent = jdbcTemplate.queryForObject("""
                insert into auth_sessions(user_id, family_id, token_hash, issued_at, expires_at, updated_at,
                    revoked_at, retention_hold)
                values (?, gen_random_uuid(), 'parent-fixture', now() - interval '120 days',
                    now() - interval '110 days', now() - interval '115 days', now() - interval '115 days', true)
                returning id
                """, Long.class, user);
        jdbcTemplate.update("""
                insert into auth_sessions(user_id, family_id, token_hash, issued_at, expires_at, updated_at, rotated_from_id)
                select user_id, family_id, 'child-fixture', now() - interval '115 days', now() - interval '105 days',
                    now() - interval '115 days', id from auth_sessions where id = ?
                """, parent);
        var policy = org.mockito.Mockito.mock(OperationalPolicy.class);
        when(policy.cleanup()).thenReturn(true);
        when(policy.retentionDays()).thenReturn(90);
        var retention = new OperationalRetention(policy, jdbcTemplate, manager);
        String count = "select count(*) from auth_sessions where user_id = ?";
        retention.sweep();
        assertEquals(2, jdbcTemplate.queryForObject(count, Integer.class, user));
        jdbcTemplate.update("update auth_sessions set retention_hold = false where id = ?", parent);
        retention.sweep();
        assertEquals(List.of(parent), jdbcTemplate.queryForList(
                "select id from auth_sessions where user_id = ?", Long.class, user));
        retention.sweep();
        assertEquals(0, jdbcTemplate.queryForObject(count, Integer.class, user));
    }

    @MockitoBean
    private CheapSharkDealClient cheapShark;

    @Test
    void postgresPersistsFirstVerifiedPriceAndEventSeparatelyFromIdenticalManualValues() {
        long userId = jdbcTemplate.queryForObject("""
                insert into users (email, username, password_hash, display_name)
                values ('price-fixture@example.invalid', 'price-fixture', 'test-fixture', 'Price Fixture')
                returning id
                """, Long.class);
        var item = wishlist.addWishlistItem(userId, new AddWishlistItemRequest(
                "Price Fixture", "Steam", "$8.00", "$10.00", null, null, null,
                true, null, "123", "deal-id", "USD", null));
        when(cheapShark.getStores()).thenReturn(List.of(new CheapSharkStoreResponse("1", "Steam", 1)));
        when(cheapShark.getDeals(12, "Price Fixture", null)).thenReturn(List.of(new CheapSharkDealResponse(
                "Price Fixture", "1", "8.00", "10.00", "0", "95", "9.0", "deal-id",
                "123", null, null, "90", 1700000200L)));

        jdbcTemplate.update("""
                update wishlist_items set refresh_owner = gen_random_uuid(), refresh_until = now() + interval '3 minutes'
                where id = ? and user_id = ?
                """, item.id(), userId);
        var blocked = wishlist.refreshWishlistPrices(userId);
        assertEquals(0, blocked.observationsRecorded());
        assertEquals(0, blocked.targetReachedEventsCreated());
        org.mockito.Mockito.verifyNoInteractions(cheapShark);
        jdbcTemplate.update("update wishlist_items set refresh_until = now() - interval '1 minute' where id = ?",
                item.id());
        var result = wishlist.refreshWishlistPrices(userId);
        assertEquals(1, jdbcTemplate.queryForObject("""
                select count(*) from wishlist_items where id = ? and refresh_owner is null
                    and refresh_until is null and refresh_due > now()
                """, Integer.class, item.id()));
        assertEquals(1, result.observationsRecorded());
        assertEquals(1, result.targetReachedEventsCreated());
        assertEquals(List.of("wishlist-create", "cheapshark-refresh"),
                wishlist.getWishlistPriceHistory(userId, item.id(), 10).stream()
                        .map(WishlistPriceHistoryPoint::source).toList());
        assertEquals(List.of("cheapshark-refresh", "wishlist-create"),
                wishlist.getWishlistAlertEvents(userId).stream()
                        .map(WishlistAlertEventResponse::observationSource).toList());

        var repeat = wishlist.refreshWishlistPrices(userId);
        assertEquals(0, repeat.observationsRecorded());
        assertEquals(0, repeat.targetReachedEventsCreated());
    }

    @Test
    @Transactional
    void devProfileConnectsRunsAllMigrationsAndValidatesTheSchema() throws SQLException {
        assertTrue(Arrays.asList(environment.getActiveProfiles()).contains("dev"));

        try (Connection connection = dataSource.getConnection()) {
            assertEquals("PostgreSQL", connection.getMetaData().getDatabaseProductName());
        }

        Long successfulMigrations = jdbcTemplate.queryForObject("""
                select count(*)
                from flyway_schema_history
                where version is not null
                  and success = true
                """, Long.class);
        assertEquals(15L, successfulMigrations);

        String latestMigrationVersion = jdbcTemplate.queryForObject("""
                select version
                from flyway_schema_history
                where version is not null
                  and success = true
                order by installed_rank desc
                limit 1
                """, String.class);
        assertEquals("15", latestMigrationVersion);

        Integer requiredTableCount = jdbcTemplate.queryForObject("""
                select count(*)
                from information_schema.tables
                where table_schema = 'public'
                  and table_name in (
                      'users',
                      'wishlist_items',
                      'wishlist_alert_events',
                      'auth_sessions',
                      'account_challenges',
                      'notification_deliveries',
                      'notification_delivery_attempts',
                      'operational_limits',
                      'auth_security_events',
                      'wishlist_price_history',
                      'notification_preferences'
                  )
                """, Integer.class);
        assertEquals(11, requiredTableCount);

        Integer unsafeEventColumnCount = jdbcTemplate.queryForObject("""
                select count(*)
                from information_schema.columns
                where table_schema = 'public'
                  and table_name = 'auth_security_events'
                  and column_name in (
                      'password',
                      'email',
                      'username',
                      'login_identifier',
                      'access_token',
                      'refresh_token',
                      'token_hash',
                      'csrf_token',
                      'cookie',
                      'ip_address',
                      'user_agent'
                  )
                """, Integer.class);
        assertEquals(0, unsafeEventColumnCount);

        Long securityEventsBefore = jdbcTemplate.queryForObject(
                "select count(*) from auth_security_events",
                Long.class);
        authSecurityEventService.recordLoginFailure(AuthSecurityEventReasonCode.INVALID_CREDENTIALS);
        Long securityEventsAfter = jdbcTemplate.queryForObject(
                "select count(*) from auth_security_events",
                Long.class);
        assertEquals(securityEventsBefore + 1, securityEventsAfter);

        Integer safeFailureRows = jdbcTemplate.queryForObject("""
                select count(*)
                from auth_security_events
                where event_type = 'LOGIN_FAILURE'
                  and outcome = 'FAILURE'
                  and reason_code = 'invalid_credentials'
                  and source = 'auth'
                  and user_id is null
                """, Integer.class);
        assertTrue(safeFailureRows != null && safeFailureRows > 0);

        LocalDateTime oldEventTime = LocalDateTime.of(1970, 1, 1, 0, 0);
        LocalDateTime retainedEventTime = LocalDateTime.of(2026, 1, 1, 0, 0);
        LocalDateTime cleanupCutoff = LocalDateTime.of(2000, 1, 1, 0, 0);
        Integer eligibleRowsBefore = jdbcTemplate.queryForObject(
                "select count(*) from auth_security_events where occurred_at < ?",
                Integer.class,
                cleanupCutoff);
        jdbcTemplate.update("""
                insert into auth_security_events (
                    event_type, outcome, user_id, reason_code, source, occurred_at, created_at
                ) values ('LOGIN_FAILURE', 'FAILURE', null, 'invalid_credentials', 'auth', ?, ?)
                """, oldEventTime, oldEventTime);
        jdbcTemplate.update("""
                insert into auth_security_events (
                    event_type, outcome, user_id, reason_code, source, occurred_at, created_at
                ) values ('LOGIN_SUCCESS', 'SUCCESS', null, null, 'auth', ?, ?)
                """, retainedEventTime, retainedEventTime);

        assertEquals(eligibleRowsBefore + 1, authSecurityEventStore.deleteOlderThan(cleanupCutoff));
        Integer retainedCleanupRows = jdbcTemplate.queryForObject(
                "select count(*) from auth_security_events where occurred_at = ?",
                Integer.class,
                retainedEventTime);
        assertEquals(1, retainedCleanupRows);

        Long seededDeals = jdbcTemplate.queryForObject(
                "select count(*) from deals where is_active = true",
                Long.class
        );
        assertTrue(seededDeals != null && seededDeals > 0);
    }
}
