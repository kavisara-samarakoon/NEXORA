package com.nexora.api.users;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.function.Function;
import org.springframework.transaction.annotation.Transactional;
import com.nexora.api.auth.AuthenticationFailedException;

@Component
@Profile("dev")
public class JpaUserAccountStore implements UserAccountStore {

    @Override
    @Transactional
    public <T> T withLockedAccount(long id, Function<UserAccount, T> operation) {
        UserAccount account = repository.findLockedById(id)
                .filter(UserAccount::isActive)
                .orElseThrow(() -> new AuthenticationFailedException("Authentication is required"));
        return operation.apply(account);
    }

    private final UserAccountRepository repository;

    public JpaUserAccountStore(UserAccountRepository repository) {
        this.repository = repository;
    }

    @Override
    public UserAccount save(UserAccount user) {
        return repository.saveAndFlush(user);
    }

    @Override
    public Optional<UserAccount> findById(long id) {
        return repository.findById(id);
    }

    @Override
    public Optional<UserAccount> findByEmail(String email) {
        return repository.findByEmailIgnoreCase(email);
    }

    @Override
    public Optional<UserAccount> findByUsername(String username) {
        return repository.findByUsernameIgnoreCase(username);
    }

    @Override
    public boolean emailExists(String email) {
        return repository.existsByEmailIgnoreCase(email);
    }

    @Override
    public boolean usernameExists(String username) {
        return repository.existsByUsernameIgnoreCase(username);
    }

    @Override
    @Transactional
    public Optional<UserAccount> updateDisplayName(long id, String displayName) {
        return repository.findLockedById(id).map(user -> {
            user.updateDisplayName(displayName);
            return repository.saveAndFlush(user);
        });
    }
}
