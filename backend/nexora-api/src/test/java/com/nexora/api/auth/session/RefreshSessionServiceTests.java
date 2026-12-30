package com.nexora.api.auth.session;

import com.nexora.api.auth.AuthenticationFailedException;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertEquals;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;

class RefreshSessionServiceTests {

    @Test
    void expiredRefreshTokenCannotRotate() {
        RefreshSessionProperties properties = properties();
        RefreshTokenCodec codec = new RefreshTokenCodec(properties);
        InMemoryRefreshSessionStore store = new InMemoryRefreshSessionStore();
        Clock issuedClock = Clock.fixed(Instant.parse("2026-08-22T10:00:00Z"), ZoneOffset.UTC);
        RefreshSessionService issuingService =
                new RefreshSessionService(store, codec, properties, issuedClock);
        String token = issuingService.issue(1L).token();

        RefreshSessionService expiredService = new RefreshSessionService(
                store,
                codec,
                properties,
                Clock.offset(issuedClock, Duration.ofDays(8)));

        assertThrows(AuthenticationFailedException.class, () -> expiredService.rotate(token));
    }

    @Test
    void concurrentRotationAllowsOneExchangeThenRetiresTheReusedFamily() throws Exception {
        var properties = properties();
        var store = new InMemoryRefreshSessionStore();
        var service = new RefreshSessionService(store, new RefreshTokenCodec(properties), properties);
        var original = service.issue(7L);
        var separate = service.issue(7L);
        CyclicBarrier start = new CyclicBarrier(2);
        var workers = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            java.util.function.Supplier<String> attempt = () -> {
                try {
                    start.await(5, java.util.concurrent.TimeUnit.SECONDS);
                    return service.rotate(original.token()).token();
                } catch (AuthenticationFailedException rejected) {
                    return null;
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            };
            var first = CompletableFuture.supplyAsync(attempt, workers);
            var second = CompletableFuture.supplyAsync(attempt, workers);
            var results = java.util.stream.Stream.of(first.get(), second.get())
                    .filter(java.util.Objects::nonNull).toList();
            assertEquals(1, results.size());
            assertThrows(AuthenticationFailedException.class, () -> service.rotate(results.get(0)));
            assertEquals(separate.familyId(), service.rotate(separate.token()).familyId());
        } finally {
            workers.shutdownNow();
        }
    }

    private static RefreshSessionProperties properties() {
        return new RefreshSessionProperties(
                "unit-test-refresh-token-hash-secret-at-least-thirty-two-bytes",
                "nexora_refresh_token",
                7,
                false,
                "Lax",
                "/api/auth");
    }
}
