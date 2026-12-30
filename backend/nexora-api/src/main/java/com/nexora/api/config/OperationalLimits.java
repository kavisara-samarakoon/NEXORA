package com.nexora.api.config;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@Profile("dev")
public class OperationalLimits {
    private final JdbcTemplate jdbc;

    public OperationalLimits(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Keys are fixed provider names or purpose-scoped digests, never raw identifiers.
    public boolean take(String key, int maximum, int seconds) {
        return jdbc.update("""
                insert into operational_limits as l (subject, window_end, attempts)
                values (?, now() + ? * interval '1 second', 1)
                on conflict (subject) do update set
                    window_end = case when l.window_end <= now() then excluded.window_end else l.window_end end,
                    attempts = case when l.window_end <= now() then 1 else l.attempts + 1 end
                where l.window_end <= now() or l.attempts < ?
                """, key, seconds, maximum) == 1;
    }
}
