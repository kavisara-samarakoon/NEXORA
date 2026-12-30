package com.nexora.api.config;

import com.nexora.api.notifications.MailGateway;
import com.nexora.api.notifications.NotificationProperties;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

@Component
public final class OperationalPolicy {
    private final boolean alerts;
    private final boolean lifecycle;
    private final boolean scheduled;
    private final int attempts;
    private final int batch;
    private final int retentionDays;
    private final boolean cleanup;

    public OperationalPolicy(Environment env, NotificationProperties notifications,
                             ObjectProvider<MailGateway> gateway, ObjectProvider<JavaMailSender> mail) {
        boolean database = env.acceptsProfiles(Profiles.of("dev"));
        boolean hosted = env.acceptsProfiles(Profiles.of("production", "prod", "hosted-demo"));
        alerts = flag(env, "nexora.operations.delivery-enabled");
        lifecycle = flag(env, "nexora.operations.lifecycle-enabled");
        scheduled = flag(env, "nexora.wishlist.price-refresh.enabled");
        cleanup = flag(env, "nexora.operations.cleanup-enabled");
        attempts = bounded(env, "nexora.operations.max-attempts", 3, 1, 5);
        batch = bounded(env, "nexora.operations.batch-size", 5, 1, 10);
        retentionDays = bounded(env, "nexora.operations.retention-days", 90, 30, 3650);
        bounded(env, "nexora.operations.worker-delay-ms", 30000, 5000, 3600000);
        if (hosted && (!flag(env, "nexora.auth.abuse-controls.enabled")
                || !flag(env, "nexora.sentinel.ai.safety.rate-limit-enabled"))) {
            throw new IllegalStateException("Hosted abuse protection required");
        }
        if ((alerts || lifecycle || scheduled || cleanup) && !database) {
            throw new IllegalStateException("Operational jobs require PostgreSQL");
        }
        if (scheduled) {
            bounded(env, "nexora.wishlist.price-refresh.fixed-delay-ms", 3600000, 60000, 86400000);
            if (!flag(env, "nexora.external-deals.enabled")
                    || !flag(env, "nexora.wishlist.price-refresh.cheapshark.match-store")
                    || !("cheapshark".equals(env.getProperty("nexora.wishlist.price-refresh.provider"))
                    || flag(env, "nexora.wishlist.price-refresh.cheapshark.enabled"))) {
                throw new IllegalStateException("Scheduled prices require an enabled store-matched provider");
            }
        }
        if (hosted && (flag(env, "spring.mvc.log-request-details")
                || flag(env, "spring.mail.properties.mail.debug") || flag(env, "spring.jpa.show-sql"))) {
            throw new IllegalStateException("Sensitive diagnostic logging must remain disabled");
        }
        if (!alerts && !lifecycle) return;
        String from = notifications.getEmail().getFrom();
        if (!hosted || !flag(env, "nexora.operations.mail-qualified")
                || !"email".equals(notifications.getProvider()) || !notifications.isEnabled()
                || !flag(env, "nexora.auth.csrf.enabled") || !flag(env, "nexora.auth.abuse-controls.enabled")
                || gateway.getIfAvailable() == null || mail.getIfAvailable() == null
                || from == null || !from.matches("[^\\s@,;<>]+@[^\\s@,;<>]+\\.[A-Za-z]{2,}")
                || from.endsWith(".local") || String.valueOf(notifications.getEmail().getSubjectPrefix()).matches("(?s).*[\\r\\n].*")) {
            throw new IllegalStateException("Operational mail requires qualified hosted email and authentication safeguards");
        }
        for (String key : new String[]{"host", "username", "password"}) {
            String value = env.getProperty("spring.mail." + key, "");
            if (value.isBlank() || value.contains("${")) throw new IllegalStateException("Missing SMTP configuration");
        }
        for (String key : new String[]{"auth", "starttls.enable", "starttls.required", "ssl.checkserveridentity"}) {
            if (!flag(env, "spring.mail.properties.mail.smtp." + key)) {
                throw new IllegalStateException("SMTP authentication and validated TLS required");
            }
        }
        for (String key : new String[]{"connectiontimeout", "timeout", "writetimeout"}) {
            bounded(env, "spring.mail.properties.mail.smtp." + key, 0, 500, 10000);
        }
        if (!"smtp".equals(env.getProperty("spring.mail.protocol", "smtp"))
                || flag(env, "spring.mail.properties.mail.debug")
                || env.containsProperty("spring.mail.properties.mail.smtp.ssl.trust")) {
            throw new IllegalStateException("Unsafe SMTP settings");
        }
    }

    private static boolean flag(Environment env, String name) {
        return env.getProperty(name, Boolean.class, false);
    }

    private static int bounded(Environment env, String key, int fallback, int min, int max) {
        int value = env.getProperty(key, Integer.class, fallback);
        if (value < min || value > max) throw new IllegalStateException("Out of range " + key);
        return value;
    }

    public boolean alerts() { return alerts; }
    public boolean lifecycle() { return lifecycle; }
    public boolean scheduled() { return scheduled; }
    public boolean cleanup() { return cleanup; }
    public int attempts() { return attempts; }
    public int batch() { return batch; }
    public int retentionDays() { return retentionDays; }
}
