package com.nexora.api.auth;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record RegisterRequest(
        @NotBlank @Email @Size(max = 320) String email,
        @NotBlank @Size(min = 3, max = 50) String username,
        @NotBlank @Size(max = 100) String displayName,
        @NotBlank @Size(min = 8, max = 72) String password) {
    public RegisterRequest {
        if (username != null) username = username.trim();
        if (displayName != null) displayName = displayName.trim();
    }

    @Override public String toString() { return "RegisterRequest[redacted]"; }
}
