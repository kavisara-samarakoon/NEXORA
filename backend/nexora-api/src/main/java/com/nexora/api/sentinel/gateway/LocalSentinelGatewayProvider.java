package com.nexora.api.sentinel.gateway;

import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.List;

@Component
public class LocalSentinelGatewayProvider implements SentinelGatewayProvider {

    private static final String MODE = "local-foundation";
    private static final String PROVIDER = "local";
    private static final String TITLE = "Sentinel Gateway Preview";
    private static final List<String> LOCAL_SAFETY_NOTES = List.of(
            "Gemini is disabled; this answer comes from the deterministic local provider.",
            "Your message is not saved by this gateway.",
            "This response is general local guidance, not an automated account action.");
    private static final List<String> FALLBACK_SAFETY_NOTES = List.of(
            "Gemini was unavailable, so NEXORA used its deterministic local fallback.",
            "Your message is not saved by this gateway.",
            "This response is general local guidance, not an automated account action.");

    @Override
    public SentinelInsightResponse createInsight(SentinelGatewayInput input) {
        return createResponse(input, MODE, TITLE, LOCAL_SAFETY_NOTES, null);
    }

    public SentinelInsightResponse createFallback(
            SentinelGatewayInput input,
            SentinelProviderFallbackReason reason) {
        return createResponse(
                input,
                "local-fallback",
                "Sentinel Local Fallback",
                FALLBACK_SAFETY_NOTES,
                reason.apiValue());
    }

    private static SentinelInsightResponse createResponse(
            SentinelGatewayInput input,
            String mode,
            String title,
            List<String> safetyNotes,
            String fallbackReason) {
        LocalGuidance guidance = guidanceFor(input);
        return new SentinelInsightResponse(
                mode,
                PROVIDER,
                input.context().apiValue(),
                title,
                guidance.answer(),
                guidance.recommendations(),
                safetyNotes,
                guidance.nextActions(),
                fallbackReason,
                Instant.now());
    }

    private static LocalGuidance guidanceFor(SentinelGatewayInput input) {
        SentinelContextSummary summary = input.summary();
        return switch (input.context()) {
            case WISHLIST -> new LocalGuidance(
                    wishlistAnswer(summary),
                    List.of(
                            "Compare the current price with your saved target price.",
                            "Review recent price-history snapshots before buying.",
                            "Keep alert preferences aligned with the events you want to receive."),
                    List.of(
                            "Open Wishlist to review the item's recorded price history.",
                            "Wait for a verified price refresh before making a price-based decision."));
            case DEALS -> new LocalGuidance(
                    dealsAnswer(summary),
                    List.of(
                            "Compare the offer with the displayed historical or reference price.",
                            "Check the store and redirect destination before purchasing.",
                            "Use Wishlist tracking when you prefer to wait for a target price."),
                    List.of(
                            "Review the current Deals page for available store data.",
                            "Add a game to Wishlist to track a target price."));
            case SECURITY -> new LocalGuidance(
                    "This is general local account-safety guidance. Sentinel has not inspected "
                            + "your devices, credentials, sessions, or account risk.",
                    List.of(
                            "Use a unique password and enable MFA where each gaming service supports it.",
                            "Treat unexpected login links and store redirects as suspicious.",
                            "Log out sessions you do not recognize using the provider's official controls."),
                    List.of(
                            "Open Security to review recent sign-ins and active sessions.",
                            "Contact the affected provider directly if you suspect account takeover."));
            case GENERAL -> new LocalGuidance(
                    generalAnswer(summary),
                    List.of(
                            "Choose Wishlist, Deals, or Security context for more focused guidance.",
                            "Verify important purchase and account decisions against current source data."),
                    List.of(
                            "Open Deals to compare the current store prices.",
                            "Check giveaway deadlines and eligibility on the official listing."));
        };
    }

    private static String wishlistAnswer(SentinelContextSummary summary) {
        if (!summary.hasWishlistItems()) {
            return "You have no active personal wishlist items. Add a game and set a target price to start tracking.";
        }
        return "You have " + summary.activeWishlistItems() + " active wishlist item"
                + (summary.activeWishlistItems() == 1 ? "" : "s") + ". Alerts are enabled on "
                + summary.activeAlerts() + " of them. Recorded alert events: " + summary.alertEventCount() + ".";
    }

    private static String dealsAnswer(SentinelContextSummary summary) {
        if (!summary.hasDeals()) {
            if (summary.dealsFetchedAt() != null) {
                return "The CheapShark page fetched at " + summary.dealsFetchedAt()
                        + " contained no matching offers for bounded deal summaries.";
            }
            return "No fresh CheapShark offers are available for bounded deal summaries. "
                    + "Refresh the feeds or check Deals directly.";
        }
        int largestDiscount = summary.deals().stream().mapToInt(SentinelDealContext::discountValue).max().orElse(0);
        return "The largest discount in this snapshot is " + largestDiscount + "%. "
                + "I compared " + summary.deals().size() + " bounded deal summaries from "
                + summary.publicDealCount() + " offers on the cached CheapShark first page."
                + (summary.dealsFetchedAt() == null ? "" : " Fetched at " + summary.dealsFetchedAt() + ".");
    }

    private static String generalAnswer(SentinelContextSummary summary) {
        return "Your high-level NEXORA counts include " + summary.activeWishlistItems()
                + " tracked games and " + summary.activeAlerts() + " active alerts. "
                + (summary.dealsFetchedAt() == null ? "CheapShark snapshot unavailable. "
                    : summary.publicDealCount() + " CheapShark offers on the first page at " + summary.dealsFetchedAt() + ". ")
                + (summary.giveawaysFetchedAt() == null ? "GamerPower snapshot unavailable."
                    : summary.liveGiveawayCount() + " active GamerPower giveaways at " + summary.giveawaysFetchedAt() + ".");
    }

    private record LocalGuidance(
            String answer,
            List<String> recommendations,
            List<String> nextActions) {
    }
}
