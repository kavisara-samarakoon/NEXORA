package com.nexora.api.auth.events;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDateTime;
import java.util.List;

public interface AuthSecurityEventRepository extends JpaRepository<AuthSecurityEvent, Long> {

    List<AuthSecurityEvent> findAllByOrderByOccurredAtAscIdAsc();

    List<AuthSecurityEvent> findTop12ByUserIdAndEventTypeInOrderByOccurredAtDescIdDesc(
            long userId, List<AuthSecurityEventType> types);

    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(value = """
            delete from auth_security_events where id in (
              select id from auth_security_events where occurred_at < ?1 and not retention_hold
              order by occurred_at, id limit 500 for update skip locked)
            """, nativeQuery = true)
    int deleteByOccurredAtBefore(LocalDateTime cutoff);
}
