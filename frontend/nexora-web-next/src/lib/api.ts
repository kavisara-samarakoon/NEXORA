import {
  deals as fallbackDeals,
  type DealSortBy,
  type DealStatus,
  type DealStoreOption,
  type GameDeal,
  type LiveDealsCatalog,
} from "@/data/deals";
import {
  giveaways as fallbackGiveaways,
  type Giveaway,
  type GiveawayPlatform,
  type GiveawayTag,
  type LiveGiveaway,
  type LiveGiveawaysCatalog,
} from "@/data/giveaways";
import {
  securityStatus as fallbackSecurityStatus,
  type ProtectionIcon,
  type ProtectionItem,
  type ProtectionStatus,
  type SecurityStatusData,
} from "@/data/security";
import {
  sentinelDemo as fallbackSentinelDemo,
  sentinelStatus as fallbackSentinelStatus,
  type ChatMessage,
  type ChatMessageSegment,
  type SentinelCapability,
  type SentinelDemoData,
  type SentinelStatus,
  type SentinelSystemStatusItem,
} from "@/data/sentinel";
import {
  wishlistAlertEvaluationStates,
  wishlistItems as fallbackWishlistItems,
  type WishlistAlertEvaluation,
  type WishlistAlertEvaluationState,
  type WishlistItem,
  type WishlistPriority,
  type WishlistStatus,
} from "@/data/wishlist";
import { buildApiUrl } from "@/lib/api-client";
import { isValidDealRatingPayload } from "@/lib/deal-rating";

const DEAL_STATUSES: readonly DealStatus[] = [
  "Deep discount",
  "Strong discount",
  "Current offer",
  "Observed offer",
  "Free offer",
];
const GIVEAWAY_PLATFORMS: readonly GiveawayPlatform[] = [
  "steam",
  "epic",
  "gog",
  "prime",
];
const GIVEAWAY_PLATFORM_LABELS: readonly Giveaway["platformLabel"][] = [
  "Steam",
  "Epic Games",
  "GOG",
  "Prime Gaming",
];
const GIVEAWAY_TAGS: readonly GiveawayTag[] = ["sample"];
const PROTECTION_ICONS: readonly ProtectionIcon[] = [
  "key",
  "lock",
  "device",
  "eye",
  "tls",
  "bolt",
  "redirect",
  "gateway",
];
const PROTECTION_STATUSES: readonly ProtectionStatus[] = [
  "ok",
  "warn",
  "planned",
];
const SENTINEL_CAPABILITY_ICONS: readonly SentinelCapability["icon"][] = [
  "gamepad",
  "deal",
  "shield",
  "lock",
];
const SENTINEL_TONES: readonly SentinelCapability["tone"][] = [
  "blue",
  "orange",
  "green",
  "purple",
];
const SENTINEL_STATUS_ICONS: readonly SentinelSystemStatusItem["icon"][] = [
  "bot",
  "network",
  "spark",
  "lock",
];
const WISHLIST_STATUSES: readonly WishlistStatus[] = [
  "price-drop",
  "free-now",
  "tracking",
];
const WISHLIST_PRIORITIES: readonly WishlistPriority[] = [
  "high",
  "medium",
  "low",
];

function isWishlistAlertEvaluation(value: unknown): value is WishlistAlertEvaluation {
  if (typeof value !== "object" || value === null) return false;

  const evaluation = value as Record<string, unknown>;
  return (
    typeof evaluation.targetReached === "boolean" &&
    wishlistAlertEvaluationStates.includes(
      evaluation.state as WishlistAlertEvaluationState,
    ) &&
    typeof evaluation.message === "string" &&
    evaluation.message.trim().length > 0
  );
}

export type DealsResult = {
  deals: readonly GameDeal[];
  source: "api" | "fallback";
};

export type ExternalDealsOptions = {
  title?: string;
  pageSize?: number;
  upperPrice?: number;
  sortBy?: DealSortBy;
  desc?: boolean;
  storeId?: string;
  pageNumber?: number;
};

export type ExternalDealsResult = {
  deals: readonly GameDeal[];
  source: "external-api" | "fallback";
};

function isDealStoreOption(value: unknown): value is DealStoreOption {
  if (typeof value !== "object" || value === null) return false;
  const option = value as Record<string, unknown>;
  return typeof option.id === "string"
    && option.id.trim().length > 0
    && typeof option.name === "string"
    && option.name.trim().length > 0;
}

