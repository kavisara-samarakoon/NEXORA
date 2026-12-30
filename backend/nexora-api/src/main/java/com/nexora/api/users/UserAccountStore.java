package com.nexora.api.users;

import java.util.Optional;
import java.util.function.Function;

public interface UserAccountStore {

    <T> T withLockedAccount(long id, Function<UserAccount, T> operation);

    UserAccount save(UserAccount user);

    Optional<UserAccount> findById(long id);

    Optional<UserAccount> findByEmail(String email);

    Optional<UserAccount> findByUsername(String username);

    boolean emailExists(String email);

    boolean usernameExists(String username);

    Optional<UserAccount> updateDisplayName(long id, String displayName);
}
