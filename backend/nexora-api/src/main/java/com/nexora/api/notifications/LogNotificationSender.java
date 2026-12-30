package com.nexora.api.notifications;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class LogNotificationSender implements NotificationSender {

    private static final Logger LOGGER =
            LoggerFactory.getLogger(LogNotificationSender.class);

    @Override
    public void send(AlertNotificationRequest request) {
        LOGGER.info("Notification preview only, no external handoff");
    }
}
