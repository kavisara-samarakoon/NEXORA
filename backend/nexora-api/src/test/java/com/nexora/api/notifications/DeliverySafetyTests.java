package com.nexora.api.notifications;

import com.nexora.api.config.OperationalPolicy;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;

import static org.junit.jupiter.api.Assertions.*;

class DeliverySafetyTests {
    @Test
    void ambiguousProviderFailuresCannotBeAutomaticallyResent() {
        assertTrue(DeliveryQueue.safeToRetry(new IllegalStateException(new ConnectException())));
        assertTrue(DeliveryQueue.safeToRetry(new UnknownHostException()));
        assertFalse(DeliveryQueue.safeToRetry(new SocketTimeoutException()));
        assertFalse(DeliveryQueue.safeToRetry(new IllegalStateException("unknown outcome")));
    }

    @Test
    void localMailAndUnqualifiedJobsAreRejected() {
        var env = new MockEnvironment();
        env.setActiveProfiles("dev");
        var settings = new NotificationProperties();
        settings.setEnabled(true);
        settings.setProvider("email");
        env.setProperty("nexora.operations.delivery-enabled", "true");
        assertThrows(IllegalStateException.class, () -> new OperationalPolicy(env, settings, null, null));
        env.setProperty("nexora.operations.delivery-enabled", "false");
        env.setProperty("nexora.operations.lifecycle-enabled", "true");
        assertThrows(IllegalStateException.class, () -> new OperationalPolicy(env, settings, null, null));
        env.setProperty("nexora.operations.lifecycle-enabled", "false");
        env.setProperty("nexora.wishlist.price-refresh.enabled", "true");
        assertThrows(IllegalStateException.class, () -> new OperationalPolicy(env, settings, null, null));
    }
}
