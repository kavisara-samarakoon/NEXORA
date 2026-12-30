package com.nexora.api.sentinel.gateway;

public record SentinelGiveawayContext(
        String title,
        String platformLabel,
        String timer,
        Integer daysRemaining,
        String originalPrice,
        String tag) {
}
