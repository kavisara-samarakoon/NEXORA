package com.nexora.api;

import com.nexora.api.auth.events.AuthSecurityEvent;
import com.nexora.api.auth.events.AuthSecurityEventOutcome;
import com.nexora.api.auth.events.AuthSecurityEventStore;
import com.nexora.api.auth.events.AuthSecurityEventType;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "nexora.auth.abuse-controls.enabled=false")
@AutoConfigureMockMvc
class AuthApiEndpointTests {

    private static final String TRUSTED_ORIGIN = "http://localhost:3000";
    private static final String CSRF_HEADER = "X-NEXORA-CSRF";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private AuthSecurityEventStore securityEventStore;

    @Test
    void csrfEndpointReturnsTokenAndSetsReadableCookieWithoutCreatingARefreshSession() throws Exception {
        CsrfContext first = csrfContext();
        CsrfContext second = csrfContext();

        assertFalse(first.token().isBlank());
        assertNotEquals(first.token(), second.token());
        assertTrue(first.setCookie().startsWith("nexora_csrf_token="));
        assertTrue(first.setCookie().contains("Path=/api/auth"));
        assertTrue(first.setCookie().contains("Max-Age=7200"));
        assertTrue(first.setCookie().contains("SameSite=Lax"));
        assertFalse(first.setCookie().contains("HttpOnly"));
        assertFalse(first.setCookie().contains("Secure"));
        assertTrue(first.setCookie().contains(first.token()));
        assertFalse(first.setCookie().contains("nexora_refresh_token"));
    }

    @Test
    void csrfEndpointDoesNotRotateAnExistingRefreshSession() throws Exception {
        Cookie refreshCookie = refreshCookie(register(uniqueUser()));
        CsrfContext csrf = csrfContext(refreshCookie);

        mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tokenType").value("Bearer"));
    }

