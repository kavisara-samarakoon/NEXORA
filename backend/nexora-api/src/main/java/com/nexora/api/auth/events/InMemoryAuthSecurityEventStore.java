package com.nexora.api.auth.events;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;

@Component
@Profile("!dev")
public class InMemoryAuthSecurityEventStore implements AuthSecurityEventStore, AccountActivity {

    static final int DEFAULT_MAX_EVENTS = 500;

    private final AtomicLong ids = new AtomicLong();
    private final Deque<AuthSecurityEvent> events = new ArrayDeque<>();
    private final int maxEvents;

    public InMemoryAuthSecurityEventStore() {
        this(DEFAULT_MAX_EVENTS);
    }

    InMemoryAuthSecurityEventStore(int maxEvents) {
        if (maxEvents <= 0) {
            throw new IllegalArgumentException("maxEvents must be positive");
        }
        this.maxEvents = maxEvents;
    }

    @Override
    public synchronized AuthSecurityEvent save(AuthSecurityEvent event) {
        event.assignId(ids.incrementAndGet());
        events.addLast(event);
        while (events.size() > maxEvents) {
            events.removeFirst();
        }
        return event;
    }

    @Override
    public synchronized List<AuthSecurityEvent> recentFor(long userId) {
        return events.stream()
                .filter(event -> Objects.equals(event.getUserId(), userId) && VISIBLE.contains(event.getEventType()))
                .sorted(Comparator.comparing(AuthSecurityEvent::getOccurredAt)
                        .thenComparing(AuthSecurityEvent::getId).reversed())
                .limit(12)
                .toList();
    }

    @Override
    public synchronized List<AuthSecurityEvent> findAll() {
        return List.copyOf(new ArrayList<>(events));
    }

    @Override
    public synchronized int deleteOlderThan(LocalDateTime cutoff) {
        LocalDateTime requiredCutoff = Objects.requireNonNull(cutoff);
        int sizeBefore = events.size();
        events.removeIf(event -> event.getOccurredAt().isBefore(requiredCutoff));
        return sizeBefore - events.size();
    }
}
