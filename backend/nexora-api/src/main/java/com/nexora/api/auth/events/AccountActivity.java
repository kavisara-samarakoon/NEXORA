package com.nexora.api.auth.events;

import java.util.List;

public interface AccountActivity {
    List<AuthSecurityEventType> VISIBLE = List.of(
            AuthSecurityEventType.EMAIL_VERIFIED,
            AuthSecurityEventType.PASSWORD_CHANGED,
            AuthSecurityEventType.SESSION_REVOKED,
            AuthSecurityEventType.REGISTER_SUCCESS,
            AuthSecurityEventType.LOGIN_SUCCESS,
            AuthSecurityEventType.REFRESH_SUCCESS);

    List<AuthSecurityEvent> recentFor(long userId);
}