function isLiveDealsCatalog(value: unknown): value is LiveDealsCatalog {
  if (typeof value !== "object" || value === null) return false;
  const catalog = value as Record<string, unknown>;
  return (
    Array.isArray(catalog.deals) &&
    catalog.deals.every(isGameDeal) &&
    (catalog.source === "cheapshark" || catalog.source === "unavailable") &&
    typeof catalog.sourceAttribution === "string" &&
    (catalog.sourceUrl === null || typeof catalog.sourceUrl === "string") &&
    typeof catalog.currency === "string" &&
    ["live", "cached", "stale", "fallback", "unavailable"].includes(
      catalog.cacheState as string,
    ) &&
    (catalog.lastRefreshedAtUtc === null ||
      typeof catalog.lastRefreshedAtUtc === "string") &&
    Array.isArray(catalog.availableStores) &&
    catalog.availableStores.every(isDealStoreOption) &&
    (catalog.notice === null || typeof catalog.notice === "string")
  );
}

export type GiveawaysResult = {
  giveaways: readonly Giveaway[];
  source: "api" | "fallback";
};

export type WishlistResult = {
  wishlistItems: readonly WishlistItem[];
  source: "api" | "fallback";
};

export type SecurityStatusResult = {
  securityStatus: SecurityStatusData;
  source: "api" | "fallback";
};

export type SentinelResult = {
  demo: SentinelDemoData;
  status: SentinelStatus;
  source: "api" | "fallback";
};

export type DashboardSummary = {
  activeDealsCount: number;
  activeGiveawaysCount: number;
  wishlistItemsCount: number;
  activePriceAlertsCount: number;
  bestDiscountValue: number;
  bestDiscountTitle: string;
  databaseStatus: string;
  sentinelStatus: string;
};

export type DashboardSummaryResult = {
  dashboardSummary: DashboardSummary | null;
  source: "api" | "fallback";
};

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isDashboardSummary(value: unknown): value is DashboardSummary {
  if (typeof value !== "object" || value === null) return false;

  const summary = value as Record<string, unknown>;

  return (
    isNonNegativeInteger(summary.activeDealsCount) &&
    isNonNegativeInteger(summary.activeGiveawaysCount) &&
    isNonNegativeInteger(summary.wishlistItemsCount) &&
    isNonNegativeInteger(summary.activePriceAlertsCount) &&
    isNonNegativeInteger(summary.bestDiscountValue) &&
    typeof summary.bestDiscountTitle === "string" &&
    typeof summary.databaseStatus === "string" &&
    typeof summary.sentinelStatus === "string"
  );
}

function isGameDeal(value: unknown): value is GameDeal {
  if (typeof value !== "object" || value === null) return false;

  const deal = value as Record<string, unknown>;

  return (
    typeof deal.id === "number" &&
    Number.isInteger(deal.id) &&
    deal.id > 0 &&
    typeof deal.store === "string" &&
    deal.store.trim().length > 0 &&
    typeof deal.discount === "string" &&
    deal.discount.trim().length > 0 &&
    typeof deal.discountValue === "number" &&
    Number.isFinite(deal.discountValue) &&
    deal.discountValue >= 0 &&
    deal.discountValue <= 100 &&
    typeof deal.title === "string" &&
    deal.title.trim().length > 0 &&
    typeof deal.priceOld === "string" &&
    deal.priceOld.trim().length > 0 &&
    typeof deal.priceNew === "string" &&
    deal.priceNew.trim().length > 0 &&
    typeof deal.priceValue === "number" &&
    Number.isFinite(deal.priceValue) &&
    deal.priceValue >= 0 &&
    isValidDealRatingPayload(deal.rating, deal.stars) &&
    typeof deal.category === "string" &&
    deal.category.trim().length > 0 &&
    DEAL_STATUSES.includes(deal.status as DealStatus) &&
    (deal.dealUrl === undefined ||
      deal.dealUrl === null ||
      (typeof deal.dealUrl === "string" && deal.dealUrl.trim().length > 0))
  );
}

function isGiveaway(value: unknown): value is Giveaway {
  if (typeof value !== "object" || value === null) return false;

  const giveaway = value as Record<string, unknown>;

  return (
    typeof giveaway.id === "number" &&
    GIVEAWAY_PLATFORMS.includes(giveaway.platform as GiveawayPlatform) &&
    GIVEAWAY_PLATFORM_LABELS.includes(
      giveaway.platformLabel as Giveaway["platformLabel"],
    ) &&
    typeof giveaway.title === "string" &&
    typeof giveaway.genre === "string" &&
    typeof giveaway.timer === "string" &&
    typeof giveaway.daysRemaining === "number" &&
    typeof giveaway.claimed === "number" &&
    giveaway.status === "sample" &&
    GIVEAWAY_TAGS.includes(giveaway.tag as GiveawayTag) &&
    typeof giveaway.originalPrice === "string"
  );
}

