package com.nexora.api.health;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
public class ReadinessController {
    private final boolean persistent;
    private final ObjectProvider<JdbcTemplate> jdbc;
    private final ApplicationAvailability availability;

    public ReadinessController(Environment env, ObjectProvider<JdbcTemplate> jdbc, ApplicationAvailability availability) {
        this.persistent = env.acceptsProfiles(Profiles.of("dev"));
        this.jdbc = jdbc;
        this.availability = availability;
    }

    @GetMapping("/api/health/ready")
    public ResponseEntity<Map<String, String>> ready() {
        boolean ready = availability.getReadinessState() == ReadinessState.ACCEPTING_TRAFFIC;
        if (ready && persistent) {
            try {
                ready = Boolean.TRUE.equals(jdbc.getObject().queryForObject("""
                        select exists (select 1 from flyway_schema_history where version = '15' and success)
                            and not exists (select 1 from flyway_schema_history where not success)
                            and to_regclass('notification_deliveries') is not null
                            and to_regclass('notification_delivery_attempts') is not null
                            and to_regclass('operational_limits') is not null
                        """, Boolean.class));
            } catch (RuntimeException unavailable) {
                ready = false;
            }
        }
        return ResponseEntity.status(ready ? 200 : 503).cacheControl(CacheControl.noStore())
                .body(Map.of("status", ready ? "READY" : "UNAVAILABLE"));
    }
}