    @Test
    void registerReturnsTokenAndSafeUser() throws Exception {
        Credentials user = uniqueUser();

        CsrfContext csrf = csrfContext();
        MvcResult result = mockMvc.perform(authPost("/api/auth/register", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(registerJson(user)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.user.id").isNumber())
                .andExpect(jsonPath("$.user.email").value(user.email()))
                .andExpect(jsonPath("$.user.username").value(user.username()))
                .andExpect(jsonPath("$.user.displayName").value("NEXORA Tester"))
                .andExpect(jsonPath("$.user.passwordHash").doesNotExist())
                .andReturn();

        assertIssuedRefreshCookie(result);
    }

    @Test
    void duplicateEmailOrUsernameIsRejected() throws Exception {
        Credentials user = uniqueUser();
        register(user);
        CsrfContext csrf = csrfContext();

        mockMvc.perform(authPost("/api/auth/register", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(registerJson(new Credentials(user.email(), user.username() + "x", user.password()))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("account_conflict"))
                .andExpect(jsonPath("$.message").isNotEmpty())
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.path").value("/api/auth/register"))
                .andExpect(jsonPath("$.timestampUtc").isNotEmpty());

        mockMvc.perform(authPost("/api/auth/register", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(registerJson(new Credentials("other-" + user.email(), user.username(), user.password()))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("account_conflict"));
    }

    @Test
    void loginWorksWithEmailOrUsername() throws Exception {
        Credentials user = uniqueUser();
        register(user);
        CsrfContext csrf = csrfContext();

        MvcResult emailLogin = mockMvc.perform(authPost("/api/auth/login", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(user.email().toUpperCase(), user.password())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.user.email").value(user.email()))
                .andReturn();
        assertIssuedRefreshCookie(emailLogin);

        MvcResult usernameLogin = mockMvc.perform(authPost("/api/auth/login", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(user.username(), user.password())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.user.username").value(user.username()))
                .andReturn();
        assertIssuedRefreshCookie(usernameLogin);
    }

    @Test
    void loginRejectsInvalidPassword() throws Exception {
        Credentials user = uniqueUser();
        register(user);
        CsrfContext csrf = csrfContext();

        mockMvc.perform(authPost("/api/auth/login", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(user.email(), "definitely-wrong")))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("authentication_failed"));
    }

    @Test
    void authSecurityEventsRecordSafeRegisterLoginAndRefreshOutcomes() throws Exception {
        int eventCountBefore = securityEventStore.findAll().size();
        Credentials user = uniqueUser();
        MvcResult registered = register(user);
        long userId = objectMapper.readTree(registered.getResponse().getContentAsString())
                .path("user")
                .path("id")
                .asLong();
        CsrfContext csrf = csrfContext();

        mockMvc.perform(authPost("/api/auth/login", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(user.email(), user.password())))
                .andExpect(status().isOk());

        String failedIdentifier = "unrecorded-" + UUID.randomUUID() + "@example.com";
        mockMvc.perform(authPost("/api/auth/login", csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(failedIdentifier, "not-the-password")))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(authPost("/api/auth/refresh", csrf)
                        .cookie(refreshCookie(registered)))
                .andExpect(status().isOk());

        mockMvc.perform(authPost("/api/auth/refresh", csrf))
                .andExpect(status().isUnauthorized());

        List<AuthSecurityEvent> events = eventsSince(eventCountBefore);
        assertEquals(5, events.size());
        assertSafeEvent(events.get(0), AuthSecurityEventType.REGISTER_SUCCESS,
                AuthSecurityEventOutcome.SUCCESS, userId, null);
        assertSafeEvent(events.get(1), AuthSecurityEventType.LOGIN_SUCCESS,
                AuthSecurityEventOutcome.SUCCESS, userId, null);
        assertSafeEvent(events.get(2), AuthSecurityEventType.LOGIN_FAILURE,
                AuthSecurityEventOutcome.FAILURE, null, "invalid_credentials");
        assertSafeEvent(events.get(3), AuthSecurityEventType.REFRESH_SUCCESS,
                AuthSecurityEventOutcome.SUCCESS, userId, null);
        assertSafeEvent(events.get(4), AuthSecurityEventType.REFRESH_FAILURE,
                AuthSecurityEventOutcome.FAILURE, null, "invalid_refresh_session");
    }

    @Test
    void invalidRegisterPayloadRecordsSafeValidationFailure() throws Exception {
        int eventCountBefore = securityEventStore.findAll().size();

        mockMvc.perform(authPost("/api/auth/register", csrfContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("validation_failed"))
                .andExpect(jsonPath("$.message").isNotEmpty())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.path").value("/api/auth/register"))
                .andExpect(jsonPath("$.timestampUtc").isNotEmpty());

        List<AuthSecurityEvent> events = eventsSince(eventCountBefore);
        assertEquals(1, events.size());
        assertSafeEvent(events.get(0), AuthSecurityEventType.REGISTER_FAILURE,
                AuthSecurityEventOutcome.FAILURE, null, "validation_failed");
    }

    @Test
    void logoutRecordsRequestedAndCompletedWithoutAClientCredential() throws Exception {
        Cookie refreshCookie = refreshCookie(register(uniqueUser()));
        int eventCountBefore = securityEventStore.findAll().size();

        mockMvc.perform(authPost("/api/auth/logout", csrfContext()).cookie(refreshCookie))
                .andExpect(status().isNoContent());

        List<AuthSecurityEvent> events = eventsSince(eventCountBefore);
        assertEquals(2, events.size());
        assertSafeEvent(events.get(0), AuthSecurityEventType.LOGOUT_REQUESTED,
                AuthSecurityEventOutcome.SUCCESS, null, "logout_requested");
        assertSafeEvent(events.get(1), AuthSecurityEventType.LOGOUT_COMPLETED,
                AuthSecurityEventOutcome.SUCCESS, null, "logout_completed");
    }

    @Test
    void csrfAndOriginRejectionsRecordOnlySafeReasonCodes() throws Exception {
        CsrfContext csrf = csrfContext();
        int eventCountBefore = securityEventStore.findAll().size();

        expectCsrfFailure(authPostFromOrigin("/api/auth/login", csrf, "https://attacker.example")
                .contentType(MediaType.APPLICATION_JSON)
                .content(loginJson("not-recorded@example.com", "not-recorded-password")));
        expectTrustedCsrfFailure(postWithoutCsrfHeader("/api/auth/login", csrf)
                .contentType(MediaType.APPLICATION_JSON)
                .content(loginJson("also-not-recorded@example.com", "also-not-recorded-password")));

        List<AuthSecurityEvent> events = eventsSince(eventCountBefore);
        assertEquals(2, events.size());
        assertSafeEvent(events.get(0), AuthSecurityEventType.CSRF_ORIGIN_FAILURE,
                AuthSecurityEventOutcome.REJECTED, null, "origin_failed");
        assertSafeEvent(events.get(1), AuthSecurityEventType.CSRF_ORIGIN_FAILURE,
                AuthSecurityEventOutcome.REJECTED, null, "csrf_failed");
    }

    @Test
    void meRequiresTokenAndReturnsAuthenticatedUser() throws Exception {
        mockMvc.perform(get("/api/auth/me?clientDetail=not-returned"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("authentication_required"))
                .andExpect(jsonPath("$.message").value("A valid Bearer token is required"))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.path").value("/api/auth/me"))
                .andExpect(jsonPath("$.timestampUtc").isNotEmpty());

        Credentials user = uniqueUser();
        String token = objectMapper.readTree(register(user).getResponse().getContentAsString())
                .path("token")
                .stringValue();

        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value(user.email()))
                .andExpect(jsonPath("$.username").value(user.username()))
                .andExpect(jsonPath("$.passwordHash").doesNotExist());
    }

    @Test
    void securityOverviewExcludesOtherUsersAndPrivateSessionData() throws Exception {
        mockMvc.perform(get("/api/me/security")).andExpect(status().isUnauthorized());
        Credentials owner = uniqueUser();
        MvcResult registration = register(owner);
        String token = objectMapper.readTree(registration.getResponse().getContentAsString())
                .path("token").stringValue();
        register(uniqueUser());
        mockMvc.perform(authPost("/api/auth/refresh", csrfContext()).cookie(refreshCookie(registration)))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/me/security").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.username").value(owner.username()))
                .andExpect(jsonPath("$.activeSessions").value(1))
                .andExpect(jsonPath("$.events.length()").value(2))
                .andExpect(jsonPath("$.events[0].type").value("REFRESH_SUCCESS"))
                .andExpect(jsonPath("$.events[0].occurredAt").isString())
                .andExpect(jsonPath("$.events[1].type").value("REGISTER_SUCCESS"))
                .andExpect(jsonPath("$.events[0].userId").doesNotExist())
                .andExpect(jsonPath("$.events[0].reasonCode").doesNotExist())
                .andExpect(jsonPath("$.tokenHash").doesNotExist())
                .andExpect(jsonPath("$.email").doesNotExist());
    }

    @Test
    void validRefreshCookieRotatesSessionAndReturnsFreshAuthResponse() throws Exception {
        Credentials user = uniqueUser();
        MvcResult registered = register(user);
        Cookie originalCookie = refreshCookie(registered);
        CsrfContext csrf = csrfContext();
        String originalAccessToken = objectMapper.readTree(registered.getResponse().getContentAsString())
                .path("token")
                .stringValue();

        MvcResult refreshed = mockMvc.perform(authPost("/api/auth/refresh", csrf)
                        .cookie(originalCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.user.email").value(user.email()))
                .andExpect(jsonPath("$.user.username").value(user.username()))
                .andExpect(jsonPath("$.user.passwordHash").doesNotExist())
                .andReturn();

        Cookie successorCookie = refreshCookie(refreshed);
        assertIssuedRefreshCookie(refreshed);
        assertNotEquals(originalCookie.getValue(), successorCookie.getValue());

        String refreshedAccessToken = objectMapper.readTree(refreshed.getResponse().getContentAsString())
                .path("token")
                .stringValue();
        assertNotEquals(originalAccessToken, refreshedAccessToken);
        mockMvc.perform(get("/api/auth/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + refreshedAccessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value(user.email()));
    }

    @Test
    void rotatedRefreshCookieCannotBeReused() throws Exception {
        Cookie originalCookie = refreshCookie(register(uniqueUser()));
        CsrfContext csrf = csrfContext();

        mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(originalCookie))
                .andExpect(status().isOk());

        mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(originalCookie))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("authentication_failed"));
    }

    @Test
    void refreshRequiresCookie() throws Exception {
        mockMvc.perform(authPost("/api/auth/refresh", csrfContext()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("authentication_failed"));
    }

    @Test
    void logoutRevokesSessionClearsCookieAndIsIdempotent() throws Exception {
        Cookie refreshCookie = refreshCookie(register(uniqueUser()));
        CsrfContext csrf = csrfContext();

        MvcResult logout = mockMvc.perform(authPost("/api/auth/logout", csrf)
                        .cookie(refreshCookie))
                .andExpect(status().isNoContent())
                .andReturn();
        assertClearedRefreshCookie(logout);

        mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("authentication_failed"));

        MvcResult repeatedLogout = mockMvc.perform(authPost("/api/auth/logout", csrf))
                .andExpect(status().isNoContent())
                .andReturn();
        assertClearedRefreshCookie(repeatedLogout);
    }

    @Test
    void authPostRoutesRejectMissingCsrfHeader() throws Exception {
        Credentials user = uniqueUser();
        Cookie refresh = refreshCookie(register(user));
        CsrfContext csrf = csrfContext();

        expectTrustedCsrfFailure(postWithoutCsrfHeader("/api/auth/register", csrf)
                .contentType(MediaType.APPLICATION_JSON)
                .content(registerJson(uniqueUser())));
        expectTrustedCsrfFailure(postWithoutCsrfHeader("/api/auth/login", csrf)
                .contentType(MediaType.APPLICATION_JSON)
                .content(loginJson(user.email(), user.password())));
        expectTrustedCsrfFailure(postWithoutCsrfHeader("/api/auth/refresh", csrf).cookie(refresh));
        expectTrustedCsrfFailure(postWithoutCsrfHeader("/api/auth/logout", csrf).cookie(refresh));
    }

    @Test
    void authPostRoutesRejectMismatchedCsrfHeaderAndCookie() throws Exception {
        Credentials user = uniqueUser();
        Cookie refresh = refreshCookie(register(user));
        CsrfContext csrf = csrfContext();

        expectTrustedCsrfFailure(postWithMismatchedCsrf("/api/auth/register", csrf)
                .contentType(MediaType.APPLICATION_JSON)
                .content(registerJson(uniqueUser())));
        expectTrustedCsrfFailure(postWithMismatchedCsrf("/api/auth/login", csrf)
                .contentType(MediaType.APPLICATION_JSON)
                .content(loginJson(user.email(), user.password())));
        expectTrustedCsrfFailure(postWithMismatchedCsrf("/api/auth/refresh", csrf).cookie(refresh));
        expectTrustedCsrfFailure(postWithMismatchedCsrf("/api/auth/logout", csrf).cookie(refresh));
    }

    @Test
    void authPostRoutesRejectUntrustedOrigin() throws Exception {
        Credentials user = uniqueUser();
        Cookie refresh = refreshCookie(register(user));
        CsrfContext csrf = csrfContext();

        expectCsrfFailure(authPostFromOrigin("/api/auth/register", csrf, "https://attacker.example")
                .contentType(MediaType.APPLICATION_JSON)
                .content(registerJson(uniqueUser())));
        expectCsrfFailure(authPostFromOrigin("/api/auth/login", csrf, "https://attacker.example")
                .contentType(MediaType.APPLICATION_JSON)
                .content(loginJson(user.email(), user.password())));
        expectCsrfFailure(authPostFromOrigin("/api/auth/refresh", csrf, "https://attacker.example")
                .cookie(refresh));
        expectCsrfFailure(authPostFromOrigin("/api/auth/logout", csrf, "https://attacker.example")
                .cookie(refresh));
    }

    @Test
    void trustedRefererAndNoOriginRequestsWorkWithValidCsrf() throws Exception {
        Credentials refererUser = uniqueUser();
        CsrfContext csrf = csrfContext();

        mockMvc.perform(post("/api/auth/register")
                        .header(HttpHeaders.REFERER, TRUSTED_ORIGIN + "/register")
                        .header(CSRF_HEADER, csrf.token())
                        .cookie(csrf.cookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(registerJson(refererUser)))
                .andExpect(status().isCreated());

        Credentials noOriginUser = uniqueUser();
        mockMvc.perform(post("/api/auth/register")
                        .header(CSRF_HEADER, csrf.token())
                        .cookie(csrf.cookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(registerJson(noOriginUser)))
                .andExpect(status().isCreated());
    }

    @Test
    void healthRemainsPublicWithoutAuthentication() throws Exception {
        mockMvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.service").value("NEXORA API"));
    }

    @Test
    void operationalFeaturesAreOffAndLifecycleRoutesFailClosed() throws Exception {
        mockMvc.perform(get("/api/auth/capabilities")).andExpect(status().isOk())
                .andExpect(jsonPath("$.alertEmail").value(false))
                .andExpect(jsonPath("$.verification").value(false))
                .andExpect(jsonPath("$.recovery").value(false))
                .andExpect(jsonPath("$.scheduledRefresh").value(false));
        mockMvc.perform(get("/api/health/ready")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"));
        var csrf = csrfContext();
        var owner = uniqueUser();
        var token = bearer(register(owner));
        String path = "/api/auth/recovery/request";
        String body = objectMapper.writeValueAsString(java.util.Map.of("email", owner.email()));
        expectTrustedCsrfFailure(postWithoutCsrfHeader(path, csrf)
                .contentType(MediaType.APPLICATION_JSON).content(body));
        for (String address : List.of(owner.email(), uniqueUser().email())) {
            var response = mockMvc.perform(authPost(path, csrf).contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(java.util.Map.of("email", address))))
                    .andExpect(status().isServiceUnavailable()).andReturn();
            assertTrue(response.getResponse().getContentAsString().isEmpty());
        }
        mockMvc.perform(authPost("/api/auth/verification/request", csrf))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(authPost("/api/auth/verification/request", csrf).header("Authorization", token))
                .andExpect(status().isServiceUnavailable());
        mockMvc.perform(get("/api/me/security").header("Authorization", token))
                .andExpect(jsonPath("$.emailVerified").value(false));
        var response = mockMvc.perform(authPost("/api/auth/recovery/confirm", csrf)
                        .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(
                                java.util.Map.of("code", "x".repeat(43), "newPassword", "example-password"))))
                .andExpect(status().isServiceUnavailable()).andReturn();
        assertTrue(response.getResponse().getContentAsString().isEmpty());
    }

    private String bearer(MvcResult response) throws Exception {
        return "Bearer " + objectMapper.readTree(response.getResponse().getContentAsString()).path("token").stringValue();
    }

    private MvcResult signInAgain(Credentials user) throws Exception {
        return mockMvc.perform(authPost("/api/auth/login", csrfContext()).contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(user.email(), user.password())))
                .andExpect(status().isOk()).andReturn();
    }

    @Test
    void sessionRevocationIsPrivateAndFollowsTheRotatedSession() throws Exception {
        Credentials owner = uniqueUser();
        var first = register(owner);
        var second = signInAgain(owner);
        var other = register(uniqueUser());
        var csrf = csrfContext();
        var overview = mockMvc.perform(get("/api/me/security").header("Authorization", bearer(first)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeSessions").value(2))
                .andExpect(jsonPath("$.sessions[0].current").value(true))
                .andExpect(jsonPath("$.sessions[1].current").value(false))
                .andExpect(jsonPath("$.sessions[1].tokenHash").doesNotExist())
                .andExpect(jsonPath("$.sessions[1].userId").doesNotExist())
                .andReturn();
        var target = objectMapper.readTree(overview.getResponse().getContentAsString()).path("sessions").get(1);
        String body = objectMapper.writeValueAsString(java.util.Map.of("sessionId", target.path("sessionId").stringValue()));
        String path = "/api/auth/sessions/revoke";
        expectTrustedCsrfFailure(postWithoutCsrfHeader(path, csrf).header("Authorization", bearer(first))
                .contentType(MediaType.APPLICATION_JSON).content(body));
        mockMvc.perform(authPost(path, csrf).header("Authorization", bearer(other))
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
        var rotated = mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie(second)))
                .andExpect(status().isOk()).andReturn();
        mockMvc.perform(authPost(path, csrf).header("Authorization", bearer(first))
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
        for (var ended : List.of(second, rotated)) {
            mockMvc.perform(get("/api/auth/me").header("Authorization", bearer(ended)))
                    .andExpect(status().isUnauthorized());
        }
        mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie(rotated)))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/me/security").header("Authorization", bearer(first)))
                .andExpect(jsonPath("$.activeSessions").value(1))
                .andExpect(jsonPath("$.events[0].type").value("SESSION_REVOKED"));
    }

    @Test
    void passwordChangeRequiresProofAndRevokesEverySession() throws Exception {
        Credentials owner = uniqueUser();
        var first = register(owner);
        var second = signInAgain(owner);
        String path = "/api/auth/password";
        String body = objectMapper.writeValueAsString(java.util.Map.of(
                "currentPassword", owner.password(), "newPassword", "different-password"));
        var csrf = csrfContext();
        expectTrustedCsrfFailure(postWithoutCsrfHeader(path, csrf).header("Authorization", bearer(first))
                .contentType(MediaType.APPLICATION_JSON).content(body));
        mockMvc.perform(authPost(path, csrf).header("Authorization", bearer(first))
                .contentType(MediaType.APPLICATION_JSON).content(body.replace(owner.password(), "wrong")))
                .andExpect(status().isBadRequest());
        var changed = mockMvc.perform(authPost(path, csrf).header("Authorization", bearer(first))
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNoContent()).andReturn();
        assertClearedRefreshCookie(changed);
        for (var ended : List.of(first, second)) {
            mockMvc.perform(get("/api/auth/me").header("Authorization", bearer(ended)))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie(ended)))
                    .andExpect(status().isUnauthorized());
        }
        mockMvc.perform(authPost("/api/auth/login", csrf).contentType(MediaType.APPLICATION_JSON)
                .content(loginJson(owner.email(), owner.password()))).andExpect(status().isUnauthorized());
        mockMvc.perform(authPost("/api/auth/login", csrf).contentType(MediaType.APPLICATION_JSON)
                .content(loginJson(owner.email(), "different-password"))).andExpect(status().isOk());
    }

    @Test
    void replayAndLogoutInvalidateAccessImmediately() throws Exception {
        var csrf = csrfContext();
        for (String operation : List.of("refresh", "logout")) {
            var initial = register(uniqueUser());
            var rotated = mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie(initial)))
                    .andExpect(status().isOk()).andReturn();
            mockMvc.perform(authPost("/api/auth/" + operation, csrf).cookie(refreshCookie(initial)))
                    .andExpect(status().is(operation.equals("refresh") ? 401 : 204));
            mockMvc.perform(get("/api/auth/me").header("Authorization", bearer(rotated)))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(authPost("/api/auth/refresh", csrf).cookie(refreshCookie(rotated)))
                    .andExpect(status().isUnauthorized());
        }
    }

    private MvcResult register(Credentials user) throws Exception {
        return mockMvc.perform(authPost("/api/auth/register", csrfContext())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(registerJson(user)))
                .andExpect(status().isCreated())
                .andReturn();
    }

    private CsrfContext csrfContext(Cookie... existingCookies) throws Exception {
        MockHttpServletRequestBuilder request = get("/api/auth/csrf")
                .header(HttpHeaders.ORIGIN, TRUSTED_ORIGIN);
        if (existingCookies.length > 0) {
            request.cookie(existingCookies);
        }
        MvcResult result = mockMvc.perform(request)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.csrfToken").isNotEmpty())
                .andReturn();
        String token = objectMapper.readTree(result.getResponse().getContentAsString())
                .path("csrfToken")
                .stringValue();
        String setCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        return new CsrfContext(token, cookieFromSetCookie(setCookie), setCookie);
    }

    private static MockHttpServletRequestBuilder authPost(String path, CsrfContext csrf) {
        return authPostFromOrigin(path, csrf, TRUSTED_ORIGIN);
    }

    private static MockHttpServletRequestBuilder authPostFromOrigin(
            String path,
            CsrfContext csrf,
            String origin) {
        return post(path)
                .header(HttpHeaders.ORIGIN, origin)
                .header(CSRF_HEADER, csrf.token())
                .cookie(csrf.cookie());
    }

    private static MockHttpServletRequestBuilder postWithoutCsrfHeader(String path, CsrfContext csrf) {
        return post(path)
                .header(HttpHeaders.ORIGIN, TRUSTED_ORIGIN)
                .cookie(csrf.cookie());
    }

    private static MockHttpServletRequestBuilder postWithMismatchedCsrf(String path, CsrfContext csrf) {
        return post(path)
                .header(HttpHeaders.ORIGIN, TRUSTED_ORIGIN)
                .header(CSRF_HEADER, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
                .cookie(csrf.cookie());
    }

    private void expectCsrfFailure(MockHttpServletRequestBuilder request) throws Exception {
        mockMvc.perform(request)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("csrf_failed"))
                .andExpect(jsonPath("$.message")
                        .value("The authentication request could not be verified"))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.path").isNotEmpty())
                .andExpect(jsonPath("$.timestampUtc").isNotEmpty());
    }

    private void expectTrustedCsrfFailure(MockHttpServletRequestBuilder request) throws Exception {
        mockMvc.perform(request)
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, TRUSTED_ORIGIN))
                .andExpect(jsonPath("$.error").value("csrf_failed"))
                .andExpect(jsonPath("$.message")
                        .value("The authentication request could not be verified"))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.path").isNotEmpty())
                .andExpect(jsonPath("$.timestampUtc").isNotEmpty());
    }

    private List<AuthSecurityEvent> eventsSince(int previousCount) {
        List<AuthSecurityEvent> allEvents = securityEventStore.findAll();
        return List.copyOf(allEvents.subList(previousCount, allEvents.size()));
    }

    private static void assertSafeEvent(
            AuthSecurityEvent event,
            AuthSecurityEventType type,
            AuthSecurityEventOutcome outcome,
            Long userId,
            String reasonCode) {
        assertEquals(type, event.getEventType());
        assertEquals(outcome, event.getOutcome());
        assertEquals(userId, event.getUserId());
        if (reasonCode == null) {
            assertNull(event.getReasonCode());
        } else {
            assertEquals(reasonCode, event.getReasonCode());
        }
        assertEquals("auth", event.getSource());
        assertNotNull(event.getOccurredAt());
        assertNotNull(event.getCreatedAt());
    }

    private static Credentials uniqueUser() {
        String suffix = UUID.randomUUID().toString().replace("-", "");
        return new Credentials("tester-" + suffix + "@example.com", "tester_" + suffix, "strong-password-123");
    }

    private static String registerJson(Credentials user) {
        return """
                {
                  "email": "%s",
                  "username": "%s",
                  "displayName": "NEXORA Tester",
                  "password": "%s"
                }
                """.formatted(user.email(), user.username(), user.password());
    }

    private static String loginJson(String identifier, String password) {
        return """
                {
                  "emailOrUsername": "%s",
                  "password": "%s"
                }
                """.formatted(identifier, password);
    }

    private static Cookie refreshCookie(MvcResult result) {
        String setCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        return cookieFromSetCookie(setCookie);
    }

    private static Cookie cookieFromSetCookie(String setCookie) {
        String[] nameAndValue = setCookie.split(";", 2)[0].split("=", 2);
        return new Cookie(nameAndValue[0], nameAndValue.length == 2 ? nameAndValue[1] : "");
    }

    private static void assertIssuedRefreshCookie(MvcResult result) {
        String setCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        assertTrue(setCookie.startsWith("nexora_refresh_token="));
        assertTrue(setCookie.contains("Path=/api/auth"));
        assertTrue(setCookie.contains("Max-Age=604800"));
        assertTrue(setCookie.contains("HttpOnly"));
        assertTrue(setCookie.contains("SameSite=Lax"));
        assertFalse(setCookie.contains("Secure"));
        assertFalse(refreshCookie(result).getValue().isBlank());
    }

    private static void assertClearedRefreshCookie(MvcResult result) {
        String setCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(setCookie);
        assertTrue(setCookie.startsWith("nexora_refresh_token="));
        assertTrue(setCookie.contains("Path=/api/auth"));
        assertTrue(setCookie.contains("Max-Age=0"));
        assertTrue(setCookie.contains("HttpOnly"));
        assertTrue(setCookie.contains("SameSite=Lax"));
    }

    private record Credentials(String email, String username, String password) {
    }

    private record CsrfContext(String token, Cookie cookie, String setCookie) {
    }
}