function isWishlistItem(value: unknown): value is WishlistItem {
  if (typeof value !== "object" || value === null) return false;

  const item = value as Record<string, unknown>;

  return (
    typeof item.id === "number" &&
    typeof item.title === "string" &&
    typeof item.store === "string" &&
    item.store.trim().length > 0 &&
    typeof item.currentPrice === "string" &&
    typeof item.targetPrice === "string" &&
    typeof item.lowestEver === "string" &&
    (typeof item.discount === "string" || item.discount === null) &&
    WISHLIST_STATUSES.includes(item.status as WishlistStatus) &&
    typeof item.alertActive === "boolean" &&
    WISHLIST_PRIORITIES.includes(item.priority as WishlistPriority) &&
    (item.alertEvaluation === undefined ||
      isWishlistAlertEvaluation(item.alertEvaluation))
  );
}

function isProtectionItem(value: unknown): value is ProtectionItem {
  if (typeof value !== "object" || value === null) return false;

  const item = value as Record<string, unknown>;

  return (
    typeof item.id === "number" &&
    PROTECTION_ICONS.includes(item.icon as ProtectionIcon) &&
    typeof item.label === "string" &&
    typeof item.description === "string" &&
    typeof item.status === "string" &&
    PROTECTION_STATUSES.includes(item.statusType as ProtectionStatus)
  );
}

function isSecurityStatus(value: unknown): value is SecurityStatusData {
  if (typeof value !== "object" || value === null) return false;

  const securityStatus = value as Record<string, unknown>;

  return (
    typeof securityStatus.securityScore === "number" &&
    securityStatus.securityScore >= 0 &&
    securityStatus.securityScore <= 100 &&
    typeof securityStatus.status === "string" &&
    typeof securityStatus.activeSessions === "number" &&
    typeof securityStatus.protectedApis === "number" &&
    typeof securityStatus.alertCount === "number" &&
    Array.isArray(securityStatus.accountProtection) &&
    securityStatus.accountProtection.every(isProtectionItem) &&
    Array.isArray(securityStatus.networkProtection) &&
    securityStatus.networkProtection.every(isProtectionItem)
  );
}

function isChatMessageSegment(value: unknown): value is ChatMessageSegment {
  if (typeof value !== "object" || value === null) return false;

  const segment = value as Record<string, unknown>;

  return (
    typeof segment.text === "string" &&
    (segment.emphasis === undefined || typeof segment.emphasis === "boolean")
  );
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;

  const message = value as Record<string, unknown>;

  return (
    typeof message.id === "number" &&
    (message.role === "user" || message.role === "ai") &&
    Array.isArray(message.segments) &&
    message.segments.every(isChatMessageSegment)
  );
}

function isSentinelCapability(value: unknown): value is SentinelCapability {
  if (typeof value !== "object" || value === null) return false;

  const capability = value as Record<string, unknown>;

  return (
    typeof capability.id === "number" &&
    SENTINEL_CAPABILITY_ICONS.includes(
      capability.icon as SentinelCapability["icon"],
    ) &&
    typeof capability.title === "string" &&
    typeof capability.description === "string" &&
    SENTINEL_TONES.includes(capability.tone as SentinelCapability["tone"])
  );
}

function isSentinelSystemStatusItem(
  value: unknown,
): value is SentinelSystemStatusItem {
  if (typeof value !== "object" || value === null) return false;

  const item = value as Record<string, unknown>;

  return (
    typeof item.label === "string" &&
    typeof item.value === "string" &&
    typeof item.badge === "string" &&
    SENTINEL_TONES.includes(item.tone as SentinelSystemStatusItem["tone"]) &&
    SENTINEL_STATUS_ICONS.includes(
      item.icon as SentinelSystemStatusItem["icon"],
    )
  );
}

function isSentinelStatus(value: unknown): value is SentinelStatus {
  if (typeof value !== "object" || value === null) return false;

  const status = value as Record<string, unknown>;

  return (
    typeof status.aiStatus === "string" &&
    typeof status.backend === "string" &&
    typeof status.geminiApi === "string" &&
    typeof status.privacy === "string"
  );
}

