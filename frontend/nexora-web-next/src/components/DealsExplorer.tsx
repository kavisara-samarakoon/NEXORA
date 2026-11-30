"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";
import {
  dealFilters,
  dealSortOptions,
  type DealFilter,
  type DealSortBy,
  type GameDeal,
  type LiveDealsCatalog,
} from "@/data/deals";
import type { WishlistItem } from "@/data/wishlist";
import DealArtwork from "@/components/DealArtwork";
import { ProductFeedRetry } from "@/components/ProductFeedNotice";
import RequestIdSupportText from "@/components/RequestIdSupportText";
import SentinelButton from "@/components/SentinelButton";
import UxStatePanel, { UxSkeleton } from "@/components/UxStatePanel";
import { getExternalDeals, getLiveDeals, type DealsResult } from "@/lib/api";
import { normalizeAuthError } from "@/lib/auth";
import { hasAvailableDealRating } from "@/lib/deal-rating";
import {
  AUTH_STATE_EVENT,
  AuthSessionInvalidatedError,
  assertAuthSessionRevision,
  isAuthSessionInvalidatedError,
  readAuthSessionRevision,
  clearAuthToken,
  ensureAuthToken,
  readAuthToken,
} from "@/lib/auth-client";
import {
  addMyWishlistItem,
  getMyWishlist,
  normalizeUserWishlistError,
  updateMyWishlistAlert,
  withWishlistAuthRetry,
  type AddWishlistItemPayload,
} from "@/lib/user-wishlist";
import styles from "@/components/DealsProduct.module.css";

const LIVE_PAGE_SIZE = 12;
const LAST_LIVE_PAGE = 20; // Matches the existing endpoint limit.

type DealsMode = "curated" | "external";
type ExternalDealsStatus = "idle" | "loading" | "ready" | "fallback";
type SaveMessage = {
  tone: "auth" | "error" | "success";
  text: string;
  requestId?: string | null;
};
type RequestSupportMessage = {
  text: string;
  requestId: string | null;
};

function protectedWishlistError(error: unknown) {
  const wishlistError = normalizeUserWishlistError(error);
  if (wishlistError.code !== "unknown_error") return wishlistError;

  const authError = normalizeAuthError(error);
  return authError.code === "unknown_error" ? wishlistError : authError;
}

function safeCheapSharkDealUrl(value: string | null | undefined) {
  if (typeof value !== "string" || !value.trim()) return null;

  const candidate = value.trim();
  try {
    const url = new URL(candidate);
    const isCheapSharkRedirect =
      url.protocol === "https:" &&
      url.hostname === "www.cheapshark.com" &&
      !url.port &&
      !url.username &&
      !url.password &&
      url.pathname === "/redirect" &&
      Boolean(url.searchParams.get("dealID")?.trim());
    return isCheapSharkRedirect ? candidate : null;
  } catch {
    return null;
  }
}

function formatRefreshTimestamp(value: string | null | undefined) {
  if (!value) return "Not refreshed yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

function dealStateKey(scope: "curated" | "external", deal: GameDeal) {
  return `${scope}:${deal.gameId ?? deal.id}:${deal.externalDealId ?? deal.title}`;
}

function normalizedWishlistValue(value: string) {
  return value.trim().toLowerCase();
}

function findMatchingWishlistItem(
  deal: GameDeal,
  wishlistItems: readonly WishlistItem[],
): WishlistItem | undefined {
  const normalizedTitle = normalizedWishlistValue(deal.title);
  const normalizedStore = normalizedWishlistValue(deal.store);
  const identityMatches = wishlistItems.filter(
    (item) =>
      normalizedWishlistValue(item.title) === normalizedTitle &&
      normalizedWishlistValue(item.store) === normalizedStore,
  );

  // Prefer the exact observed price, but keep title + store as the stable
  // identity when a live provider changes its price between refreshes.
  const normalizedPrice = normalizedWishlistValue(deal.priceNew);
  return identityMatches.find(
    (item) => normalizedWishlistValue(item.currentPrice) === normalizedPrice,
  ) ?? identityMatches[0];
}

function wishlistOperationKey(deal: GameDeal) {
  return JSON.stringify([
    normalizedWishlistValue(deal.title),
    normalizedWishlistValue(deal.store),
  ]);
}

function wishlistPayloadFor(deal: GameDeal): AddWishlistItemPayload {
  const isFree = deal.priceNew === "FREE" || deal.priceValue === 0;

  return {
    title: deal.title,
    store: deal.store,
    currentPrice: deal.priceNew,
    targetPrice: deal.priceNew,
    lowestEver: "Not established",
    discount: deal.discount,
    status: isFree ? "free-now" : deal.discountValue >= 50 ? "price-drop" : "tracking",
    priority: deal.discountValue >= 80 ? "high" : deal.discountValue >= 50 ? "medium" : "low",
    alertActive: true,
    ...(deal.gameId ? { externalGameId: deal.gameId } : {}),
    ...(deal.externalDealId ? { externalDealId: deal.externalDealId } : {}),
    ...(deal.currency ? { currency: deal.currency } : {}),
    ...(deal.thumbUrl ? { thumbUrl: deal.thumbUrl } : {}),
  };
}

const SAVE_TONE_CLASS = {
  success: styles.saveSuccess,
  auth: styles.saveAuth,
  error: styles.saveError,
} as const;

type DealWishlistControls = {
  deal: GameDeal;
  alertIsSet: boolean;
  isSaved: boolean;
  isSaving: boolean;
  saveMessage?: SaveMessage;
  onSave: (deal: GameDeal) => void;
  onToggleAlert: (deal: GameDeal) => void;
};

function DealCard({
  isLive,
  onViewDetails,
  ...controls
}: DealWishlistControls & {
  isLive: boolean;
  onViewDetails: (deal: GameDeal, trigger: HTMLButtonElement) => void;
}) {
  const { deal, isSaved, isSaving, alertIsSet } = controls;
  const hasRating = isLive && hasAvailableDealRating(deal.rating, deal.stars);
  const titleId = `deal-title-${dealStateKey("curated", deal).replace(/[^a-zA-Z0-9_-]/g, "-")}`;

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <div className={styles.poster}>
        <DealArtwork title={deal.title} thumbUrl={deal.thumbUrl} />
        <div className={styles.posterBadges}>
          {hasRating ? (
            <span className={styles.rating} role="img" aria-label={`Steam rating via CheapShark: ${deal.rating} out of 5 stars`}>
              <span aria-hidden="true">★</span> {deal.rating}
            </span>
          ) : isLive ? <span className="sr-only">Rating unavailable</span>
            : <span className={styles.sampleBadge}>Sample</span>}
          {isLive && deal.discountValue > 0 ? <span className={styles.discount}>{deal.discount}</span> : null}
        </div>
      </div>
      <div className={styles.cardBody}>
        <h2 className={styles.cardTitle} id={titleId}>{deal.title}</h2>
        <p className={styles.store}>{deal.store}{!isLive ? " · Illustrative price" : ""}</p>
        {alertIsSet ? <span className={styles.cardAlert}>Alert enabled</span> : null}
        <div className={styles.prices}>
          {deal.priceOld !== deal.priceNew && <del>{deal.priceOld}</del>}
          <strong className={isLive && deal.priceValue === 0 ? styles.priceFree : undefined}>{deal.priceNew}</strong>
          {deal.currency ? <span>{deal.currency}</span> : null}
        </div>
        <div className={styles.actions}>
          <button
            className={isSaved ? `${styles.heartButton} ${styles.heartSaved}` : styles.heartButton}
            type="button"
            disabled={isSaving || isSaved}
            aria-busy={isSaving}
            aria-label={isSaved ? `Saved: ${deal.title} is in your wishlist` : isSaving ? `Saving… ${deal.title} to your wishlist` : `Save to Wishlist: ${deal.title}`}
            title={isSaved ? "Saved to Wishlist" : isSaving ? "Saving to Wishlist…" : "Save to Wishlist"}
            onClick={() => controls.onSave(deal)}
          >
            {isSaving ? <span aria-hidden="true">…</span> : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill={isSaved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" aria-hidden="true" focusable="false">
                <path d="M12 20.2 4.2 12.6a4.8 4.8 0 0 1 6.8-6.8L12 6.9l1-1.1a4.8 4.8 0 0 1 6.8 6.8L12 20.2Z" strokeLinejoin="round" />
              </svg>
            )}
          </button>
          <button
            className={styles.detailButton}
            type="button"
            aria-haspopup="dialog"
            aria-label={`View Deal: details for ${deal.title}`}
            onClick={(event) => onViewDetails(deal, event.currentTarget)}
          >
            View Deal <span aria-hidden="true">→</span>
          </button>
        </div>
        {renderWishlistFeedback(controls.saveMessage)}
      </div>
    </article>
  );
}

