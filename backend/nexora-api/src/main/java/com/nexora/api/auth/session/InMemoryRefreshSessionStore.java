package com.nexora.api.auth.session;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

@Component
@Profile("!dev")
public class InMemoryRefreshSessionStore implements RefreshSessionStore {

    private final AtomicLong ids = new AtomicLong();
    private final Map<String, RefreshSession> sessionsByHash = new ConcurrentHashMap<>();

    @Override
    public synchronized RefreshSession save(RefreshSession session) {
        if (sessionsByHash.containsKey(session.getTokenHash())) {
            throw new IllegalStateException("Refresh token hash already exists");
        }
        session.assignId(ids.incrementAndGet());
        sessionsByHash.put(session.getTokenHash(), session);
        return session;
    }

    @Override
    public synchronized Optional<RefreshSession> rotate(
            String currentTokenHash,
            String successorTokenHash,
            LocalDateTime issuedAt,
            LocalDateTime expiresAt) {
        RefreshSession current = sessionsByHash.get(currentTokenHash);
        if (current == null) return Optional.empty();
        if (!current.isActiveAt(issuedAt)) {
            revokeFamily(current.getUserId(), current.getFamilyId(), issuedAt);
            return Optional.empty();
        }
        if (sessionsByHash.containsKey(successorTokenHash)) {
            throw new IllegalStateException("Refresh token hash already exists");
        }

        current.revoke(issuedAt);
        RefreshSession successor = new RefreshSession(
                current.getUserId(), successorTokenHash, issuedAt, expiresAt, current.getId(), current.getFamilyId());
        return Optional.of(save(successor));
    }

    @Override
    public synchronized Optional<RefreshSession> active(long userId, UUID familyId, LocalDateTime now) {
        return sessionsByHash.values().stream().filter(s -> s.getUserId() == userId
                && s.getFamilyId().equals(familyId) && s.isActiveAt(now)).findFirst();
    }

    @Override
    public synchronized List<RefreshSession> recent(long userId, LocalDateTime now) {
        return sessionsByHash.values().stream().filter(s -> s.getUserId() == userId && s.isActiveAt(now))
                .sorted(java.util.Comparator.comparing(RefreshSession::getIssuedAt)
                        .thenComparing(RefreshSession::getId).reversed()).limit(12).toList();
    }

    @Override
    public synchronized boolean revokeFamily(long userId, UUID familyId, LocalDateTime now) {
        var current = active(userId, familyId, now);
        current.ifPresent(s -> s.revoke(now));
        return current.isPresent();
    }

    @Override
    public synchronized void revokeAll(long userId, LocalDateTime now) {
        sessionsByHash.values().stream().filter(s -> s.getUserId() == userId).forEach(s -> s.revoke(now));
    }

    @Override
    public synchronized long countActive(long userId, LocalDateTime now) {
        return sessionsByHash.values().stream()
                .filter(session -> session.getUserId() == userId && session.isActiveAt(now))
                .count();
    }

    @Override
    public synchronized void revoke(String tokenHash, LocalDateTime revokedAt) {
        RefreshSession session = sessionsByHash.get(tokenHash);
        if (session != null) {
            revokeFamily(session.getUserId(), session.getFamilyId(), revokedAt);
        }
    }
}