function isSentinelDemo(value: unknown): value is SentinelDemoData {
  if (typeof value !== "object" || value === null) return false;

  const demo = value as Record<string, unknown>;

  return (
    Array.isArray(demo.messages) &&
    demo.messages.every(isChatMessage) &&
    Array.isArray(demo.suggestions) &&
    demo.suggestions.every((suggestion) => typeof suggestion === "string") &&
    Array.isArray(demo.capabilities) &&
    demo.capabilities.every(isSentinelCapability) &&
    Array.isArray(demo.systemStatus) &&
    demo.systemStatus.every(isSentinelSystemStatusItem)
  );
}

export async function getDeals(): Promise<DealsResult> {
  try {
    const response = await fetch(buildApiUrl("/api/deals"), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
      throw new Error(`Deals API returned ${response.status}`);
    }

    const data: unknown = await response.json();

    if (!Array.isArray(data) || !data.every(isGameDeal)) {
      throw new Error("Deals API returned an unexpected response");
    }

    return { deals: data, source: "api" };
  } catch {
    return { deals: fallbackDeals, source: "fallback" };
  }
}

export async function getExternalDeals(
  options: ExternalDealsOptions = {},
): Promise<ExternalDealsResult> {
  const requestedPageSize = Number.isFinite(options.pageSize)
    ? Math.floor(options.pageSize as number)
    : 12;
  const pageSize = Math.min(24, Math.max(1, requestedPageSize));
  const title = options.title?.trim().slice(0, 80);
  const query = new URLSearchParams({ pageSize: String(pageSize) });

  if (title) query.set("title", title);

  try {
    const response = await fetch(
      buildApiUrl(`/api/deals/external?${query}`),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!response.ok) {
      throw new Error(`External deals API returned ${response.status}`);
    }

    const data: unknown = await response.json();

    if (!Array.isArray(data) || !data.every(isGameDeal)) {
      throw new Error("External deals API returned an unexpected response");
    }

    const isExternalResponse =
      data.length === 0 || data.every((deal) => deal.category === "External Deal");
    if (!isExternalResponse) {
      return { deals: fallbackDeals, source: "fallback" };
    }

    return { deals: data, source: "external-api" };
  } catch {
    return { deals: fallbackDeals, source: "fallback" };
  }
}

export async function getLiveDeals(
  options: ExternalDealsOptions = {},
): Promise<LiveDealsCatalog> {
  const requestedPageSize = Number.isFinite(options.pageSize)
    ? Math.floor(options.pageSize as number)
    : 12;
  const pageSize = Math.min(24, Math.max(1, requestedPageSize));
  const title = options.title?.trim().slice(0, 80);
  const query = new URLSearchParams({ pageSize: String(pageSize) });

  if (title) query.set("title", title);
  if (options.upperPrice !== undefined && Number.isFinite(options.upperPrice) && options.upperPrice >= 0) {
    query.set("upperPrice", String(options.upperPrice));
  }
  if (options.sortBy) query.set("sortBy", options.sortBy);
  if (options.desc !== undefined) query.set("desc", String(options.desc));
  if (options.storeId && /^\d+(,\d+){0,10}$/.test(options.storeId)) {
    query.set("storeId", options.storeId);
  }
  if (options.pageNumber !== undefined && Number.isInteger(options.pageNumber) && options.pageNumber >= 0) {
    query.set("pageNumber", String(options.pageNumber));
  }

  try {
    const response = await fetch(buildApiUrl(`/api/deals/live?${query}`), {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`Live deals API returned ${response.status}`);
    }

    const data: unknown = await response.json();
    if (!isLiveDealsCatalog(data)) {
      throw new Error("Live deals API returned an unexpected response");
    }
    return data;
  } catch {
    return {
      deals: [],
      source: "unavailable",
      sourceAttribution: "CheapShark",
      sourceUrl: "https://www.cheapshark.com",
      currency: "USD",
      cacheState: "unavailable",
      lastRefreshedAtUtc: null,
      availableStores: [],
      notice: "Could not reach the NEXORA live deals endpoint. You can retry or browse curated sample deals.",
    };
  }
}

export async function getDashboardSummary(): Promise<DashboardSummaryResult> {
  try {
    const response = await fetch(buildApiUrl("/api/dashboard/summary"), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
      throw new Error(`Dashboard summary API returned ${response.status}`);
    }

    const data: unknown = await response.json();

    if (!isDashboardSummary(data)) {
      throw new Error("Dashboard summary API returned an unexpected response");
    }

    return { dashboardSummary: data, source: "api" };
  } catch {
    return { dashboardSummary: null, source: "fallback" };
  }
}

