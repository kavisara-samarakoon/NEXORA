package com.nexora.api.auth;

import com.nexora.api.auth.session.RefreshSessionStore;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;

@Component
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final String BEARER_PREFIX = "Bearer ";

    private final JwtService jwtService;

    private final RefreshSessionStore sessions;

    public JwtAuthenticationFilter(JwtService jwtService, RefreshSessionStore sessions) {
        this.sessions = sessions;
        this.jwtService = jwtService;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        String authorization = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (authorization != null
                && authorization.startsWith(BEARER_PREFIX)
                && SecurityContextHolder.getContext().getAuthentication() == null) {
            String token = authorization.substring(BEARER_PREFIX.length()).trim();
            jwtService.validate(token)
                    .filter(access -> sessions.active(access.userId(), access.familyId(),
                            LocalDateTime.now(ZoneOffset.UTC)).isPresent())
                    .ifPresent(JwtAuthenticationFilter::authenticate);
        }

        filterChain.doFilter(request, response);
    }

    private static void authenticate(JwtService.Access access) {
        UsernamePasswordAuthenticationToken authentication =
                new UsernamePasswordAuthenticationToken(Long.toString(access.userId()), null, Collections.emptyList());
        authentication.setDetails(access.familyId());
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
    }
}
