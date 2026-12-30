package com.nexora.api.auth.session;

import com.nexora.api.users.UserAccountRepository;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.List;
import java.util.UUID;

@Component
@Profile("dev")
public class JpaRefreshSessionStore implements RefreshSessionStore {

    private final RefreshSessionRepository repository;

    private final UserAccountRepository accounts;

    public JpaRefreshSessionStore(RefreshSessionRepository repository, UserAccountRepository accounts) {
        this.accounts = accounts;
        this.repository = repository;
    }

    @Override
    public RefreshSession save(RefreshSession session) {
        return repository.saveAndFlush(session);
    }

    @Override
    @Transactional
    public Optional<RefreshSession> rotate(
            String currentTokenHash,
            String successorTokenHash,
            LocalDateTime issuedAt,
            LocalDateTime expiresAt) {
        // Serialize rotation, logout and credential changes in account-first lock order.
        if (repository.ownerOf(currentTokenHash).flatMap(accounts::findLockedById).isEmpty()) {
            return Optional.empty();
        }
        Optional<RefreshSession> currentResult = repository.findByTokenHashForUpdate(currentTokenHash);
        if (currentResult.isEmpty()) return Optional.empty();
        if (!currentResult.get().isActiveAt(issuedAt)) {
            RefreshSession replay = currentResult.get();
            repository.revokeFamily(replay.getUserId(), replay.getFamilyId(), issuedAt);
            return Optional.empty();
        }

        RefreshSession current = currentResult.get();
        current.revoke(issuedAt);
        repository.flush();
        RefreshSession successor = new RefreshSession(
                current.getUserId(), successorTokenHash, issuedAt, expiresAt, current.getId(), current.getFamilyId());
        return Optional.of(repository.saveAndFlush(successor));
    }

    @Override
    public long countActive(long userId, LocalDateTime now) {
        return repository.countByUserIdAndRevokedAtIsNullAndExpiresAtAfter(userId, now);
    }

    @Override
    @Transactional
    public void revoke(String tokenHash, LocalDateTime revokedAt) {
        repository.ownerOf(tokenHash).flatMap(accounts::findLockedById)
                .flatMap(owner -> repository.findByTokenHashForUpdate(tokenHash))
                .ifPresent(s -> repository.revokeFamily(s.getUserId(), s.getFamilyId(), revokedAt));
    }

    @Override
    public Optional<RefreshSession> active(long userId, UUID familyId, LocalDateTime now) {
        return repository.findByUserIdAndFamilyIdAndRevokedAtIsNullAndExpiresAtAfter(userId, familyId, now);
    }

    @Override
    public List<RefreshSession> recent(long userId, LocalDateTime now) {
        return repository.findTop12ByUserIdAndRevokedAtIsNullAndExpiresAtAfterOrderByIssuedAtDescIdDesc(userId, now);
    }

    @Override
    @Transactional
    public boolean revokeFamily(long userId, UUID familyId, LocalDateTime now) {
        return accounts.findLockedById(userId).isPresent() && repository.revokeFamily(userId, familyId, now) > 0;
    }

    @Override
    @Transactional
    public void revokeAll(long userId, LocalDateTime now) {
        accounts.findLockedById(userId).ifPresent(account -> repository.revokeAll(userId, now));
    }
}
