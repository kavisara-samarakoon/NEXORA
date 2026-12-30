package com.nexora.api.auth;

import com.nexora.api.auth.events.AuthSecurityEventService;
import com.nexora.api.auth.abuse.AuthAbuseGuard;
import com.nexora.api.auth.abuse.AuthAbuseLimit;
import com.nexora.api.auth.session.RefreshSessionStore;
import com.nexora.api.auth.session.RefreshTokenCodec;
import com.nexora.api.users.UserAccount;
import com.nexora.api.users.UserAccountStore;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.time.ZoneOffset;

// Only the mail adapter sees an issued code. Persist the purpose-specific digest.
@Service
@Profile("dev")
public class AccountChallenges {
    public enum Purpose { VERIFY_EMAIL, RESET_PASSWORD }

    public interface Delivery {
        void enqueue(String recipient, Purpose purpose, String token);
    }

    private final JdbcTemplate jdbc;
    private final AuthSecurityEventService events;
    private final UserAccountStore users;
    private final RefreshSessionStore sessions;
    private final PasswordEncoder passwords;
    private final RefreshTokenCodec tokens;
    private final AuthAbuseGuard limits;

    public AccountChallenges(JdbcTemplate jdbc, UserAccountStore users, RefreshSessionStore sessions,
                             PasswordEncoder passwords, RefreshTokenCodec tokens, AuthAbuseGuard limits,
                             AuthSecurityEventService events) {
        this.events = events;
        this.jdbc = jdbc;
        this.users = users;
        this.sessions = sessions;
        this.passwords = passwords;
        this.tokens = tokens;
        this.limits = limits;
    }

    // All account lookups for public requests happen off the request thread.
    public void request(String email, Purpose purpose, Delivery delivery) {
        limits.check(AuthAbuseLimit.CHALLENGE, email);
        users.findByEmail(email.trim()).filter(UserAccount::isActive).ifPresent(account -> {
            String token = tokens.generateToken();
            boolean issued = users.withLockedAccount(account.getId(), locked -> {
                if (!locked.getEmail().equalsIgnoreCase(email.trim())
                        || (purpose == Purpose.VERIFY_EMAIL && locked.emailVerified())) return false;
                LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
                jdbc.update("""
                        insert into account_challenges (user_id, purpose, token_hash, issued_at, expires_at)
                        values (?, ?, ?, ?, ?)
                        on conflict (user_id, purpose) do update set token_hash = excluded.token_hash,
                            issued_at = excluded.issued_at, expires_at = excluded.expires_at
                        """, locked.getId(), purpose.name(), tokens.accountDigest(purpose.name(), token), now, now.plusMinutes(15));
                return true;
            });
            if (issued) {
                try {
                    delivery.enqueue(account.getEmail(), purpose, token);
                } catch (RuntimeException failure) {
                    jdbc.update("delete from account_challenges where user_id = ? and purpose = ? and token_hash = ?",
                            account.getId(), purpose.name(), tokens.accountDigest(purpose.name(), token));
                    throw failure;
                }
            }
        });
    }

    public boolean consume(String token, Purpose purpose, String newPassword) {
        return consume(token, purpose, newPassword, null);
    }

    boolean consume(String token, Purpose purpose, String newPassword, Long expectedOwner) {
        if (!tokens.isWellFormed(token)) return false;
        String hash = tokens.accountDigest(purpose.name(), token);
        var owners = jdbc.queryForList(
                "select user_id from account_challenges where token_hash = ? and purpose = ?",
                Long.class, hash, purpose.name());
        if (owners.isEmpty()) return false;
        long userId = owners.get(0);
        if (expectedOwner != null && expectedOwner.longValue() != userId) return false;
        limits.check(AuthAbuseLimit.CHALLENGE, "consume-" + purpose + "-" + userId);
        boolean consumed = users.withLockedAccount(userId, account -> {
            LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
            if (jdbc.update("""
                    delete from account_challenges
                    where user_id = ? and purpose = ? and token_hash = ? and expires_at > ?
                    """, userId, purpose.name(), hash, now) != 1) return false;
            if (purpose == Purpose.VERIFY_EMAIL) {
                account.verifyEmail(now);
            } else {
                if (newPassword == null || newPassword.isBlank() || newPassword.length() < 8) {
                    throw new IllegalArgumentException("Invalid new password");
                }
                AuthService.validatePasswordByteLength(newPassword);
                account.changePasswordHash(passwords.encode(newPassword));
                sessions.revokeAll(userId, now);
                invalidate(userId);
            }
            return true;
        });
        if (consumed) {
            if (purpose == Purpose.VERIFY_EMAIL) events.recordEmailVerified(userId);
            else events.recordPasswordChanged(userId);
        }
        return consumed;
    }

    void invalidate(long userId) {
        jdbc.update("delete from account_challenges where user_id = ?", userId);
    }
}