function isLiveGiveaway(value: unknown): value is LiveGiveaway {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "number" &&
    Number.isInteger(item.id) &&
    item.id > 0 &&
    typeof item.title === "string" &&
    item.title.trim().length > 0 &&
    typeof item.platformLabel === "string" &&
    typeof item.type === "string" &&
    (item.status === "active" || item.status === "expired" || item.status === "unknown") &&
    typeof item.claimUrl === "string" &&
    item.claimUrl.startsWith("https://") &&
    typeof item.source === "string" &&
    typeof item.sourceAttribution === "string"
  );
}

function isLiveGiveawaysCatalog(value: unknown): value is LiveGiveawaysCatalog {
  if (typeof value !== "object" || value === null) return false;
  const catalog = value as Record<string, unknown>;
  return (
    Array.isArray(catalog.giveaways) &&
    catalog.giveaways.every(isLiveGiveaway) &&
    (catalog.source === "gamerpower" || catalog.source === "unavailable") &&
    typeof catalog.sourceAttribution === "string" &&
    (catalog.sourceUrl === null || typeof catalog.sourceUrl === "string") &&
    ["live", "cached", "stale", "unavailable"].includes(catalog.cacheState as string) &&
    (catalog.lastRefreshedAtUtc === null || typeof catalog.lastRefreshedAtUtc === "string") &&
    (catalog.notice === null || typeof catalog.notice === "string")
  );
}

export async function getGiveaways(): Promise<GiveawaysResult> {
  try {
    const response = await fetch(buildApiUrl("/api/giveaways"), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
      throw new Error(`Giveaways API returned ${response.status}`);
    }

    const data: unknown = await response.json();

    if (!Array.isArray(data) || !data.every(isGiveaway)) {
      throw new Error("Giveaways API returned an unexpected response");
    }

    return { giveaways: data, source: "api" };
  } catch {
    return { giveaways: fallbackGiveaways, source: "fallback" };
  }
}

export async function getLiveGiveaways(): Promise<LiveGiveawaysCatalog> {
  try {
    const response = await fetch(buildApiUrl("/api/giveaways/live"), {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`Live giveaways API returned ${response.status}`);
    }

    const data: unknown = await response.json();
    if (!isLiveGiveawaysCatalog(data)) {
      throw new Error("Live giveaways API returned an unexpected response");
    }
    return data;
  } catch {
    return {
      giveaways: [],
      source: "unavailable",
      sourceAttribution: "GamerPower",
      sourceUrl: "https://www.gamerpower.com",
      cacheState: "unavailable",
      lastRefreshedAtUtc: null,
      notice: "Live giveaways could not be retrieved from GamerPower right now.",
    };
  }
}

export async function getWishlist(): Promise<WishlistResult> {
  try {
    const response = await fetch(buildApiUrl("/api/wishlist"), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
      throw new Error(`Wishlist API returned ${response.status}`);
    }

    const data: unknown = await response.json();

    if (!Array.isArray(data) || !data.every(isWishlistItem)) {
      throw new Error("Wishlist API returned an unexpected response");
    }

    return { wishlistItems: data, source: "api" };
  } catch {
    return { wishlistItems: fallbackWishlistItems, source: "fallback" };
  }
}

export async function getSecurityStatus(): Promise<SecurityStatusResult> {
  try {
    const response = await fetch(buildApiUrl("/api/security/status"), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
      throw new Error(`Security status API returned ${response.status}`);
    }

    const data: unknown = await response.json();

    if (!isSecurityStatus(data)) {
      throw new Error("Security status API returned an unexpected response");
    }

    return { securityStatus: data, source: "api" };
  } catch {
    return { securityStatus: fallbackSecurityStatus, source: "fallback" };
  }
}

export async function getSentinelStatus(): Promise<SentinelStatus | null> {
  try {
    const response = await fetch(buildApiUrl("/api/sentinel/status"), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const status: unknown = await response.json();
    return isSentinelStatus(status) ? status : null;
  } catch {
    return null;
  }
}

export async function getSentinel(): Promise<SentinelResult> {
  try {
    const [statusData, demoResponse] = await Promise.all([
      getSentinelStatus(),
      fetch(buildApiUrl("/api/sentinel/demo"), {
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      }),
    ]);
    if (!statusData || !demoResponse.ok) throw new Error("Sentinel unavailable");
    const demoData: unknown = await demoResponse.json();
    if (!isSentinelDemo(demoData)) {
      throw new Error("Sentinel API returned an unexpected response");
    }

    return { demo: demoData, status: statusData, source: "api" };
  } catch {
    return {
      demo: fallbackSentinelDemo,
      status: fallbackSentinelStatus,
      source: "fallback",
    };
  }
}
