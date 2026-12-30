package com.nexora.api.auth.session;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.List;
import java.util.UUID;

public interface RefreshSessionStore {

    RefreshSession save(RefreshSession session);

    Optional<RefreshSession> rotate(
            String currentTokenHash,
            String successorTokenHash,
            LocalDateTime issuedAt,
            LocalDateTime expiresAt);

    Optional<RefreshSession> active(long userId, UUID familyId, LocalDateTime now);

    List<RefreshSession> recent(long userId, LocalDateTime now);

    boolean revokeFamily(long userId, UUID familyId, LocalDateTime now);

    void revokeAll(long userId, LocalDateTime now);

    long countActive(long userId, LocalDateTime now);

    void revoke(String tokenHash, LocalDateTime revokedAt);
}
