package com.nexora.api.auth;

import com.nexora.api.users.UserAccount;
import com.nexora.api.auth.session.RefreshSessionService;
import com.nexora.api.auth.session.RefreshSessionStore;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import com.nexora.api.users.UserAccountConflictException;
import com.nexora.api.users.UserAccountStore;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

@Service
public class AuthService {

    private static final int BCRYPT_MAX_PASSWORD_BYTES = 72;

    private final UserAccountStore userAccountStore;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    private final RefreshSessionService refresh;
    private final RefreshSessionStore sessions;
    private final ObjectProvider<AccountChallenges> challenges;

    public AuthService(
            UserAccountStore userAccountStore,
            PasswordEncoder passwordEncoder,
            JwtService jwtService, RefreshSessionService refresh,
            RefreshSessionStore sessions, ObjectProvider<AccountChallenges> challenges) {
        this.sessions = sessions;
        this.refresh = refresh;
        this.challenges = challenges;
        this.userAccountStore = userAccountStore;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    public SignIn register(RegisterRequest request) {
        String email = request.email().trim().toLowerCase(Locale.ROOT);
        String username = request.username().trim();
        String displayName = request.displayName().trim();
        validatePasswordByteLength(request.password());

        if (userAccountStore.emailExists(email)) {
            throw new UserAccountConflictException("Email is already registered");
        }
        if (userAccountStore.usernameExists(username)) {
            throw new UserAccountConflictException("Username is already registered");
        }

        try {
            UserAccount savedUser = userAccountStore.save(new UserAccount(
                    email,
                    username,
                    passwordEncoder.encode(request.password()),
                    displayName
            ));
            return signIn(savedUser);
        } catch (DataIntegrityViolationException exception) {
            throw new UserAccountConflictException("Email or username is already registered");
        }
    }

    public SignIn login(LoginRequest request) {
        String identifier = request.emailOrUsername().trim();
        if (request.password().getBytes(StandardCharsets.UTF_8).length > BCRYPT_MAX_PASSWORD_BYTES) {
            throw invalidCredentials();
        }
        UserAccount user = userAccountStore.findByEmail(identifier.toLowerCase(Locale.ROOT))
                .or(() -> userAccountStore.findByUsername(identifier))
                .filter(UserAccount::isActive)
                .orElseThrow(AuthService::invalidCredentials);

        return userAccountStore.withLockedAccount(user.getId(), locked -> {
            if (!passwordEncoder.matches(request.password(), locked.getPasswordHash())) {
                throw invalidCredentials();
            }
            return signIn(locked);
        });
    }

    public AuthUserResponse currentUser(long userId) {
        return userAccountStore.findById(userId)
                .filter(UserAccount::isActive)
                .map(AuthUserResponse::from)
                .orElseThrow(() -> new AuthenticationFailedException("Authentication is required"));
    }

    public AuthUserResponse updateDisplayName(long userId, UpdateProfileRequest request) {
        String displayName = request.displayName().trim();
        return userAccountStore.findById(userId)
                .filter(UserAccount::isActive)
                .flatMap(user -> userAccountStore.updateDisplayName(user.getId(), displayName))
                .map(AuthUserResponse::from)
                .orElseThrow(() -> new AuthenticationFailedException("Authentication is required"));
    }

    public AuthResponse refreshAccessToken(long userId, UUID familyId) {
        return userAccountStore.findById(userId)
                .filter(UserAccount::isActive)
                .map(user -> authenticated(user, familyId))
                .orElseThrow(() -> new AuthenticationFailedException(
                        "Refresh session is invalid or expired"));
    }

    record SignIn(AuthResponse response, String cookieToken) {
        @Override public String toString() { return "SignIn[redacted]"; }
    }

    private SignIn signIn(UserAccount user) {
        var issued = refresh.issue(user.getId());
        return new SignIn(authenticated(user, issued.familyId()), issued.token());
    }

    public void changePassword(long userId, UUID familyId, ChangePasswordRequest request) {
        validatePasswordByteLength(request.currentPassword());
        validatePasswordByteLength(request.newPassword());
        userAccountStore.withLockedAccount(userId, account -> {
            if (sessions.active(userId, familyId, LocalDateTime.now(ZoneOffset.UTC)).isEmpty()) {
                throw new AuthenticationFailedException("Session expired");
            }
            if (!passwordEncoder.matches(request.currentPassword(), account.getPasswordHash())
                    || request.currentPassword().equals(request.newPassword())) {
                throw new IllegalArgumentException("Check your current password and choose a different new password");
            }
            String encoded = passwordEncoder.encode(request.newPassword());
            challenges.ifAvailable(service -> service.invalidate(userId));
            sessions.revokeAll(userId, LocalDateTime.now(ZoneOffset.UTC));
            account.changePasswordHash(encoded);
            return null;
        });
    }

    private AuthResponse authenticated(UserAccount user, UUID familyId) {
        return new AuthResponse(jwtService.generateToken(user, familyId), "Bearer", AuthUserResponse.from(user));
    }

    private static AuthenticationFailedException invalidCredentials() {
        return new AuthenticationFailedException("Invalid email, username, or password");
    }

    static void validatePasswordByteLength(String password) {
        if (password.getBytes(StandardCharsets.UTF_8).length > BCRYPT_MAX_PASSWORD_BYTES) {
            throw new IllegalArgumentException("Password must not exceed 72 UTF-8 bytes");
        }
    }
}