function renderWishlistButtons({
  deal, alertIsSet, isSaved, isSaving, onSave, onToggleAlert,
}: DealWishlistControls) {
  return (
    <>
        <button
          className={isSaved ? `${styles.saveButton} ${styles.saveButtonSaved}` : styles.saveButton}
          type="button"
          disabled={isSaving || isSaved}
          aria-busy={isSaving}
          aria-label={isSaved ? `Saved: ${deal.title} is in your wishlist` : isSaving ? `Saving… ${deal.title} to your wishlist` : `Save to Wishlist: ${deal.title}`}
          onClick={() => onSave(deal)}
        >
          <span aria-hidden="true">{isSaved ? "✓" : "♡"}</span>
          {isSaved ? "Saved" : isSaving ? "Saving…" : "Save to Wishlist"}
        </button>
        <button
          className={alertIsSet ? `${styles.alertButton} ${styles.alertButtonActive}` : styles.alertButton}
          type="button"
          disabled={isSaving}
          aria-busy={isSaving}
          aria-pressed={alertIsSet}
          aria-label={isSaving ? `Updating… wishlist alert for ${deal.title}` : `${alertIsSet ? "Pause alert" : "Enable alert"} for ${deal.title}`}
          title="Enable or pause a persisted wishlist alert; manage the target price in Wishlist"
          onClick={() => onToggleAlert(deal)}
        >
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" focusable="false">
            <path d="M4 14h12l-1.5-2V8a4.5 4.5 0 0 0-9 0v4L4 14Zm4 2.5a2.3 2.3 0 0 0 4 0" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {isSaving ? "Updating…" : alertIsSet ? "Pause alert" : "Enable alert"}
        </button>
    </>
  );
}

function renderWishlistFeedback(saveMessage?: SaveMessage) {
  if (!saveMessage) return null;
  return (
    <div
          className={`${styles.saveMessage} ${SAVE_TONE_CLASS[saveMessage.tone]}`}
          role={saveMessage.tone === "error" ? "alert" : "status"}
        >
          <span aria-hidden="true">
            {saveMessage.tone === "success" ? "✓" : saveMessage.tone === "auth" ? "🔐" : "!"}
          </span>
          <span className={styles.saveMessageCopy}>
            <strong>
              {saveMessage.tone === "success" ? "Wishlist updated" : saveMessage.tone === "auth" ? "Sign in required" : "Wishlist update failed"}
            </strong>
            <small>{saveMessage.text}</small>
            {saveMessage.tone !== "success" ? (
              <RequestIdSupportText requestId={saveMessage.requestId} />
            ) : null}
          </span>
          {saveMessage.tone === "auth" && (
            <span className={styles.authLinks}>
              <Link href="/login?returnTo=%2Fdeals">Login</Link>
              <Link href="/register?returnTo=%2Fdeals">Register</Link>
            </span>
          )}
        </div>
  );
}

