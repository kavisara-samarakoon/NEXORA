package com.nexora.api.notifications;

import com.nexora.api.users.UserAccountStore;
import com.nexora.api.config.OperationalPolicy;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.javamail.JavaMailSender;

@Configuration(proxyBeanMethods = false)
public class NotificationSenderConfiguration {

    @Bean
    @ConditionalOnProperty(
            prefix = "nexora.notifications",
            name = "provider",
            havingValue = "log",
            matchIfMissing = true
    )
    @ConditionalOnMissingBean(NotificationSender.class)
    NotificationSender logNotificationSender() {
        return new LogNotificationSender();
    }

    @Bean
    @ConditionalOnProperty(
            prefix = "nexora.notifications",
            name = "provider",
            havingValue = "email"
    )
    @ConditionalOnMissingBean(MailGateway.class)
    MailGateway springMailGateway(ObjectProvider<JavaMailSender> mailSenderProvider,
                                  ObjectProvider<OperationalPolicy> policies) {
        var gateway = new SpringMailGateway(mailSenderProvider);
        return (to, from, subject, body) -> {
            var policy = policies.getObject();
            if (!policy.alerts() && !policy.lifecycle()) throw new IllegalStateException("Mail disabled");
            gateway.send(to, from, subject, body);
        };
    }

    @Bean
    @ConditionalOnProperty(
            prefix = "nexora.notifications",
            name = "provider",
            havingValue = "email"
    )
    @ConditionalOnMissingBean(NotificationSender.class)
    EmailNotificationSender emailNotificationSender(
            UserAccountStore userAccountStore,
            MailGateway mailGateway,
            NotificationProperties properties,
            ObjectProvider<OperationalPolicy> policies) {
        return new EmailNotificationSender(userAccountStore, (to, from, subject, body) -> {
            if (!policies.getObject().alerts()) throw new IllegalStateException("Alert mail disabled");
            mailGateway.send(to, from, subject, body);
        }, properties);
    }
}
