package com.nexora.api.auth.session;

import jakarta.persistence.LockModeType;
import org.springframework.context.annotation.Profile;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.List;
import java.util.UUID;

@Profile("dev")
public interface RefreshSessionRepository extends JpaRepository<RefreshSession, Long> {

    long countByUserIdAndRevokedAtIsNullAndExpiresAtAfter(long userId, LocalDateTime now);

    Optional<RefreshSession> findByUserIdAndFamilyIdAndRevokedAtIsNullAndExpiresAtAfter(
            long userId, UUID familyId, LocalDateTime now);

    List<RefreshSession> findTop12ByUserIdAndRevokedAtIsNullAndExpiresAtAfterOrderByIssuedAtDescIdDesc(
            long userId, LocalDateTime now);

    @Query("select s.userId from RefreshSession s where s.tokenHash = ?1")
    Optional<Long> ownerOf(String hash);

    @Modifying
    @Query("update RefreshSession s set s.revokedAt = ?3, s.updatedAt = ?3 "
            + "where s.userId = ?1 and s.familyId = ?2 and s.revokedAt is null")
    int revokeFamily(long userId, UUID familyId, LocalDateTime now);

    @Modifying
    @Query("update RefreshSession s set s.revokedAt = ?2, s.updatedAt = ?2 "
            + "where s.userId = ?1 and s.revokedAt is null")
    void revokeAll(long userId, LocalDateTime now);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select session from RefreshSession session where session.tokenHash = :tokenHash")
    Optional<RefreshSession> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);
}
