package com.nexora.api.security;

import com.nexora.api.auth.AuthenticatedUserIdResolver;
import com.nexora.api.auth.AuthenticationFailedException;
import com.nexora.api.auth.abuse.AuthAbuseGuard;
import com.nexora.api.auth.abuse.AuthAbuseLimit;
import com.nexora.api.auth.csrf.AuthBrowserRequestGuard;
import com.nexora.api.auth.events.AccountActivity;
import com.nexora.api.auth.events.AuthSecurityEventService;
import com.nexora.api.auth.events.AuthSecurityEventType;
import com.nexora.api.auth.session.RefreshSession;
import com.nexora.api.auth.session.RefreshSessionStore;
import com.nexora.api.users.UserAccountStore;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

@RestController
public class AccountSecurityController {
    private final AuthenticatedUserIdResolver users;
    private final UserAccountStore accounts;
    private final AccountActivity activity;
    private final RefreshSessionStore sessions;
    private final AuthBrowserRequestGuard guard;
    private final AuthAbuseGuard limits;
    private final AuthSecurityEventService events;

    public AccountSecurityController(AuthenticatedUserIdResolver users, UserAccountStore accounts,
                                     AccountActivity activity, RefreshSessionStore sessions,
                                     AuthBrowserRequestGuard guard, AuthAbuseGuard limits,
                                     AuthSecurityEventService events) {
        this.users = users;
        this.accounts = accounts;
        this.activity = activity;
        this.sessions = sessions;
        this.guard = guard;
        this.limits = limits;
        this.events = events;
    }

    @GetMapping("/api/me/security")
    public ResponseEntity<Overview> overview(Authentication authentication) {
        long userId = users.resolve(authentication);
        UUID current = (UUID) authentication.getDetails();
        var overview = accounts.withLockedAccount(userId, account -> {
            LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
            var self = requireActive(userId, current, now);
            var list = Stream.concat(Stream.of(self), sessions.recent(userId, now).stream()
                            .filter(s -> !current.equals(s.getFamilyId())))
                    .limit(12).map(s -> new Session(s.getFamilyId(), current.equals(s.getFamilyId()),
                            s.getIssuedAt().toInstant(ZoneOffset.UTC), s.getExpiresAt().toInstant(ZoneOffset.UTC)))
                    .toList();
            var recent = activity.recentFor(userId).stream()
                    .map(event -> new Event(event.getEventType(), event.getOccurredAt().toInstant(ZoneOffset.UTC)))
                    .toList();
            return new Overview(account.getUsername(), account.emailVerified(), sessions.countActive(userId, now), list, recent);
        });
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(overview);
    }

    @PostMapping("/api/auth/sessions/revoke")
    public ResponseEntity<Void> revoke(Authentication authentication, HttpServletRequest request,
                                       @Valid @RequestBody Revoke body) {
        guard.validate(request);
        long userId = users.resolve(authentication);
        limits.check(AuthAbuseLimit.REVOKE, Long.toString(userId));
        UUID current = (UUID) authentication.getDetails();
        if (current.equals(body.sessionId())) throw new IllegalArgumentException("Use sign out here");
        boolean revoked = accounts.withLockedAccount(userId, account -> {
            LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
            requireActive(userId, current, now);
            return sessions.revokeFamily(userId, body.sessionId(), now);
        });
        if (revoked) events.recordSessionRevoked(userId);
        // An unknown, already revoked or foreign selector is an indistinguishable no-op.
        return ResponseEntity.noContent().build();
    }

    private RefreshSession requireActive(long userId, UUID current, LocalDateTime now) {
        return sessions.active(userId, current, now)
                .orElseThrow(() -> new AuthenticationFailedException("Session expired"));
    }

    public record Overview(String username, boolean emailVerified, long activeSessions, List<Session> sessions, List<Event> events) {}
    public record Session(UUID sessionId, boolean current, Instant issuedAt, Instant expiresAt) {}
    public record Revoke(@NotNull UUID sessionId) {}
    public record Event(AuthSecurityEventType type, Instant occurredAt) {}
}