function DealDetailModal({
  isLive,
  liveCatalog,
  trigger,
  fallbackFocus,
  onClose,
  onFindOffers,
  ...controls
}: DealWishlistControls & {
  isLive: boolean;
  liveCatalog: LiveDealsCatalog | null;
  trigger: HTMLButtonElement;
  fallbackFocus: () => HTMLElement | null;
  onClose: () => void;
  onFindOffers: (title: string) => void;
}) {
  const { deal } = controls;
  const dealUrl = safeCheapSharkDealUrl(deal.dealUrl);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const backdropPointerDown = useRef(false);
  const focusSearchOnClose = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      // The native dialog may restore a different element after pointer activation.
      const target = !focusSearchOnClose.current && trigger.isConnected && !trigger.disabled
        ? trigger
        : fallbackFocus();
      if (target?.isConnected) target.focus({ preventScroll: !focusSearchOnClose.current });
    };
  }, [fallbackFocus, trigger]);

  const observedAt = deal.observedAtUtc ?? liveCatalog?.lastRefreshedAtUtc ?? null;

  return (
    <dialog
      ref={dialogRef}
      className={styles.modalDialog}
      aria-labelledby="deal-detail-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        backdropPointerDown.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropPointerDown.current && event.target === event.currentTarget) onClose();
        backdropPointerDown.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          "button:not(:disabled), a[href]",
        )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
        const first = stops[0];
        const last = stops.at(-1);
        const active = document.activeElement;
        if (!stops.includes(active as HTMLElement) || active === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      <div className={styles.modalSurface}>
        <div className={styles.modalHeader}>
          <div>
            <span className={styles.modalEyebrow}>
              {isLive ? "Live Offer Details" : "Curated Sample Details"}
            </span>
            <h2 id="deal-detail-title" className={styles.modalTitle}>{deal.title}</h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.modalClose}
            aria-label="Close deal details"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className={styles.modalBody}>
          <DealArtwork title={deal.title} thumbUrl={deal.thumbUrl} variant="modal" />

          <dl className={styles.modalGrid}>
            <div><dt>Store</dt><dd>{deal.store}</dd></div>
            <div><dt>{isLive ? "Current Price" : "Illustrative price"}</dt><dd>{deal.priceNew}{deal.currency ? ` (${deal.currency})` : ""}</dd></div>
            <div><dt>{isLive ? "Original Price" : "Sample reference price"}</dt><dd>{deal.priceOld}</dd></div>
            <div><dt>{isLive ? "Discount" : "Illustrative discount"}</dt><dd>{deal.discount}{isLive ? ` (${deal.status})` : ""}</dd></div>
            <div>
              <dt>{isLive ? "Steam rating" : "Sample rating"}</dt>
              <dd>{hasAvailableDealRating(deal.rating, deal.stars) ? `${deal.rating} / 5` : "Not supplied"}</dd>
            </div>
            <div>
              <dt>Metacritic</dt>
              <dd>{deal.metacriticScore ? `${deal.metacriticScore} / 100` : "Not supplied"}</dd>
            </div>
            <div>
              <dt>Stable Game ID</dt>
              <dd>{deal.gameId ?? "Curated entry"}</dd>
            </div>
            <div>
              <dt>Last Refreshed</dt>
              <dd>{isLive ? formatRefreshTimestamp(observedAt) : "Static sample"}</dd>
            </div>
          </dl>

          <p className={styles.modalAttribution}>
            {isLive ? (
              <>
                Offer data attributed to{" "}
                <a href="https://www.cheapshark.com" target="_blank" rel="noopener noreferrer">
                  CheapShark
                </a>
                . Redirects pass through CheapShark&apos;s verified deal redirect before reaching {deal.store}.
              </>
            ) : (
              "This entry comes from NEXORA's local curated sample catalog, not a live store feed."
            )}
          </p>

        </div>
        <div className={styles.modalFooter}>
          {renderWishlistFeedback(controls.saveMessage)}
          <div className={styles.modalActions}>
            {renderWishlistButtons(controls)}
            {dealUrl ? (
              <a
                className={`${styles.viewButton} ${styles.viewButtonActive}`}
                href={dealUrl}
                target="_blank"
                rel="noopener noreferrer sponsored"
              >
                ↗ Open Offer on {deal.store}
              </a>
            ) : (
              <button
                className={`${styles.viewButton} ${styles.viewButtonActive}`}
                type="button"
                onClick={() => {
                  focusSearchOnClose.current = true;
                  onFindOffers(deal.title);
                }}
              >
                Find Current Offers
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

function DealSearchQuery({ onSearch }: { onSearch: (title: string) => void }) {
  const searchParams = useSearchParams();
  const requestedTitle = (searchParams.get("title") ?? "").trim().slice(0, 80);

  useEffect(() => {
    if (!requestedTitle) return;

    let active = true;
    // Let Strict Mode's setup/cleanup replay finish before starting a request.
    queueMicrotask(() => {
      if (active) onSearch(requestedTitle);
    });
    return () => {
      active = false;
    };
  }, [onSearch, requestedTitle]);

  return null;
}

export default function DealsExplorer({
  deals,
  source,
  initialLiveCatalog,
}: DealsResult & { initialLiveCatalog?: LiveDealsCatalog }) {
  const renderSessionRevision = readAuthSessionRevision();
  const initialCatalog = typeof initialLiveCatalog === "undefined" ? null : initialLiveCatalog;
  const initialHasLive = initialCatalog?.source === "cheapshark";
  const [mode, setMode] = useState<DealsMode>(initialHasLive ? "external" : "curated");
  const [externalStatus, setExternalStatus] = useState<ExternalDealsStatus>(
    initialHasLive ? "ready" : initialCatalog ? "fallback" : "idle",
  );
  const [externalDeals, setExternalDeals] = useState<readonly GameDeal[]>(
    initialHasLive && initialCatalog ? initialCatalog.deals : [],
  );
  const [liveCatalog, setLiveCatalog] = useState<LiveDealsCatalog | null>(initialCatalog);
  const [sortBy, setSortBy] = useState<DealSortBy>("DealRating");
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [selection, setSelection] = useState<{
    deal: GameDeal;
    scope: "curated" | "external";
    trigger: HTMLButtonElement;
  } | null>(null);
  const [pageNumber, setPageNumber] = useState(0);
  const [externalTitle, setExternalTitle] = useState("");
  const [activeExternalTitle, setActiveExternalTitle] = useState("");
  const [activeFilter, setActiveFilter] = useState<DealFilter>("All Stores");
  const [searchQuery, setSearchQuery] = useState("");
  const [preferredSearchScope, setPreferredSearchScope] = useState<"live" | "loaded">("live");
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [savingDeals, setSavingDeals] = useState<Set<string>>(() => new Set());
  const [savedWishlistItems, setSavedWishlistItems] = useState<readonly WishlistItem[]>([]);
  const [wishlistSyncWarning, setWishlistSyncWarning] = useState<RequestSupportMessage | null>(null);
  const [saveMessages, setSaveMessages] = useState<Record<string, SaveMessage>>({});
  const savingDealKeys = useRef(new Set<string>());
  const savedWishlistItemsRef = useRef<readonly WishlistItem[]>([]);
  const wishlistVersion = useRef(0);
  const [wishlistSyncRevision, setWishlistSyncRevision] = useState(0);

  const storeWishlistItems = useCallback((items: readonly WishlistItem[]) => {
    savedWishlistItemsRef.current = items;
    setSavedWishlistItems(items);
  }, []);
  const previousAuthRevision = useRef(renderSessionRevision);
  const wishlistLifetime = useRef<object | null>(null);
  const previousAuthToken = useRef<string | null>(null);
  const requestVersion = useRef(0);
  const mounted = useRef(false);
  const sourcePanelRef = useRef<HTMLElement | null>(null);
  const dealDialogFallback = useCallback(() => sourcePanelRef.current, []);

  useEffect(() => {
    mounted.current = true;
    let focusFrame: number | undefined;

    if (window.location.hash === "#deal-search") {
      const input = document.getElementById("deal-search");
      if (input instanceof HTMLInputElement) {
        focusFrame = window.requestAnimationFrame(() => {
          input.scrollIntoView({ block: "center" });
          input.focus({ preventScroll: true });
        });
      }
    }

    return () => {
      mounted.current = false;
      if (focusFrame !== undefined) window.cancelAnimationFrame(focusFrame);
    };
  }, []);

  useEffect(() => {
    wishlistLifetime.current = {};
    savingDealKeys.current = new Set();
    return () => {
      wishlistLifetime.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let version = 0;

    async function refreshToken() {
      const request = ++version;
      let token = readAuthToken();
      try {
        token = token ?? await ensureAuthToken();
      } catch (error) {
        if (!active || request !== version) return;
        const details = normalizeAuthError(error);
        setAuthToken(null);
        setAuthChecked(true);
        setWishlistSyncWarning({
          text: details.message,
          requestId: details.requestId,
        });
        return;
      }

      if (!active || request !== version) return;
      const revision = readAuthSessionRevision();
      const sessionChanged = previousAuthRevision.current !== revision;
      if (sessionChanged) {
        previousAuthRevision.current = revision;
        savingDealKeys.current = new Set();
        setSavingDeals(new Set());
      }
      if (sessionChanged || previousAuthToken.current !== token) {
        previousAuthToken.current = token;
        wishlistVersion.current += 1;
        storeWishlistItems([]);
        setSaveMessages({});
        setWishlistSyncWarning(null);
      }
      setAuthToken(token);
      setAuthChecked(true);
    }

    function handleAuthChange() {
      void refreshToken();
    }

    void refreshToken();
    window.addEventListener("storage", handleAuthChange);
    window.addEventListener(AUTH_STATE_EVENT, handleAuthChange);

    return () => {
      active = false;
      window.removeEventListener("storage", handleAuthChange);
      window.removeEventListener(AUTH_STATE_EVENT, handleAuthChange);
    };
  }, [storeWishlistItems]);

  useEffect(() => {
    if (!authChecked || !authToken) return;

    let active = true;
    const token = authToken;
    const version = wishlistVersion.current;
    const sessionRevision = renderSessionRevision;
    const isCurrent = () => active && sessionRevision === readAuthSessionRevision()
      && version === wishlistVersion.current && savingDealKeys.current.size === 0;

    async function syncSavedWishlist() {
      if (!isCurrent()) return;
      setWishlistSyncWarning(null);
      try {
        const result = await withWishlistAuthRetry(token, getMyWishlist, { sessionRevision, isCurrent });
        if (!isCurrent()) return;
        assertAuthSessionRevision(result.sessionRevision);
        setAuthToken(result.token);
        storeWishlistItems(result.value);
      } catch (error) {
        if (!isCurrent() || isAuthSessionInvalidatedError(error)) return;
        const details = protectedWishlistError(error);
        if (details.status === 401) {
          clearAuthToken();
          setAuthToken(null);
          storeWishlistItems([]);
          setWishlistSyncWarning({
            text: "Please sign in again to sync saved deals.",
            requestId: details.requestId,
          });
          return;
        }
        setWishlistSyncWarning({
          text: details.message,
          requestId: details.requestId,
        });
      }
    }

    void syncSavedWishlist();
    return () => {
      active = false;
    };
  }, [authChecked, authToken, externalDeals, externalStatus, mode, renderSessionRevision, storeWishlistItems, wishlistSyncRevision]);

  const visibleDeals = mode === "external" && externalStatus === "ready" ? externalDeals : deals;
  const isExternalReady = mode === "external" && externalStatus === "ready";
  const isExternalLoading = mode === "external" && externalStatus === "loading";
  const isExternalFallback = mode === "external" && externalStatus === "fallback";
  const displayedDealScope = isExternalReady ? "external" : "curated";
  const filteredDeals = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return visibleDeals.filter((deal) => {
      const matchesSearch =
        !normalizedQuery ||
        deal.title.toLowerCase().includes(normalizedQuery) ||
        deal.store.toLowerCase().includes(normalizedQuery) ||
        deal.category.toLowerCase().includes(normalizedQuery);

      if (!matchesSearch) return false;
      if (activeFilter === "All Stores") return true;
      if (activeFilter === "Under $10") return deal.priceValue < 10;
      if (activeFilter === "50%+ Off") return deal.discountValue >= 50;
      if (activeFilter === "Free offers") return deal.priceValue === 0;
      return deal.store === activeFilter;
    });
  }, [activeFilter, searchQuery, visibleDeals]);

  const loadLiveCatalog = useCallback(async (options: {
    title: string;
    sortBy: DealSortBy;
    storeId: string;
    pageNumber?: number;
    preserveDisplayedFilters?: boolean;
  }) => {
    const currentRequest = ++requestVersion.current;
    const normalizedTitle = options.title.trim();
    setExternalStatus("loading");
    setActiveExternalTitle(normalizedTitle);
    if (!options.preserveDisplayedFilters) {
      setActiveFilter("All Stores");
      setSearchQuery("");
    }

    const catalog = await getLiveDeals({
      pageSize: LIVE_PAGE_SIZE,
      pageNumber: options.pageNumber ?? 0,
      title: normalizedTitle || undefined,
      sortBy: options.sortBy,
      desc: options.sortBy === "Price" || options.sortBy === "Title" ? false : true,
      storeId: options.storeId || undefined,
    });
    if (!mounted.current || currentRequest !== requestVersion.current) return;

    setLiveCatalog(catalog);
    setPageNumber(options.pageNumber ?? 0);
    if (catalog.source === "cheapshark") {
      setExternalDeals(catalog.deals);
      setExternalStatus("ready");
    } else {
      setExternalDeals([]);
      setExternalStatus("fallback");
    }
  }, []);

  const loadExternalDeals = useCallback(async (title: string) => {
    const currentRequest = ++requestVersion.current;
    const normalizedTitle = title.trim();
    setExternalStatus("loading");
    setActiveExternalTitle(normalizedTitle);
    setActiveFilter("All Stores");
    setSearchQuery("");

    const result = await getExternalDeals({
      pageSize: 12,
      title: normalizedTitle || undefined,
    });
    if (!mounted.current || currentRequest !== requestVersion.current) return;

    setPageNumber(0);
    setSortBy("DealRating");
    setSelectedStoreId("");
    if (result.source === "external-api") {
      setExternalDeals(result.deals);
      setExternalStatus("ready");
    } else {
      setExternalDeals([]);
      setExternalStatus("fallback");
    }
  }, []);

  const searchExternalTitle = useCallback((title: string) => {
    setMode("external");
    setExternalTitle(title);
    void loadExternalDeals(title);
  }, [loadExternalDeals]);

  function findCurrentOffers(title: string) {
    searchExternalTitle(title);
    // The source panel exists in both modes, including while its input is disabled.
    sourcePanelRef.current?.scrollIntoView({ block: "center" });
    sourcePanelRef.current?.focus({ preventScroll: true });
  }

  function selectMode(nextMode: DealsMode) {
    if (nextMode === "curated") {
      requestVersion.current += 1;
      setMode("curated");
      setActiveFilter("All Stores");
      setSearchQuery("");
      return;
    }

    setMode("external");
    void loadExternalDeals(externalTitle);
  }

  function submitExternalSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadLiveCatalog({ title: externalTitle, sortBy, storeId: selectedStoreId });
  }

  function clearExternalSearch() {
    setExternalTitle("");
    void loadLiveCatalog({ title: "", sortBy, storeId: selectedStoreId });
  }

  function handleSortChange(nextSort: DealSortBy) {
    setSortBy(nextSort);
    setMode("external");
    void loadLiveCatalog({ title: externalTitle, sortBy: nextSort, storeId: selectedStoreId });
  }

  function handleStoreFilterChange(nextStoreId: string) {
    setSelectedStoreId(nextStoreId);
    setMode("external");
    void loadLiveCatalog({ title: externalTitle, sortBy, storeId: nextStoreId });
  }

  function browseLivePage(nextPage: number) {
    void loadLiveCatalog({
      title: activeExternalTitle, sortBy, storeId: selectedStoreId,
      pageNumber: nextPage, preserveDisplayedFilters: true,
    });
  }

  function toggleDealAlert(deal: GameDeal) {
    return saveDeal(deal, true);
  }

  async function saveDeal(deal: GameDeal, changeAlert = false) {
    const key = dealStateKey(displayedDealScope, deal);
    const operationKey = wishlistOperationKey(deal);
    const lifetime = wishlistLifetime.current;
    const locks = savingDealKeys.current;
    const sessionRevision = renderSessionRevision;
    if (!lifetime || !mounted.current || sessionRevision !== readAuthSessionRevision()) return;
    if (locks.has(operationKey)) return;
    if (!changeAlert && findMatchingWishlistItem(deal, savedWishlistItemsRef.current)) return;

    // Save and Alert share a lock across feed scopes, acquired before auth awaits.
    locks.add(operationKey);
    const ownsLock = () => mounted.current && wishlistLifetime.current === lifetime
      && savingDealKeys.current === locks && locks.has(operationKey);
    const isCurrent = () => ownsLock() && sessionRevision === readAuthSessionRevision();
    wishlistVersion.current += 1;
    setSavingDeals((current) => new Set(current).add(operationKey));
    setSaveMessages((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });

    try {
      const token = await ensureAuthToken({ operation: { sessionRevision, isCurrent } });
      if (!isCurrent()) return;
      setAuthChecked(true);
      if (!token) {
        setAuthToken(null);
        storeWishlistItems([]);
        setSaveMessages((current) => ({
          ...current,
          [key]: {
            tone: "auth",
            text: "Sign in, then retry saving this deal or enabling its wishlist alert.",
          },
        }));
        return;
      }

      setAuthToken(token);
      const existingItem = findMatchingWishlistItem(deal, savedWishlistItemsRef.current);
      let postedItem: WishlistItem | undefined;
      const result = await withWishlistAuthRetry(token, async (activeToken) => {
        if (existingItem) {
          return changeAlert
            ? updateMyWishlistAlert(activeToken, existingItem.id, {
              alertActive: !existingItem.alertActive,
            })
            : existingItem;
        }

        try {
          // A successful idempotent POST may return an existing paused item.
          // Keep it across auth retry so a PATCH 401 does not repeat the POST.
          const item = postedItem ?? await addMyWishlistItem(activeToken, wishlistPayloadFor(deal));
          if (!isCurrent()) throw new AuthSessionInvalidatedError();
          postedItem = item;
          return changeAlert && !item.alertActive
            ? updateMyWishlistAlert(activeToken, item.id, { alertActive: true })
            : item;
        } catch (error) {
          if (!isCurrent()) throw new AuthSessionInvalidatedError();
          if (protectedWishlistError(error).status !== 409) throw error;
          // Another tab or a not-yet-completed sync may already have saved it.
          const items = await getMyWishlist(activeToken);
          if (!isCurrent()) throw new AuthSessionInvalidatedError();
          const item = findMatchingWishlistItem(deal, items);
          if (!item) throw error;
          return changeAlert && !item.alertActive
            ? updateMyWishlistAlert(activeToken, item.id, { alertActive: true })
            : item;
        }
      }, { sessionRevision, isCurrent });
      const currentToken = readAuthToken();
      if (!isCurrent() || !currentToken) return;
      assertAuthSessionRevision(result.sessionRevision);
      const savedItem = result.value;
      setAuthToken(currentToken);
      // Invalidate any GET started before this mutation completed.
      wishlistVersion.current += 1;
      const current = savedWishlistItemsRef.current;
      storeWishlistItems(current.some((item) => item.id === savedItem.id)
        ? current.map((item) => item.id === savedItem.id ? savedItem : item)
        : [...current, savedItem]);
      setSaveMessages((current) => ({
        ...current,
        [key]: {
          tone: "success",
          text: `${savedItem.title} is in your personal wishlist. Its wishlist alert is ${savedItem.alertActive ? "enabled" : "paused"}.`,
        },
      }));
    } catch (error) {
      if (!isCurrent() || isAuthSessionInvalidatedError(error)) return;
      setAuthChecked(true);
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        clearAuthToken();
        setAuthToken(null);
        storeWishlistItems([]);
      }
      setSaveMessages((current) => ({
        ...current,
        [key]: {
          tone: details.status === 401 ? "auth" : "error",
          text: details.status === 401
            ? "Your session ended. Sign in again, then retry this wishlist update."
            : `${details.message} You can retry from this card.`,
          requestId: details.requestId,
        },
      }));
    } finally {
      const releaseUI = ownsLock();
      locks.delete(operationKey);
      if (releaseUI) {
        setSavingDeals((current) => {
          const next = new Set(current);
          next.delete(operationKey);
          return next;
        });
        // Reconcile after any sync suppressed during the operation or token retry.
        setWishlistSyncRevision((current) => current + 1);
      }
    }
  }

  function resetFilters() {
    setActiveFilter("All Stores");
    setSearchQuery("");
  }

  function wishlistState(deal: GameDeal, scope: "curated" | "external") {
    const saved = findMatchingWishlistItem(deal, savedWishlistItems);
    return {
      deal,
      alertIsSet: saved?.alertActive ?? false,
      isSaved: Boolean(saved),
      isSaving: savingDeals.has(wishlistOperationKey(deal)),
      saveMessage: saveMessages[dealStateKey(scope, deal)],
    };
  }
  function closeOnFocusLeave(event: FocusEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }

  function closeOnEscape(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    event.currentTarget.open = false;
    event.currentTarget.querySelector("summary")?.focus();
  }

  const displayedCatalog = isExternalReady && liveCatalog?.deals === externalDeals ? liveCatalog : null;
  const showingProviderSearch = mode === "external" && preferredSearchScope === "live";
  const providerStores = mode === "external" ? liveCatalog?.availableStores ?? [] : [];
  const selectedStore = providerStores.find((store) => store.id === selectedStoreId);
  const loadedFilters = providerStores.length > 0
    ? dealFilters.filter((filter) => filter === "All Stores" || filter === "Under $10" || filter === "50%+ Off" || filter === "Free offers" || filter === activeFilter)
    : dealFilters;
  const sourceLabel = isExternalReady
    ? `CheapShark · USD${displayedCatalog ? ` · ${displayedCatalog.cacheState}` : ""}`
    : isExternalLoading ? "Checking CheapShark · Showing curated samples"
      : source === "api" ? "Backend sample · Illustrative prices" : "Bundled sample · Illustrative prices";
  const showProviderWarning = isExternalFallback || (mode === "curated" && liveCatalog?.source === "unavailable");
  const searchLabel = showingProviderSearch ? "Search live CheapShark offers" : "Filter displayed deals";

  return (
    <>
      <Suspense fallback={null}>
        <DealSearchQuery onSearch={searchExternalTitle} />
      </Suspense>
      {selection ? (
        <DealDetailModal
          {...wishlistState(selection.deal, selection.scope)}
          onSave={saveDeal}
          onToggleAlert={toggleDealAlert}
          liveCatalog={displayedCatalog}
          isLive={selection.scope === "external"}
          trigger={selection.trigger}
          fallbackFocus={dealDialogFallback}
          onClose={() => setSelection(null)}
          onFindOffers={(title) => {
            setSelection(null);
            setPreferredSearchScope("live");
            findCurrentOffers(title);
          }}
        />
      ) : null}
      <section ref={sourcePanelRef} tabIndex={-1} className={styles.sourcePanel} aria-label="Deal source selection">
        <header className={styles.routeHero}>
          <h1 id="deals-title" className={styles.title}>Game <span>Deals</span></h1>
          <label className={styles.sourceChoice}>
            <span className="sr-only">Deal catalog source</span>
            {isExternalReady ? <span className={styles.liveIndicator} aria-hidden="true" /> : null}
            <select className={styles.sourceSelect} value={mode}
              onChange={(event) => selectMode(event.target.value as DealsMode)}>
              <option value="external" disabled={isExternalLoading}>Live Offers</option>
              <option value="curated">Curated Sample</option>
            </select>
          </label>
        </header>

        <div className={styles.toolbar}>
          <form className={styles.searchCapsule} onSubmit={(event) => {
            if (showingProviderSearch && !isExternalLoading) submitExternalSearch(event);
            else event.preventDefault();
          }}>
            <svg className={styles.searchIcon} viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="9" cy="9" r="5.4" />
              <path d="M13.2 13.2 17 17" strokeLinecap="round" />
            </svg>
            <label className="sr-only" htmlFor="deal-search">{searchLabel}</label>
            <input
              className={styles.searchInput}
              id="deal-search"
              type="search"
              value={showingProviderSearch ? externalTitle : searchQuery}
              maxLength={showingProviderSearch ? 80 : undefined}
              placeholder={showingProviderSearch ? "Search games…" : "Filter shown games…"}
              onChange={(event) => showingProviderSearch ? setExternalTitle(event.target.value) : setSearchQuery(event.target.value)}
            />
            {showingProviderSearch ? (
              <button className={styles.searchSubmit} type="submit" aria-label="Search live offers" disabled={isExternalLoading}>
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M4 10h12m-5-5 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : null}
          </form>

          <div className={styles.toolbarFilters}>
            <details className={styles.filters} onBlur={closeOnFocusLeave} onKeyDown={closeOnEscape}>
              <summary className={styles.filterToggle} aria-label="Filters" title="Filters">
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M3 5h14M3 10h14M3 15h14M7 3v4m6 1v4m-5 1v4" strokeLinecap="round" />
                </svg>
              </summary>
              <div className={styles.filterOptions}>
                {mode === "external" ? (
                  <label className={styles.selectControl}>
                    Search scope
                    <select className={styles.input} value={preferredSearchScope}
                      onChange={(event) => setPreferredSearchScope(event.target.value as "live" | "loaded")}>
                      <option value="live">Live offers</option>
                      <option value="loaded">Displayed deals</option>
                    </select>
                  </label>
                ) : null}
                {providerStores.length > 0 ? (
                  <label className={styles.selectControl} htmlFor="live-deal-store">
                    Store
                    <select className={styles.input} id="live-deal-store" value={selectedStoreId} disabled={isExternalLoading}
                      onChange={(event) => handleStoreFilterChange(event.target.value)}>
                      <option value="">All active stores</option>
                      {providerStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                    </select>
                  </label>
                ) : null}
                <div className={styles.filterChips} role="group" aria-label="Filter displayed deals">
                  <span>Filter this page</span>
                  {loadedFilters.map((filter) => (
                    <button className={activeFilter === filter ? `${styles.chip} ${styles.chipActive}` : styles.chip}
                      type="button" aria-pressed={activeFilter === filter} key={filter} onClick={() => setActiveFilter(filter)}>
                      {filter === "All Stores" ? "All displayed deals" : filter}
                    </button>
                  ))}
                </div>
              </div>
            </details>
            {mode === "external" ? (
              <details className={styles.filters} onBlur={closeOnFocusLeave} onKeyDown={closeOnEscape}>
                <summary className={styles.filterToggle} aria-label="Sort" title="Sort">
                  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <path d="M6 16V4L3 7m3-3 3 3m5-3v12l-3-3m3 3 3-3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </summary>
                <div className={styles.filterOptions}>
                  <label className={styles.selectControl} htmlFor="live-deal-sort">
                    Sort by
                    <select className={styles.input} id="live-deal-sort" value={sortBy} disabled={isExternalLoading}
                      onChange={(event) => handleSortChange(event.target.value as DealSortBy)}>
                      {dealSortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </label>
                </div>
              </details>
            ) : null}
          </div>
        </div>

        <div className={styles.catalogBar}>
          <span className={styles.resultsCount} role="status"><strong>{filteredDeals.length}</strong> displayed deals</span>
          <div className={styles.sourceTop}>
            <div className={styles.sourceStatus} role="status">
              <span>{sourceLabel}</span>
              {displayedCatalog?.lastRefreshedAtUtc ? (
                <span>Checked {formatRefreshTimestamp(displayedCatalog.lastRefreshedAtUtc)}</span>
              ) : null}
            </div>
            {mode === "external" ? (
              <button type="button" className={styles.refreshButton} aria-label="Refresh live feed" title="Refresh live feed"
                disabled={isExternalLoading}
                onClick={() => void loadLiveCatalog({ title: externalTitle, sortBy, storeId: selectedStoreId })}>
                <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M15 7a6 6 0 1 0 1 6M15 3v4h-4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : null}
          </div>
          {isExternalReady || isExternalLoading ? (
            <nav className={styles.pagination} aria-label="Live offer pages">
              <button className={styles.ghostButton} type="button" disabled={isExternalLoading || pageNumber === 0}
                onClick={() => browseLivePage(pageNumber - 1)} aria-label="Previous page">‹</button>
              <span>Page {pageNumber + 1}</span>
              <button className={styles.ghostButton} type="button"
                disabled={isExternalLoading || pageNumber >= LAST_LIVE_PAGE || externalDeals.length < LIVE_PAGE_SIZE}
                onClick={() => browseLivePage(pageNumber + 1)} aria-label="Next page">›</button>
            </nav>
          ) : null}
        </div>

        {((mode === "external" && activeExternalTitle) || searchQuery || selectedStore || activeFilter !== "All Stores") ? (
          <div className={styles.appliedSearches} aria-label="Applied filters">
            {mode === "external" && activeExternalTitle ? (
              <button type="button" className={styles.chip} aria-label="Clear live search"
                disabled={isExternalLoading} onClick={clearExternalSearch}>Live: {activeExternalTitle} <span aria-hidden="true">×</span></button>
            ) : null}
            {searchQuery ? (
              <button type="button" className={styles.chip} aria-label="Clear displayed deal filter"
                onClick={() => setSearchQuery("")}>Shown: {searchQuery} <span aria-hidden="true">×</span></button>
            ) : null}
            {selectedStore ? (
              <button type="button" className={styles.chip} aria-label={`Clear store filter: ${selectedStore.name}`}
                disabled={isExternalLoading} onClick={() => handleStoreFilterChange("")}>{selectedStore.name} <span aria-hidden="true">×</span></button>
            ) : null}
            {activeFilter !== "All Stores" ? (
              <button type="button" className={styles.chip} aria-label={`Clear displayed filter: ${activeFilter}`}
                onClick={() => setActiveFilter("All Stores")}>{activeFilter} <span aria-hidden="true">×</span></button>
            ) : null}
          </div>
        ) : null}

        {displayedCatalog?.cacheState === "stale" && displayedCatalog.notice ? (
          <p className={styles.sourceNotice} role="status">{displayedCatalog.notice}</p>
        ) : null}

        {showProviderWarning && (
          <div className={styles.feedWarning}>
            <p role="status"><strong>Live provider unavailable</strong> · Showing illustrative sample prices.</p>
            <button className={styles.ghostButton} type="button" onClick={() => {
              setMode("external");
              void loadLiveCatalog({ title: externalTitle, sortBy, storeId: selectedStoreId });
            }}>Retry live offers</button>
          </div>
        )}

      </section>

      <section className={styles.resultsMain} aria-label={isExternalReady ? "Live game offers" : "Curated sample deals"}>
        {wishlistSyncWarning && (
          <UxStatePanel
            className="ux-state--compact deals-wishlist-sync-warning"
            description={(
              <>
                {wishlistSyncWarning.text} Deal browsing still works; saved markers and alert settings describe only the last successful account sync and may be incomplete until a later sync succeeds.
                <RequestIdSupportText requestId={wishlistSyncWarning.requestId} />
              </>
            )}
            role="status"
            title="Saved-deal sync unavailable"
            tone="unavailable"
          />
        )}
        <div className={styles.grid} aria-busy={isExternalLoading}>
          {isExternalLoading && (
            <UxStatePanel
              className="ux-state--grid"
              description={<>Waiting for the live CheapShark provider response.<UxSkeleton lines={2} /></>}
              role="status"
              title="Loading live offers"
              tone="loading"
            />
          )}
          {filteredDeals.map((deal) => (
            <DealCard
              {...wishlistState(deal, displayedDealScope)}
              onSave={saveDeal}
              onToggleAlert={toggleDealAlert}
              key={dealStateKey(displayedDealScope, deal)}
              isLive={isExternalReady}
              onViewDetails={(selected, trigger) => setSelection({ deal: selected, trigger, scope: displayedDealScope })}
            />
          ))}
          {isExternalReady && externalDeals.length === 0 && (
            <UxStatePanel
              className="ux-state--grid deals-empty"
              description={activeExternalTitle
                ? <>CheapShark returned no displayed offers for “{activeExternalTitle}”. Try another title or load the full live feed.</>
                : "CheapShark returned no displayed offers for this filter combination. Reset filters or switch to Curated Sample."}
              role="status"
              title="No live offers found"
              tone="empty"
            >
              {activeExternalTitle ? <button className="ux-state__action" type="button" onClick={clearExternalSearch}>Load all live offers</button> : null}
              <button className="ux-state__action ux-state__action--quiet" type="button" onClick={() => selectMode("curated")}>View curated sample</button>
            </UxStatePanel>
          )}
          {!isExternalReady && visibleDeals.length === 0 && !isExternalLoading && (
            <UxStatePanel className="ux-state--grid deals-empty" tone="empty" role="status"
              title="No curated deals available"
              description="This feed has no deals to display right now. Check again or browse live CheapShark offers.">
              <ProductFeedRetry label="deals" />
              <button className="ux-state__action" type="button" onClick={() => selectMode("external")}>Browse live offers</button>
            </UxStatePanel>
          )}
          {visibleDeals.length > 0 && filteredDeals.length === 0 && (
            <UxStatePanel
              className="ux-state--grid deals-empty"
              description={<>No deals in the currently displayed set match {searchQuery.trim() ? <>“{searchQuery.trim()}” and </> : null}the <strong>{activeFilter}</strong> filter. Reset it to show the full loaded set.</>}
              role="status"
              title="No matching deal signals"
              tone="empty"
            >
              <button className="ux-state__action" type="button" onClick={resetFilters}>Reset search and filters</button>
            </UxStatePanel>
          )}
        </div>
      </section>
      <footer className={styles.catalogFooter}>
        {isExternalReady ? (
          <span>Offers from <a href="https://www.cheapshark.com" target="_blank" rel="noopener noreferrer">CheapShark</a> · USD</span>
        ) : <span>Curated prices are illustrative.</span>}
        {authChecked && !authToken && (
          <div className={styles.guestNote}>
            <span>Sign in to save deals and manage alerts</span>
            <Link href="/login?returnTo=%2Fdeals">Sign in</Link>
            <Link href="/register?returnTo=%2Fdeals">Register</Link>
          </div>
        )}
        <div className={styles.sentinelPlacement}><SentinelButton /></div>
      </footer>
    </>
  );
}
