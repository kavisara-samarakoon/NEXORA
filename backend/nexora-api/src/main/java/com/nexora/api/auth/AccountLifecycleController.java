package com.nexora.api.auth;

import com.nexora.api.auth.AccountChallenges.Purpose;
import com.nexora.api.auth.csrf.AuthBrowserRequestGuard;
import com.nexora.api.auth.session.RefreshTokenCodec;
import com.nexora.api.config.OperationalLimits;
import com.nexora.api.config.OperationalPolicy;
import com.nexora.api.notifications.MailGateway;
import com.nexora.api.observability.RequestCorrelationFilter;
import com.nexora.api.notifications.NotificationProperties;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.Locale;
import java.util.concurrent.*;

@RestController
@RequestMapping("/api/auth")
public class AccountLifecycleController {
    private static final Logger LOG = LoggerFactory.getLogger(AccountLifecycleController.class);
    private final OperationalPolicy policy;
    private final AuthBrowserRequestGuard guard;
    private final AuthenticatedUserIdResolver users;
    private final AuthService auth;
    private final ObjectProvider<AccountChallenges> challenges;
    private final ObjectProvider<OperationalLimits> limits;
    private final ObjectProvider<MailGateway> mail;
    private final NotificationProperties notifications;
    private final RefreshTokenCodec tokens;
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 2, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(24), new ThreadPoolExecutor.AbortPolicy());

    public AccountLifecycleController(OperationalPolicy policy, AuthBrowserRequestGuard guard,
            AuthenticatedUserIdResolver users, AuthService auth, ObjectProvider<AccountChallenges> challenges,
            ObjectProvider<OperationalLimits> limits, ObjectProvider<MailGateway> mail,
            NotificationProperties notifications, RefreshTokenCodec tokens) {
        this.policy = policy;
        this.guard = guard;
        this.users = users;
        this.auth = auth;
        this.challenges = challenges;
        this.limits = limits;
        this.mail = mail;
        this.notifications = notifications;
        this.tokens = tokens;
    }

    public record Capabilities(boolean verification, boolean recovery, boolean alertEmail, boolean scheduledRefresh) {}
    public record Recovery(@NotBlank @Email @Size(max = 320) String email) {
        @Override public String toString() { return "Recovery[redacted]"; }
    }
    public record Code(@NotBlank @Size(max = 43) String code) {
        @Override public String toString() { return "Code[redacted]"; }
    }
    public record Reset(@NotBlank @Size(max = 43) String code, @NotBlank @Size(min = 8, max = 72) String newPassword) {
        @Override public String toString() { return "Reset[redacted]"; }
    }

    @GetMapping("/capabilities")
    public ResponseEntity<Capabilities> capabilities() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new Capabilities(policy.lifecycle(), policy.lifecycle(), policy.alerts(), policy.scheduled()));
    }

    @PostMapping("/recovery/request")
    public ResponseEntity<Void> requestReset(HttpServletRequest request, @RequestBody @Valid Recovery body) {
        guard.validate(request);
        return issue(request, body.email(), Purpose.RESET_PASSWORD);
    }

    @PostMapping("/verification/request")
    public ResponseEntity<Void> requestVerification(HttpServletRequest request, Authentication authentication) {
        guard.validate(request);
        return issue(request, auth.currentUser(users.resolve(authentication)).email(), Purpose.VERIFY_EMAIL);
    }

    private ResponseEntity<Void> issue(HttpServletRequest request, String email, Purpose purpose) {
        if (!policy.lifecycle()) return unavailable();
        if (!allowed(request, "request")) return limited();
        String key = tokens.accountDigest(purpose.name(), email.trim().toLowerCase(Locale.ROOT));
        if (limits.getObject().take("recipient:" + key, 3, 900)) {
            String correlation = MDC.get(RequestCorrelationFilter.MDC_KEY);
            try {
                worker.execute(() -> {
                    try {
                        if (correlation != null) MDC.put(RequestCorrelationFilter.MDC_KEY, correlation);
                        challenges.getObject().request(email, purpose, this::send);
                    } catch (RuntimeException failure) {
                        LOG.warn("Account mail unavailable purpose={} type={}", purpose, failure.getClass().getSimpleName());
                    } finally {
                        MDC.remove(RequestCorrelationFilter.MDC_KEY);
                    }
                });
            } catch (RejectedExecutionException busy) {
                LOG.warn("Account mail queue saturated");
                return unavailable();
            }
        }
        // Unknown, inactive, already verified and recipient-throttled accounts look identical.
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).build();
    }

    private void send(String email, Purpose purpose, String token) {
        String operation = purpose == Purpose.RESET_PASSWORD ? "reset your password" : "verify your email";
        mail.getObject().send(email, notifications.getEmail().getFrom(), "NEXORA account code",
                "Enter this code in NEXORA to " + operation + ". It expires in 15 minutes.\n\n"
                        + token + "\n\nIf you did not request this, ignore this email. Never share this code.");
    }

    @PostMapping("/recovery/confirm")
    public ResponseEntity<Void> reset(HttpServletRequest request, @RequestBody @Valid Reset body) {
        guard.validate(request);
        return consume(request, body.code(), Purpose.RESET_PASSWORD, body.newPassword(), null);
    }

    @PostMapping("/verification/confirm")
    public ResponseEntity<Void> verify(HttpServletRequest request, Authentication authentication,
                                        @RequestBody @Valid Code body) {
        guard.validate(request);
        return consume(request, body.code(), Purpose.VERIFY_EMAIL, null, users.resolve(authentication));
    }

    private ResponseEntity<Void> consume(HttpServletRequest request, String code, Purpose purpose,
                                         String password, Long owner) {
        if (!policy.lifecycle()) return unavailable();
        if (!allowed(request, "confirm")) return limited();
        if (!challenges.getObject().consume(code, purpose, password, owner)) {
            throw new IllegalArgumentException("The code is invalid or expired");
        }
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private boolean allowed(HttpServletRequest request, String action) {
        String digest = tokens.accountDigest(action, request.getRemoteAddr());
        return limits.getObject().take("client:" + digest, 15, 60);
    }

    private static ResponseEntity<Void> unavailable() {
        return ResponseEntity.status(503).cacheControl(CacheControl.noStore()).build();
    }

    private static ResponseEntity<Void> limited() {
        return ResponseEntity.status(429).header("Retry-After", "60").cacheControl(CacheControl.noStore()).build();
    }

    @PreDestroy
    void stop() {
        worker.shutdown();
        try {
            if (!worker.awaitTermination(20, TimeUnit.SECONDS)) worker.shutdownNow();
        } catch (InterruptedException interrupted) {
            worker.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }
}
