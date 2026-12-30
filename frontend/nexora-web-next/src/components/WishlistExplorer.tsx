"use client";

import Link from "next/link";
import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import DealArtwork from "@/components/DealArtwork";
import AddWishlistItemForm, { type AddWishlistItemFormMessage, type AddWishlistItemSubmissionResult } from "@/components/AddWishlistItemForm";
import { ProductFeedRetry } from "@/components/ProductFeedNotice";
import RequestIdSupportText from "@/components/RequestIdSupportText";
import UxStatePanel, { UxSkeleton } from "@/components/UxStatePanel";
import {
  wishlistFilters,
  type WishlistAlertEvaluation,
  type WishlistAlertEvent,
  type WishlistFilter,
  type WishlistItem,
  type WishlistPriceHistoryPoint,
  type WishlistPriority,
} from "@/data/wishlist";
import type { WishlistResult } from "@/lib/api";
import { normalizeAuthError } from "@/lib/auth";
import {
  AUTH_STATE_EVENT,
  clearAuthToken,
  ensureAuthToken,
  assertAuthSessionRevision,
  isAuthSessionInvalidatedError,
  readAuthSessionRevision,
  readAuthToken,
  withAuthSessionRetry,
} from "@/lib/auth-client";
import { normalizeTargetPriceInput } from "@/lib/target-price";
import { wishlistCardIdentity } from "@/lib/wishlist-card-identity";
import NotificationPreferencesPanel from "@/components/NotificationPreferencesPanel";
import styles from "@/components/WishlistProduct.module.css";
import {
  addMyWishlistItem,
  deleteMyWishlistItem,
  getMyWishlist,
  getMyWishlistAlertEvents,
  getMyWishlistPriceHistory,
  normalizeUserWishlistError,
  refreshMyWishlistPrices,
  updateMyWishlistAlert,
  withWishlistAuthRetry,
  type AddWishlistItemPayload,
  type UpdateWishlistAlertPayload,
} from "@/lib/user-wishlist";

type WishlistView = "checking" | "public" | "personal" | "offline";
type ItemMessage = {
  kind: "success" | "error";
  text: string;
  requestId?: string | null;
  itemId?: number;
  itemTitle?: string;
  retryLabel?: string;
  retry?: () => void;
};
type PriceHistoryState = "idle" | "loading" | "loaded" | "unavailable";

const PRICE_HISTORY_REQUEST_LIMIT = 15;
function protectedWishlistError(error: unknown) {
  const wishlistError = normalizeUserWishlistError(error);
  if (wishlistError.code !== "unknown_error") return wishlistError;

  const authError = normalizeAuthError(error);
  return authError.code === "unknown_error" ? wishlistError : authError;
}

async function requestCurrentWishlistSnapshot<T>(
  token: string,
  request: (activeToken: string) => Promise<T>,
  isCurrent: () => boolean,
): Promise<{ value: T; token: string; sessionRevision: number }> {
  // The synchronous classifier checks freshness at the final recovery decision,
  // after rejection has propagated beyond the inner request guard.
  return withAuthSessionRetry(token, async (activeToken) => {
    if (!isCurrent()) throw new Error("The wishlist snapshot was superseded.");
    try {
      return await request(activeToken);
    } catch (error) {
      if (!isCurrent()) throw new Error("The wishlist snapshot was superseded.");
      throw error;
    }
  }, (error) => normalizeUserWishlistError(error).status === 401 && isCurrent(),
  { sessionRevision: readAuthSessionRevision(), isCurrent });
}

const wishlistPriorities: readonly WishlistPriority[] = ["high", "medium", "low"];

function alertsFor(items: readonly WishlistItem[]): Record<number, boolean> {
  return Object.fromEntries(items.map((item) => [item.id, item.alertActive]));
}

function alertEvaluationFor(item: WishlistItem): WishlistAlertEvaluation {
  if (item.alertEvaluation) return item.alertEvaluation;
  if (!item.alertActive) {
    return {
      targetReached: false,
      state: "paused",
      message: "Alert is paused.",
    };
  }
  return {
    targetReached: false,
    state: "not-evaluable",
    message: "Alert status will appear after backend evaluation.",
  };
}

function formatAlertEventTime(createdAt: string) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "Recent";

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function priceHistorySourceLabel(source: string) {
  const knownSources: Record<string, string> = {
    "wishlist-create": "User-entered (unverified)",
    "alert-update": "Alert update (unverified)",
    "price-refresh": "Price refresh (unverified)",
    "stored-provider": "Stored snapshot (unverified)",
    "cheapshark-provider": "Earlier CheapShark refresh (unverified)",
    "cheapshark-refresh": "CheapShark",
    "cheapshark-scheduled": "CheapShark scheduled check",
  };
  if (knownSources[source]) return knownSources[source];

  const readable = source.replace(/[-_]+/g, " ").trim();
  return readable
    ? readable.charAt(0).toUpperCase() + readable.slice(1)
    : "Price snapshot";
}

function knownWishlistCurrency(value?: string | null) {
  const currency = value?.trim().toUpperCase();
  return currency && Intl.supportedValuesOf("currency").includes(currency) ? currency : null;
}

function isVerifiedObservationSource(source?: string | null): boolean {
  return source === "cheapshark-refresh" || source === "cheapshark-scheduled";
}

function observationTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const date = value.slice(0, 10);
  const calendarDay = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(calendarDay.getTime()) && calendarDay.toISOString().slice(0, 10) === date ? time : null;
}

function comparablePriceHistory(points: readonly WishlistPriceHistoryPoint[]) {
  const verified = points.filter((point) => isVerifiedObservationSource(point.source));
  const observations = verified.flatMap((point) => {
    const time = observationTime(point.observedAt);
    const currency = knownWishlistCurrency(point.currency);
    if (time === null || !currency || point.priceAmount === null || !Number.isFinite(point.priceAmount) || point.priceAmount < 0) return [];
    return [{ point, time, currency, amount: point.priceAmount }];
  }).toSorted((a, b) => a.time - b.time);
  const currencies = [...new Set(observations.map((observation) => observation.currency))];
  const hasMixedCurrencies = currencies.length > 1;
  const comparable = hasMixedCurrencies ? [] : observations;
  const first = comparable[0];
  const last = comparable.at(-1);
  const span = first && last ? last.time - first.time : 0;
  const low = comparable.reduce<(typeof comparable)[number] | null>((min, current) => !min || current.amount < min.amount ? current : min, null);
  const high = comparable.reduce<(typeof comparable)[number] | null>((max, current) => !max || current.amount > max.amount ? current : max, null);
  return { points: comparable, low, high, first, last, span, verifiedCount: verified.length,
    excludedVerifiedCount: verified.length - observations.length, currencies, hasMixedCurrencies };
}

type ComparablePriceHistory = ReturnType<typeof comparablePriceHistory>;

function HistorySparkline({ history }: { history: ComparablePriceHistory }) {
  const { points, low, high, first, span } = history;
  if (!first || !low || !high || points.length < 2 || span === 0) return null;
  const range = high.amount - low.amount;
  const coordinates = points.map(({time,amount}) =>
    `${2 + (time - first.time) / span * 116},${range === 0 ? 16 : 28 - (amount - low.amount) / range * 24}`);
  return (
    <svg className={styles.sparkline} viewBox="0 0 120 32" role="img"
      aria-label={`${points.length} verified ${first.currency} price observations`}
      preserveAspectRatio="none">
      <polyline points={coordinates.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      {coordinates.map((coordinate, index) => {
        const [cx, cy] = coordinate.split(",");
        return <circle key={points[index].point.id} cx={cx} cy={cy} r="1.6" fill="currentColor" />;
      })}
    </svg>
  );
}

function historyExplanation(history: ComparablePriceHistory) {
  if (history.hasMixedCurrencies) return `Mixed currencies (${history.currencies.join(", ")}). A combined price trend is unavailable.`;
  if (!history.verifiedCount) return "Only unverified prices have been recorded.";
  if (!history.points.length) return "The provider snapshots do not have a comparable price, known currency and valid timestamp.";
  if (history.points.length === 1) return "One comparable price observation has been recorded so far.";
  if (!history.span) return "The comparable prices share a timestamp.";
  return null;
}

function PriceHistoryPanel({ itemId, itemTitle, onLoad, points, history, state }: {
  itemId: number;
  itemTitle: string;
  onLoad: () => void;
  points: readonly WishlistPriceHistoryPoint[];
  history: ComparablePriceHistory;
  state: PriceHistoryState;
}) {
  const headingId = `wishlist-price-history-${itemId}`;
  const explanation = historyExplanation(history);
  const timeline = points.toSorted((a, b) => (observationTime(b.observedAt) ?? -Infinity) - (observationTime(a.observedAt) ?? -Infinity));

  return (
    <section className={styles.detailSection} aria-labelledby={headingId}>
      <h3 id={headingId}>Recorded price history</h3>
      {state === "idle" ? (
        <button className={styles.control} type="button" aria-label={`View price history for ${itemTitle}`} onClick={onLoad}>View history</button>
      ) : null}
      {state === "loading" ? <p role="status">Loading price history…</p> : null}
      {state === "unavailable" ? (
        <div role="status">
          <p>Price history is unavailable.</p>
          <button className={styles.control} type="button" aria-label={`Retry price history for ${itemTitle}`} onClick={onLoad}>Retry history</button>
        </div>
      ) : null}
      {state === "loaded" && !points.length ? <p role="status">No snapshots yet.</p> : null}
      {state === "loaded" && points.length ? (
        <>
          <p role="status">{explanation ?? `${history.points.length} comparable ${history.first?.currency} observations.`}</p>
          {history.excludedVerifiedCount ? (
            <p>{history.excludedVerifiedCount} provider snapshot(s) lacked a comparable amount, known currency or valid timestamp.</p>
          ) : null}
          <HistorySparkline history={history} />
          {history.low && history.high && history.last ? (
            <dl className={styles.historyStats}>
              <div><dt>Latest comparable</dt><dd>{history.last.point.priceLabel}</dd></div>
              <div><dt>Lowest comparable</dt><dd>{history.low.point.priceLabel}</dd></div>
              <div><dt>Highest comparable</dt><dd>{history.high.point.priceLabel}</dd></div>
            </dl>
          ) : null}
          <ol className={styles.historyTimeline} aria-label="Recorded snapshots, newest first">
            {timeline.map((point) => (
              <li key={point.id}>
                <strong>{point.priceLabel} · {knownWishlistCurrency(point.currency) ?? "Currency unknown"}</strong>
                <span>{priceHistorySourceLabel(point.source)}</span>
                {observationTime(point.observedAt) === null ? <span>Timestamp unavailable</span> :
                  <time dateTime={point.observedAt}>{formatAlertEventTime(point.observedAt)}</time>}
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </section>
  );
}

function WishlistDialog({ title, trigger, fallbackId, onClose, children }: {
  title: string;
  trigger: HTMLButtonElement;
  fallbackId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const revision = readAuthSessionRevision();
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      queueMicrotask(() => {
        if (!dialog.open && revision === readAuthSessionRevision()) {
          const target = trigger.isConnected ? trigger : fallbackId ? document.getElementById(fallbackId) : null;
          target?.focus({ preventScroll: true });
        }
      });
    };
  }, [fallbackId, trigger]);

  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="wishlist-dialog-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, select, a[href], summary")]
          .filter((element) => !element.matches(":disabled") && element.tabIndex >= 0 && element.getClientRects().length);
        const first = controls[0];
        const last = controls.at(-1);
        if (document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}>
      <header className={styles.dialogHeader}>
        <h2 id="wishlist-dialog-title">{title}</h2>
        <button type="button" className={styles.iconButton} aria-label="Close wishlist dialog"
          ref={closeRef} onClick={onClose}>×</button>
      </header>
      <div className={styles.dialogBody}>{children}</div>
    </dialog>
  );
}

function savedTargetReached(item: WishlistItem) {
  return item.alertActive && item.alertEvaluation?.state === "target-reached"
    && item.alertEvaluation.targetReached && isVerifiedObservationSource(item.priceSource);
}

function wishlistWorkspaceStats(items: readonly WishlistItem[], personal: boolean) {
  if (!personal) return [
    { label: "Preview games", value: items.length },
    { label: "Sample price drops", value: items.filter((item) => item.status === "price-drop").length },
  ];
  return [
    { label: "Saved games", value: items.length },
    { label: "Active alerts", value: items.filter((item) => item.alertActive).length },
    { label: "Recorded price drops", value: items.filter((item) => item.status === "price-drop" && isVerifiedObservationSource(item.priceSource)).length },
    { label: "Targets reached", value: items.filter(savedTargetReached).length },
  ];
}

function compactAlertLabel(item: WishlistItem) {
  const evaluation = alertEvaluationFor(item);
  if (!item.alertActive || evaluation.state === "paused") return "Alert paused";
  if (savedTargetReached(item)) return "Target reached";
  return evaluation.state === "watching" ? "Watching" : "Awaiting verified price";
}

function WishlistPrices({ item, personal }: { item: WishlistItem; personal: boolean }) {
  return (
    <dl className={styles.prices}>
      <div className={styles.recordedPrice}>
        <dt>{personal ? "Current recorded" : "Preview price"}</dt>
        <dd>{item.currentPrice}{knownWishlistCurrency(item.currency) ? <small>{knownWishlistCurrency(item.currency)}</small> : null}</dd>
        {personal && !isVerifiedObservationSource(item.priceSource) ? <small>Unverified</small> : null}
      </div>
      <div><dt>Target</dt><dd>{item.targetPrice}</dd></div>
      <div><dt>Lowest recorded</dt><dd>{item.lowestEver}</dd>
        {personal && !isVerifiedObservationSource(item.lowestEverSource) ? <small>Unverified</small> : null}
      </div>
    </dl>
  );
}

function WishlistCard({
  alertIsActive,
  authToken,
  canManage,
  isDeleting,
  isUpdating,
  item,
  message,
  onDelete,
  onAuthenticationRequired,
  onTokenChanged,
  onUpdateAlert,
  onDialogOpenChange,
}: {
  alertIsActive: boolean;
  authToken: string | null;
  canManage: boolean;
  isDeleting: boolean;
  isUpdating: boolean;
  item: WishlistItem;
  message?: ItemMessage;
  onDelete: (item: WishlistItem, button: HTMLButtonElement) => void;
  onAuthenticationRequired: () => void;
  onTokenChanged: (token: string) => void;
  onUpdateAlert: (
    item: WishlistItem,
    payload: UpdateWishlistAlertPayload,
    successMessage: string,
  ) => Promise<void>;
  onDialogOpenChange?: (itemId: number, open: boolean) => void;
}) {
  const renderSessionRevision = readAuthSessionRevision();
  const historyOwner = useRef<{ active: boolean; item: WishlistItem; sessionRevision: number } | null>(null);
  const historyRequestVersion = useRef(0);
  const [dialogTrigger, setDialogTrigger] = useState<HTMLButtonElement | null>(null);
  const [targetPrice, setTargetPrice] = useState(item.targetPrice);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [historySnapshot, setHistorySnapshot] = useState<{
    item: WishlistItem; sessionRevision: number; points: WishlistPriceHistoryPoint[]; state: PriceHistoryState;
  } | null>(null);
  const ownsHistory = historySnapshot?.item === item && historySnapshot.sessionRevision === renderSessionRevision;
  const priceHistory = ownsHistory ? historySnapshot.points : [];
  const priceHistoryState = ownsHistory ? historySnapshot.state : "idle";
  const history = useMemo(() => comparablePriceHistory(ownsHistory ? historySnapshot.points : []), [historySnapshot, ownsHistory]);
  function setPriceHistory(points: WishlistPriceHistoryPoint[]) {
    setHistorySnapshot({ item, sessionRevision: renderSessionRevision, points, state: "loaded" });
  }
  function setPriceHistoryState(state: PriceHistoryState) {
    setHistorySnapshot((current) => ({ item, sessionRevision: renderSessionRevision, state,
      points: current?.item === item && current.sessionRevision === renderSessionRevision ? current.points : [] }));
  }
  useEffect(() => {
    const owner = { active: true, item, sessionRevision: renderSessionRevision };
    historyOwner.current = owner;
    return () => {
      owner.active = false;
    };
  }, [item, renderSessionRevision]);
  useEffect(() => () => {
    onDialogOpenChange?.(item.id, false);
  }, [item.id, onDialogOpenChange]);
  const titleId = `wishlist-item-title-${item.id}`;
  const targetHelpId = `wishlist-target-price-help-${item.id}`;
  const settingsMessageId = `wishlist-settings-message-${item.id}`;

  async function loadPriceHistory() {
    const sessionRevision = renderSessionRevision;
    const owner = historyOwner.current;
    if (!owner?.active || owner.item !== item || owner.sessionRevision !== sessionRevision
      || sessionRevision !== readAuthSessionRevision()
      || !authToken || priceHistoryState === "loading") return;
    const requestVersion = ++historyRequestVersion.current;
    const isCurrent = () => owner.active && owner === historyOwner.current
      && requestVersion === historyRequestVersion.current && sessionRevision === readAuthSessionRevision();
    setPriceHistoryState("loading");

    try {
      const result = await withWishlistAuthRetry(
        authToken,
        (activeToken) => getMyWishlistPriceHistory(
          activeToken,
          item.id,
          PRICE_HISTORY_REQUEST_LIMIT,
        ),
        { sessionRevision, isCurrent },
      );
      if (!isCurrent()) return;
      assertAuthSessionRevision(result.sessionRevision);
      onTokenChanged(result.token);
      setPriceHistory(result.value);
      setPriceHistoryState("loaded");
    } catch (error) {
      if (!isCurrent() || isAuthSessionInvalidatedError(error) || sessionRevision !== readAuthSessionRevision()) return;
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        onAuthenticationRequired();
        return;
      }
      setPriceHistoryState("unavailable");
    }
  }

  function handleTargetPriceSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedTargetPrice = normalizeTargetPriceInput(targetPrice);

    if (!normalizedTargetPrice) {
      setValidationMessage("Enter a valid price such as $15.00 or FREE.");
      event.currentTarget.querySelector("input")?.focus();
      return;
    }

    setValidationMessage(null);
    setTargetPrice(normalizedTargetPrice);
    void onUpdateAlert(
      item,
      { targetPrice: normalizedTargetPrice },
      `Target price for ${item.title} was updated.`,
    );
  }

  const evaluation = alertEvaluationFor(item);
  const busy = isUpdating || isDeleting;
  const discount = canManage && isVerifiedObservationSource(item.priceSource) && item.discount
    && /^-\d+(?:\.\d+)?%$/.test(item.discount) ? item.discount : null;
  const historyLabel = priceHistoryState === "loading" ? "Loading history…" : priceHistoryState === "loaded" && history.span
    ? "Recorded history" : priceHistoryState === "loaded" && !priceHistory.length ? "No snapshots yet" : "View history";
  return (
    <article className={styles.card} aria-busy={busy || undefined} aria-labelledby={titleId}>
      <div className={styles.art}><DealArtwork title={item.title} thumbUrl={item.thumbUrl} /></div>
      {(canManage || discount) ? (
        <div className={styles.cardBadges}>
          {discount ? <span className={styles.discount}>{discount}</span> : null}
          {canManage ? (
            <span className={styles.saved} role="img" aria-label="Saved to your wishlist">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M12 21 3.4 12.8a5.5 5.5 0 0 1 7.8-7.8l.8.8.8-.8a5.5 5.5 0 0 1 7.8 7.8Z" />
              </svg>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className={styles.cardBody}>
        <h2 id={titleId}>{item.title}</h2>
        <p className={styles.store}>{item.store}</p>
        <WishlistPrices item={item} personal={canManage} />
        {canManage ? (
          <>
            <button className={styles.historyLink} type="button" aria-haspopup="dialog"
              aria-label={`View history for ${item.title}`}
              onClick={(event) => {
                setDialogTrigger(event.currentTarget);
                onDialogOpenChange?.(item.id, true);
                if (priceHistoryState === "idle" || priceHistoryState === "unavailable") void loadPriceHistory();
              }}>
              {priceHistoryState === "loaded" && history.span ? <HistorySparkline history={history} /> : null}
              <span>{historyLabel}</span>
            </button>
            <button className={`${styles.outlineAction} wl-card__manage`} type="button" aria-haspopup="dialog"
              data-wishlist-item-id={item.id}
              data-target-reached={savedTargetReached(item) || undefined}
              aria-label={`Manage alert for ${item.title} · ${compactAlertLabel(item)}`}
              onClick={(event) => { setDialogTrigger(event.currentTarget); onDialogOpenChange?.(item.id, true); }}>
              <span>{compactAlertLabel(item)}</span><span aria-hidden="true">→</span>
            </button>
          </>
        ) : (
          <Link className={styles.outlineAction} href={`/deals?title=${encodeURIComponent(item.title)}#deal-search`}
            aria-label={`Find current deals for ${item.title}`}>Find current deals <span aria-hidden="true">↗</span></Link>
        )}
      </div>

      {canManage && dialogTrigger ? (
        <WishlistDialog title={item.title} trigger={dialogTrigger} onClose={() => { setDialogTrigger(null); setValidationMessage(null); onDialogOpenChange?.(item.id, false); }}>
          <div className={styles.detailIdentity}>
            <div className={styles.detailArt}><DealArtwork title={item.title} thumbUrl={item.thumbUrl} variant="modal" /></div>
            <div>
              <p className={styles.store}>{item.store}</p>
              <WishlistPrices item={item} personal />
            </div>
          </div>
          <section className={styles.detailSection} aria-label="Alert settings">
            <h3>Alert settings</h3>
            <p className={styles.evaluation} data-target-reached={savedTargetReached(item) || undefined}>
              <strong>{compactAlertLabel(item)}</strong> · {evaluation.state === "target-reached" && !savedTargetReached(item)
                ? "The recorded price is unverified." : evaluation.message}
            </p>
            <form className={styles.targetForm} onSubmit={handleTargetPriceSubmit}>
              <label htmlFor={`wishlist-target-price-${item.id}`}>Target price</label>
              <div>
                <input id={`wishlist-target-price-${item.id}`} type="text" maxLength={255}
                  value={targetPrice} disabled={busy} aria-describedby={`${targetHelpId} ${settingsMessageId}`}
                  aria-invalid={Boolean(validationMessage)}
                  onChange={(event) => {
                    setTargetPrice(event.target.value);
                    if (validationMessage) setValidationMessage(null);
                  }} />
                <button className={styles.control} type="submit" aria-label={`Save target price for ${item.title}`} disabled={busy}>Save</button>
              </div>
              <small className="sr-only" id={targetHelpId}>Use a price such as $15.00 or FREE.</small>
            </form>
            <div className={styles.detailActions}>
              <label className={styles.priorityField} htmlFor={`wishlist-priority-${item.id}`}>
                Priority
                <select id={`wishlist-priority-${item.id}`} value={item.priority} disabled={busy}
                  onChange={(event) => void onUpdateAlert(item, { priority: event.target.value as WishlistPriority }, `Priority for ${item.title} was updated.`)}>
                  {wishlistPriorities.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                </select>
              </label>
              <button className={styles.control} type="button" aria-pressed={alertIsActive}
                aria-label={`${alertIsActive ? "Pause" : "Enable"} alert for ${item.title}`} disabled={busy}
                onClick={() => void onUpdateAlert(item, { alertActive: !alertIsActive }, `Alert for ${item.title} was ${alertIsActive ? "paused" : "enabled"}.`)}>
                {alertIsActive ? "Pause alert" : "Enable alert"}
              </button>
            </div>
            <p className={styles.feedback} id={settingsMessageId}
              role={validationMessage || message?.kind === "error" ? "alert" : busy || message ? "status" : undefined}>
              {validationMessage || (isUpdating ? "Saving alert settings…" : isDeleting ? "Removing game…" : message?.text)}
              {!validationMessage && message?.kind === "error" ? <RequestIdSupportText requestId={message.requestId} /> : null}
            </p>
          </section>
          <PriceHistoryPanel itemId={item.id} itemTitle={item.title} onLoad={() => void loadPriceHistory()}
            points={priceHistory} history={history} state={priceHistoryState} />
          <div className={styles.detailActions}>
            <Link className={styles.control} href={`/deals?title=${encodeURIComponent(item.title)}#deal-search`}
              aria-label={`Find current deals for ${item.title}`}>Find current deals <span aria-hidden="true">↗</span></Link>
            <button className={styles.removeButton} type="button"
              disabled={isUpdating} aria-disabled={isDeleting || undefined}
              aria-label={`Remove ${item.title}`} onClick={(event) => onDelete(item, event.currentTarget)}>
              Remove from Wishlist
            </button>
          </div>
        </WishlistDialog>
      ) : null}
    </article>
  );
}

function WishlistAlertPanel({
  alertEvents, alertEventsLoading, alertEventsMessage, alerts, authToken,
  onAuthenticationRequired, onTokenChanged, view, wishlistItems,
}: {
  alertEvents: readonly WishlistAlertEvent[];
  alertEventsLoading: boolean;
  alertEventsMessage: string | null;
  alerts: Record<number, boolean>;
  authToken: string | null;
  onAuthenticationRequired: () => void;
  onTokenChanged: (token: string) => void;
  view: WishlistView;
  wishlistItems: readonly WishlistItem[];
}) {
  const active = wishlistItems.filter((item) => alerts[item.id]).length;
  const reached = wishlistItems.filter(savedTargetReached).length;
  const stores = new Map<string, number>();
  for (const item of wishlistItems) stores.set(item.store, (stores.get(item.store) ?? 0) + 1);

  return (
    <details className={styles.alertWorkspace}>
      <summary>Alerts, tracked stores and notifications</summary>
      <div className={styles.alertWorkspaceBody}>
        <p>{active} active · {wishlistItems.length - active} paused · {reached} verified targets reached</p>
        <section aria-labelledby="wishlist-store-summary-title">
          <h3 id="wishlist-store-summary-title">Tracked stores</h3>
          {stores.size ? <ul className={styles.trackedStores}>
            {[...stores].map(([store, count]) => <li key={store}>{store} <strong>{count}</strong></li>)}
          </ul> : <p>Stores appear when you save games.</p>}
        </section>
      <section className="wl-alert-history" aria-labelledby="wishlist-alert-history-title">
        <div className="wl-alert-history__header">
          <span id="wishlist-alert-history-title">Recent alert events</span>
          {view === "personal" && alertEvents.length > 0 && (
            <strong>{alertEvents.length}</strong>
          )}
        </div>

        {view === "personal" && alertEventsMessage && (
          <UxStatePanel
            className="ux-state--compact wl-alert-history__empty wl-alert-history__empty--warning"
            description={<>{alertEventsMessage} Personal wishlist items remain available, and this notice does not start an automatic retry.</>}
            role="status"
            title="Alert history unavailable"
            tone="unavailable"
          />
        )}
        {view === "personal" && alertEventsLoading && alertEvents.length === 0 && !alertEventsMessage && (
          <UxStatePanel
            className="ux-state--compact wl-alert-history__empty"
            description={<>Waiting for recent target-reached events stored with this account.<UxSkeleton lines={2} /></>}
            role="status"
            title="Loading alert history"
            tone="loading"
          />
        )}
        {view === "personal" && !alertEventsLoading && alertEvents.length === 0 && !alertEventsMessage && (
          <UxStatePanel
            className="ux-state--compact wl-alert-history__empty"
            description="No target-reached events are stored for this account view. Events can appear after an active account alert reaches its saved target."
            title="No target-reached events yet"
            tone="empty"
          />
        )}
        {view === "personal" && alertEvents.length > 0 && (
          <ol className="wl-alert-history__list">
            {alertEvents.slice(0, 4).map((event) => (
              <li className="wl-alert-history__item" key={event.id}>
                <div>
                  <strong>{event.itemTitle}</strong>
                  <span>{event.store}</span>
                </div>
                <p>{event.message}</p>
                <div className="wl-alert-history__prices">
                  <span>Target configured <strong>{event.targetPrice}</strong></span>
                  <span>
                    {isVerifiedObservationSource(event.observationSource) ? "Observed" : "Price at evaluation"}{" "}
                    <strong>{event.currentPrice}</strong>
                    {event.observationSource ? ` (${priceHistorySourceLabel(event.observationSource)})` : " (unverified)"}
                  </span>
                </div>
                <div className="wl-alert-history__lifecycle">
                  <span>Event persisted #{event.id}</span>
                  <span>
                    {event.deliveryStatus === "delivered" ? "Email accepted by the mail provider"
                      : event.deliveryStatus === "pending" ? "Email queued"
                      : event.deliveryStatus === "processing" ? "Email handoff in progress"
                      : event.deliveryStatus === "failed" ? "Email delivery unconfirmed"
                      : "Delivery: Not sent (persisted alert event only)"}
                  </span>
                </div>
                <time className="wl-alert-history__meta" dateTime={event.createdAt}>
                  {formatAlertEventTime(event.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </section>

        {authToken ? (
          <NotificationPreferencesPanel
            authToken={authToken}
            onAuthenticationRequired={onAuthenticationRequired}
            onTokenChanged={onTokenChanged}
          />
        ) : null}
      </div>
    </details>
  );
}

export default function WishlistExplorer({ wishlistItems, source }: WishlistResult) {
  const consumerSessionRevision = readAuthSessionRevision();
  const [activeFilter, setActiveFilter] = useState<WishlistFilter>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [view, setView] = useState<WishlistView>("checking");
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [personalItems, setPersonalItems] = useState<WishlistItem[]>([]);
  const [alertEvents, setAlertEvents] = useState<WishlistAlertEvent[]>([]);
  const [alertEventsLoading, setAlertEventsLoading] = useState(false);
  const [alertEventsMessage, setAlertEventsMessage] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Record<number, boolean>>(() => alertsFor(wishlistItems));
  const [serviceMessage, setServiceMessage] = useState<string | null>(null);
  const [operationMessage, setOperationMessage] = useState<ItemMessage | null>(null);
  const [deletingIds, setDeletingIds] = useState<Set<number>>(() => new Set());
  const [updatingIds, setUpdatingIds] = useState<Set<number>>(() => new Set());
  const [itemMessages, setItemMessages] = useState<Record<number, ItemMessage>>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [personalWishlistRevision, setPersonalWishlistRevision] = useState(0);
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [refreshNextCursor, setRefreshNextCursor] = useState<number | null>(null);
  const alertEventsRequestVersion = useRef(0);
  const wishlistGridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const filterRef = useRef<HTMLElement>(null);
  const [addDialog, setAddDialog] = useState<{ trigger: HTMLButtonElement; revision: number } | null>(null);
  const [openDialogItemId, setOpenDialogItemId] = useState<number | null>(null);
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addOperationMessage, setAddOperationMessage] = useState<
    (AddWishlistItemFormMessage & { retryPayload?: AddWishlistItemPayload }) | null
  >(null);
  const addPendingRef = useRef<{ sessionRevision: number; owner: object } | null>(null);
  const addDialogOpenRef = useRef(false);
  const handleCardDialogOpenChange = useCallback((itemId: number, open: boolean) => {
    setOpenDialogItemId((current) => {
      if (open) return itemId;
      return current === itemId ? null : current;
    });
    if (!open) {
      setItemMessages((current) => {
        const existing = current[itemId];
        if (!existing || existing.kind !== "success") return current;
        const next = { ...current };
        delete next[itemId];
        return next;
      });
    }
  }, []);
  const pendingDeleteFocus = useRef<(() => void) | null>(null);
  useEffect(() => {
    const restore = pendingDeleteFocus.current;
    pendingDeleteFocus.current = null;
    restore?.();
  });
  const mutationOwners = useRef(new Map<string, object>());
  const refreshOwnerRef = useRef<object | null>(null);
  // Successful mutations invalidate snapshots captured before their completion.
  const wishlistDataGeneration = useRef(0);
  const consumerLifetimeRef = useRef({ active: false });
  const consumerLifetime = consumerLifetimeRef.current;

  useEffect(() => {
    const lifetime = { active: true };
    consumerLifetimeRef.current = lifetime;
    return () => {
      lifetime.active = false;
      refreshOwnerRef.current = null;
      pendingDeleteFocus.current?.();
      pendingDeleteFocus.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let requestVersion = 0;

    async function refreshWishlist() {
      setView("checking");
      const currentVersion = ++requestVersion;
      let token: string | null;

      try {
        token = await ensureAuthToken();
      } catch (error) {
        if (!active || currentVersion !== requestVersion) return;
        setAuthToken(null);
        setPersonalItems([]);
        setAlertEvents([]);
        setAlertEventsLoading(false);
        setAlertEventsMessage(null);
        setAlerts(alertsFor(wishlistItems));
        setServiceMessage(normalizeAuthError(error).message);
        setView("offline");
        return;
      }

      if (!token) {
        if (!active || currentVersion !== requestVersion) return;
        alertEventsRequestVersion.current += 1;
        setAuthToken(null);
        setPersonalItems([]);
        setAlertEvents([]);
        setAlertEventsLoading(false);
        setAlertEventsMessage(null);
        setAlerts(alertsFor(wishlistItems));
        setServiceMessage(null);
        setOperationMessage(null);
        setItemMessages({});
        setOpenDialogItemId(null);
        setAddDialog(null);
        addDialogOpenRef.current = false;
        addPendingRef.current = null;
        setAddSubmitting(false);
        setAddOperationMessage(null);
        setRefreshNextCursor(null);
        refreshOwnerRef.current = null;
        setIsRefreshingPrices(false);
        setView("public");
        return;
      }

      if (!active || currentVersion !== requestVersion) return;
      setAuthToken(token);
      setServiceMessage(null);
      setAlertEvents([]);
      setAlertEventsMessage(null);
      setAlertEventsLoading(true);
      setView("checking");

      const sessionRevision = readAuthSessionRevision();
      const dataGeneration = wishlistDataGeneration.current;
      const eventRequestVersion = ++alertEventsRequestVersion.current;
      const isCurrentSnapshot = () => active && currentVersion === requestVersion
        && dataGeneration === wishlistDataGeneration.current;
      const [wishlistResult, alertEventsResult] = await Promise.allSettled([
        requestCurrentWishlistSnapshot(token, getMyWishlist, isCurrentSnapshot),
        requestCurrentWishlistSnapshot(
          token, getMyWishlistAlertEvents,
          () => isCurrentSnapshot() && eventRequestVersion === alertEventsRequestVersion.current,
        ),
      ]);
      if (!active || currentVersion !== requestVersion) return;

      if (sessionRevision !== readAuthSessionRevision()) return;
      if (isCurrentSnapshot() && [wishlistResult,
        ...(eventRequestVersion === alertEventsRequestVersion.current ? [alertEventsResult] : []),
      ].some((result) => result.status === "rejected" && isAuthSessionInvalidatedError(result.reason))) return;

      if (dataGeneration !== wishlistDataGeneration.current) {
        if (eventRequestVersion === alertEventsRequestVersion.current) {
          setAlertEventsLoading(false);
        }
        setView("personal");
        return;
      }

      if (wishlistResult.status === "rejected") {
        const details = protectedWishlistError(wishlistResult.reason);
        setAlertEvents([]);
        setAlertEventsLoading(false);
        setAlertEventsMessage(null);

        if (details.status === 401) {
          clearAuthToken();
          setAuthToken(null);
          setServiceMessage(details.message);
          setView("public");
          return;
        }

        setServiceMessage(details.message);
        setAlerts(alertsFor(wishlistItems));
        setView("offline");
        return;
      }

      if (eventRequestVersion === alertEventsRequestVersion.current && alertEventsResult.status === "rejected") {
        const details = protectedWishlistError(alertEventsResult.reason);

        if (details.status === 401) {
          clearAuthToken();
          setAuthToken(null);
          setPersonalItems([]);
          setAlertEvents([]);
          setAlertEventsLoading(false);
          setServiceMessage(details.message);
          setView("public");
          return;
        }

        setAlertEvents([]);
        setAlertEventsMessage(
          "Alert history could not be loaded. Your wishlist is still available.",
        );
      } else if (alertEventsResult.status === "fulfilled" && eventRequestVersion === alertEventsRequestVersion.current) {
        setAlertEvents(alertEventsResult.value.value);
        setAlertEventsMessage(null);
      }

      if (eventRequestVersion === alertEventsRequestVersion.current) {
        setAlertEventsLoading(false);
      }
      const activeToken = alertEventsResult.status === "fulfilled"
        ? alertEventsResult.value.token
        : wishlistResult.value.token;
      setAuthToken(activeToken);
      setPersonalItems(wishlistResult.value.value);
      setAlerts(alertsFor(wishlistResult.value.value));
      setOperationMessage(null);
      setItemMessages({});
      setOpenDialogItemId(null);
      setAddDialog(null);
      addDialogOpenRef.current = false;
      addPendingRef.current = null;
      setAddSubmitting(false);
      setAddOperationMessage(null);
      setRefreshNextCursor(null);
      setPersonalWishlistRevision((current) => current + 1);
      setView("personal");
    }

    function handleAuthChange() {
      refreshOwnerRef.current = null;
      addPendingRef.current = null;
      setAddSubmitting(false);
      setAddOperationMessage(null);
      setAddDialog(null);
      addDialogOpenRef.current = false;
      setOpenDialogItemId(null);
      setIsRefreshingPrices(false);
      setRefreshNextCursor(null);
      void refreshWishlist();
    }

    void refreshWishlist();
    window.addEventListener("storage", handleAuthChange);
    window.addEventListener(AUTH_STATE_EVENT, handleAuthChange);

    return () => {
      active = false;
      alertEventsRequestVersion.current += 1;
      window.removeEventListener("storage", handleAuthChange);
      window.removeEventListener(AUTH_STATE_EVENT, handleAuthChange);
    };
  }, [refreshKey, wishlistItems]);

  const displayedItems = view === "personal" ? personalItems : wishlistItems;
  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return displayedItems.filter((item) => {
      const matchesSearch =
        !query ||
        item.title.toLowerCase().includes(query) ||
        item.store.toLowerCase().includes(query);

      if (!matchesSearch) return false;
      if (activeFilter === "All") return true;
      if (activeFilter === "Price Drop") return item.status === "price-drop";
      if (activeFilter === "Free Now") return item.status === "free-now";
      if (activeFilter === "High Priority") return item.priority === "high";
      return item.store === activeFilter;
    });
  }, [activeFilter, displayedItems, searchQuery]);

  function resetFilters() {
    setActiveFilter("All");
    setSearchQuery("");
  }

  const handleAuthenticationRequired = useCallback(() => {
    if (!consumerLifetime.active || consumerSessionRevision !== readAuthSessionRevision()) return;
    alertEventsRequestVersion.current += 1;
    clearAuthToken();
    setAuthToken(null);
    setPersonalItems([]);
    setAlertEvents([]);
    setAlertEventsLoading(false);
    setAlertEventsMessage(null);
    setAlerts(alertsFor(wishlistItems));
    setUpdatingIds(new Set());
    setItemMessages({});
    setServiceMessage("Please sign in again.");
    setView("public");
  }, [consumerLifetime, consumerSessionRevision, wishlistItems]);

  async function refreshAlertEvents(token: string) {
    if (!consumerLifetime.active || consumerSessionRevision !== readAuthSessionRevision()) return;
    const sessionRevision = readAuthSessionRevision();
    const requestVersion = ++alertEventsRequestVersion.current;
    const dataGeneration = wishlistDataGeneration.current;
    const isCurrentSnapshot = () => consumerLifetime.active
      && sessionRevision === readAuthSessionRevision() && requestVersion === alertEventsRequestVersion.current
      && dataGeneration === wishlistDataGeneration.current;
    setAlertEventsLoading(true);
    setAlertEventsMessage(null);

    try {
      const result = await requestCurrentWishlistSnapshot(token, getMyWishlistAlertEvents, isCurrentSnapshot);
      if (!isCurrentSnapshot()) return;
      assertAuthSessionRevision(result.sessionRevision);
      setAuthToken(result.token);
      setAlertEvents(result.value);
    } catch (error) {
      if (!isCurrentSnapshot()) return;
      if (isAuthSessionInvalidatedError(error) || sessionRevision !== readAuthSessionRevision()) return;
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        handleAuthenticationRequired();
      } else {
        setAlertEventsMessage(
          "Alert history could not be refreshed. Your wishlist changes were saved.",
        );
      }
    } finally {
      if (isCurrentSnapshot()) {
        setAlertEventsLoading(false);
      }
    }
  }

  function handleItemAdded(item: WishlistItem) {
    if (!consumerLifetime.active || consumerSessionRevision !== readAuthSessionRevision()) return;
    wishlistDataGeneration.current += 1;
    setPersonalItems((current) => {
      const existingIndex = current.findIndex((candidate) => candidate.id === item.id);
      if (existingIndex === -1) return [item, ...current];

      return current.flatMap((candidate, index) => {
        if (candidate.id !== item.id) return [candidate];
        return index === existingIndex ? [item] : [];
      });
    });
    setAlerts((current) => ({ ...current, [item.id]: item.alertActive }));
    setView("personal");
    setOperationMessage(null);
    setItemMessages((current) => {
      const next = { ...current };
      delete next[item.id];
      return next;
    });
    resetFilters();
    const activeToken = readAuthToken();
    if (activeToken) void refreshAlertEvents(activeToken);
  }

  async function handleAddItem(payload: AddWishlistItemPayload): Promise<AddWishlistItemSubmissionResult> {
    const sessionRevision = consumerSessionRevision;
    const startingToken = readAuthToken() ?? authToken;
    // Guard: block duplicate in-flight submissions or stale sessions.
    if (!consumerLifetime.active || sessionRevision !== readAuthSessionRevision() || !startingToken || addPendingRef.current) {
      return { ok: false, ignored: true };
    }
    const owner = {};
    const isCurrent = () => consumerLifetime.active && sessionRevision === readAuthSessionRevision()
      && Boolean(readAuthToken()) && addPendingRef.current?.owner === owner;
    addPendingRef.current = { sessionRevision, owner };
    setAddSubmitting(true);
    setAddOperationMessage(null);
    setOperationMessage(null);

    try {
      const result = await withWishlistAuthRetry(
        startingToken,
        (activeToken) => addMyWishlistItem(activeToken, payload),
        { sessionRevision, isCurrent },
      );
      if (!isCurrent()) return { ok: false, ignored: true };
      assertAuthSessionRevision(result.sessionRevision);
      if (consumerLifetime.active && consumerSessionRevision === readAuthSessionRevision()) {
        setAuthToken(result.token);
      }
      handleItemAdded(result.value);
      if (addDialogOpenRef.current) {
        setAddOperationMessage({
          tone: "success",
          text: `${result.value.title} is now stored in this account’s personal wishlist.`,
        });
      } else {
        setAddOperationMessage(null);
        setOperationMessage({
          kind: "success",
          text: `${result.value.title} was added to your personal wishlist.`,
        });
      }
      return { ok: true, item: result.value };
    } catch (error) {
      if (!consumerLifetime.active || isAuthSessionInvalidatedError(error) || sessionRevision !== readAuthSessionRevision()
        || addPendingRef.current?.owner !== owner) {
        return { ok: false, ignored: true };
      }
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        handleAuthenticationRequired();
        return { ok: false, ignored: true };
      }
      setAddOperationMessage({
        tone: "error",
        text: details.message,
        requestId: details.requestId,
        retryPayload: payload,
      });
      return { ok: false };
    } finally {
      if (addPendingRef.current?.owner === owner) {
        addPendingRef.current = null;
        if (consumerLifetime.active && sessionRevision === readAuthSessionRevision()) {
          setAddSubmitting(false);
        }
      }
    }
  }

  async function handleAlertUpdate(
    item: WishlistItem,
    payload: UpdateWishlistAlertPayload,
    successMessage: string,
  ) {
    const sessionRevision = consumerSessionRevision;
    const operationKey = `${sessionRevision}:update:${item.id}`;
    if (!consumerLifetime.active || sessionRevision !== readAuthSessionRevision()
      || mutationOwners.current.has(operationKey)) return;
    const owner = {};
    const isCurrent = () => consumerLifetime.active && sessionRevision === readAuthSessionRevision()
      && mutationOwners.current.get(operationKey) === owner;
    if (view !== "personal" || !authToken || updatingIds.has(item.id)) return;

    mutationOwners.current.set(operationKey, owner);
    setUpdatingIds((current) => new Set(current).add(item.id));
    setItemMessages((current) => {
      const next = { ...current };
      delete next[item.id];
      return next;
    });

    try {
      const result = await withWishlistAuthRetry(
        authToken,
        (activeToken) => updateMyWishlistAlert(activeToken, item.id, payload),
        { sessionRevision, isCurrent },
      );
      assertAuthSessionRevision(result.sessionRevision);
      if (!consumerLifetime.active || consumerSessionRevision !== readAuthSessionRevision()) return;
      const updatedItem = result.value;
      wishlistDataGeneration.current += 1;
      setAuthToken(result.token);
      setPersonalItems((current) => current.map((candidate) =>
        candidate.id === updatedItem.id ? updatedItem : candidate));
      setAlerts((current) => ({ ...current, [updatedItem.id]: updatedItem.alertActive }));
      setView("personal");
      setItemMessages((current) => ({
        ...current,
        [updatedItem.id]: { kind: "success", text: successMessage, itemId: updatedItem.id, itemTitle: updatedItem.title },
      }));
      void refreshAlertEvents(result.token);
    } catch (error) {
      if (!consumerLifetime.active || isAuthSessionInvalidatedError(error) || sessionRevision !== readAuthSessionRevision()) return;
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        handleAuthenticationRequired();
      } else {
        setItemMessages((current) => ({
          ...current,
          [item.id]: {
            kind: "error",
            text: details.message,
            requestId: details.requestId,
            itemId: item.id,
            itemTitle: item.title,
            retryLabel: "Retry alert update",
            retry: () => void handleAlertUpdate(item, payload, successMessage),
          },
        }));
      }
    } finally {
      if (isCurrent()) {
        setUpdatingIds((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
      }
      if (mutationOwners.current.get(operationKey) === owner) mutationOwners.current.delete(operationKey);
    }
  }

  async function handleDelete(item: WishlistItem, button?: HTMLButtonElement) {
    const sessionRevision = consumerSessionRevision;
    const operationKey = `${sessionRevision}:delete:${item.id}`;
    if (!consumerLifetime.active || sessionRevision !== readAuthSessionRevision()
      || mutationOwners.current.has(operationKey)) return;
    const owner = {};
    const isCurrent = () => consumerLifetime.active && sessionRevision === readAuthSessionRevision()
      && mutationOwners.current.get(operationKey) === owner;
    if (view !== "personal" || !authToken || deletingIds.has(item.id)) return;

    const gridCardButton = wishlistGridRef.current?.querySelector?.<HTMLButtonElement>(`.wl-card__manage[data-wishlist-item-id="${item.id}"]`) ?? null;
    const focusedButton = button && document.activeElement === button
      ? button
      : (button && !button.isConnected && gridCardButton ? gridCardButton : null);
    const cardButton = focusedButton?.closest?.("article")?.querySelector<HTMLButtonElement>(".wl-card__manage") ?? gridCardButton;
    const visibleButtons = Array.from(wishlistGridRef.current?.querySelectorAll?.<HTMLButtonElement>(".wl-card__manage") ?? []);
    const focusIndex = cardButton ? visibleButtons.indexOf(cardButton) : -1;
    let focusMoved = false;
    let focusQueued = false;
    const trackFocus = (event: FocusEvent) => {
      if (event.target !== focusedButton && event.target !== cardButton) focusMoved = true;
    };
    if (focusedButton) document.addEventListener("focusin", trackFocus);

    mutationOwners.current.set(operationKey, owner);
    setDeletingIds((current) => new Set(current).add(item.id));
    setOperationMessage(null);

    try {
      const result = await withWishlistAuthRetry(
        authToken,
        (activeToken) => deleteMyWishlistItem(activeToken, item.id),
        { sessionRevision, isCurrent },
      );
      assertAuthSessionRevision(result.sessionRevision);
      if (!consumerLifetime.active || consumerSessionRevision !== readAuthSessionRevision()) return;
      if (focusedButton) {
        focusQueued = true;
        pendingDeleteFocus.current = () => {
          document.removeEventListener("focusin", trackFocus);
          if (focusMoved || !consumerLifetime.active || sessionRevision !== readAuthSessionRevision()
            || (document.activeElement !== document.body && document.activeElement !== focusedButton && document.activeElement !== cardButton)) return;
          const candidates = Array.from(wishlistGridRef.current?.querySelectorAll<HTMLButtonElement>(".wl-card__manage") ?? [])
            .filter((candidate) => !candidate.disabled && candidate.getAttribute("aria-disabled") !== "true" && candidate.checkVisibility({ visibilityProperty: true }));
          const adjacent = candidates[Math.min(Math.max(focusIndex, 0), candidates.length - 1)];
          const fallback = document.querySelector<HTMLButtonElement>("#wishlist-add-game");
          const target = adjacent ?? fallback;
          if (target?.isConnected && !target.disabled && target.checkVisibility({ visibilityProperty: true })) target.focus();
        };
      }
      wishlistDataGeneration.current += 1;
      // Deletion retires pending history without starting another request.
      alertEventsRequestVersion.current += 1;
      setAlertEventsLoading(false);
      setAuthToken(result.token);
      setPersonalItems((current) => current.filter((candidate) => candidate.id !== item.id));
      setView("personal");
      setAlerts((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      setItemMessages((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      setOperationMessage({ kind: "success", text: `${item.title} was removed from your personal wishlist.` });
    } catch (error) {
      if (!consumerLifetime.active || isAuthSessionInvalidatedError(error) || sessionRevision !== readAuthSessionRevision()) return;
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        handleAuthenticationRequired();
      } else {
        setOperationMessage({
          kind: "error",
          text: `${details.message} The item was not removed.`,
          ...(button ? { itemId: item.id } : {}),
          itemTitle: item.title,
          requestId: details.requestId,
          retryLabel: "Retry removal",
          retry: () => void handleDelete(item, button),
        });
      }
    } finally {
      if (focusedButton && !focusQueued) document.removeEventListener("focusin", trackFocus);
      if (isCurrent()) {
        setDeletingIds((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
      }
      if (mutationOwners.current.get(operationKey) === owner) mutationOwners.current.delete(operationKey);
    }
  }

  async function handleRefreshPrices(cursorOverride?: number | null) {
    const lifetime = consumerLifetimeRef.current;
    const sessionRevision = consumerSessionRevision;
    if (
      !lifetime.active ||
      sessionRevision !== readAuthSessionRevision() ||
      !authToken ||
      view !== "personal" ||
      isRefreshingPrices
    ) {
      return;
    }

    const opOwner = {};
    refreshOwnerRef.current = opOwner;
    const dataGenerationAtStart = wishlistDataGeneration.current;
    const activeCursor = cursorOverride !== undefined ? cursorOverride : refreshNextCursor;
    const isCurrent = () =>
      lifetime.active &&
      refreshOwnerRef.current === opOwner &&
      sessionRevision === readAuthSessionRevision();
    const isCurrentDataset = () =>
      isCurrent() && dataGenerationAtStart === wishlistDataGeneration.current;

    setIsRefreshingPrices(true);
    setOperationMessage(null);
    try {
      const result = await withWishlistAuthRetry(
        authToken,
        (activeToken) => refreshMyWishlistPrices(activeToken, activeCursor),
        { sessionRevision, isCurrent: isCurrentDataset },
      );
      if (!isCurrentDataset()) return;
      wishlistDataGeneration.current += 1;
      setAuthToken(result.token);
      setPersonalItems(result.value.items);
      setAlerts(alertsFor(result.value.items));
      setPersonalWishlistRevision((current) => current + 1);
      setRefreshNextCursor(
        result.value.hasMore && result.value.nextCursor
          ? result.value.nextCursor
          : null,
      );
      setView("personal");

      if (result.value.targetReachedEventsCreated > 0) {
        const eventRequestVersion = ++alertEventsRequestVersion.current;
        try {
          const eventsResult = await withWishlistAuthRetry(
            result.token,
            (activeToken) => getMyWishlistAlertEvents(activeToken),
            {
              sessionRevision,
              isCurrent: () =>
                isCurrent() && eventRequestVersion === alertEventsRequestVersion.current,
            },
          );
          if (isCurrent() && eventRequestVersion === alertEventsRequestVersion.current) {
            setAuthToken(eventsResult.token);
            setAlertEvents(eventsResult.value);
            setAlertEventsMessage(null);
          }
        } catch {
          // Personal items already refreshed; alert event reload stays non-fatal.
        }
      }

      const summary = result.value;
      const parts = [
        `${summary.scannedItems} scanned`,
        `${summary.matchedItems} matched`,
        `${summary.updatedItems} updated`,
        `${summary.observationsRecorded} price observation${summary.observationsRecorded === 1 ? "" : "s"} recorded`,
        `${summary.targetReachedEventsCreated} new alert event${summary.targetReachedEventsCreated === 1 ? "" : "s"}`,
      ];
      if (summary.unavailableItems > 0) {
        parts.push(`${summary.unavailableItems} unavailable (previous prices retained)`);
      }
      if (summary.hasMore && summary.nextCursor) {
        parts.push("more items available in next batch");
      }
      setOperationMessage({
        kind: summary.provider === "disabled" ? "error" : "success",
        text: `${summary.provider === "disabled" ? "Price provider disabled" : summary.unavailableItems > 0 ? "Partial live price check" : "Live price check"} (${summary.provider}, ${summary.currency}): ${parts.join(", ")}.`,
      });
    } catch (error) {
      if (
        !isCurrentDataset() ||
        isAuthSessionInvalidatedError(error) ||
        sessionRevision !== readAuthSessionRevision()
      ) {
        return;
      }
      const details = protectedWishlistError(error);
      if (details.status === 401) {
        handleAuthenticationRequired();
      } else {
        setOperationMessage({
          kind: "error",
          text: details.message,
          requestId: details.requestId,
        });
      }
    } finally {
      if (refreshOwnerRef.current === opOwner) {
        refreshOwnerRef.current = null;
      }
      if (lifetime.active && sessionRevision === readAuthSessionRevision()) {
        setIsRefreshingPrices(false);
      }
    }
  }

  const isPersonal = view === "personal";
  const stats = wishlistWorkspaceStats(displayedItems, isPersonal);
  const addIsOpen = Boolean(isPersonal && authToken && addDialog?.revision === consumerSessionRevision);

  useEffect(() => {
    addDialogOpenRef.current = addIsOpen;
  }, [addIsOpen]);

  function openAdd(trigger: HTMLButtonElement) {
    addDialogOpenRef.current = true;
    if (!addPendingRef.current) setAddOperationMessage(null);
    setAddDialog({ trigger, revision: consumerSessionRevision });
  }

  function closeAdd() {
    addDialogOpenRef.current = false;
    setAddDialog(null);
    setAddOperationMessage((current) => (current?.tone === "success" ? null : current));
  }

  function queueWorkspaceFocus(itemId?: number) {
    pendingDeleteFocus.current = () => {
      const manageTarget = itemId !== undefined
        ? wishlistGridRef.current?.querySelector<HTMLButtonElement>(`.wl-card__manage[data-wishlist-item-id="${itemId}"]`)
        : null;
      const target = manageTarget?.isConnected && manageTarget.checkVisibility({ visibilityProperty: true })
        ? manageTarget
        : document.querySelector<HTMLButtonElement>("#wishlist-add-game") ?? searchRef.current;
      if (target?.isConnected && !("disabled" in target && target.disabled) && target.checkVisibility({ visibilityProperty: true })) {
        target.focus();
      }
    };
  }

  return (
    <>
      <header className={styles.hero} aria-labelledby="wishlist-title">
        <div>
          <p className={styles.eyebrow}><span aria-hidden="true" />Price intelligence workspace</p>
          <h1 id="wishlist-title">{isPersonal ? "My " : ""}<span>Wishlist</span>{view === "public" || view === "offline" ? " Preview" : ""}</h1>
          <p className={styles.lede}>{isPersonal
            ? "Track prices, set alerts and find the right time to buy."
            : view === "checking" ? "Checking your wishlist session…" : "Explore a sample collection and see how price tracking works."}</p>
        </div>
        {view !== "checking" ? (
          <dl className={styles.summary} aria-label={isPersonal ? "Personal wishlist summary" : "Public preview statistics"}>
            {stats.map((stat) => <div key={stat.label}><dt>{stat.label}</dt><dd>{stat.value}</dd></div>)}
          </dl>
        ) : null}
      </header>

      {view !== "personal" ? (
        <div className={styles.access} role={view === "checking" || view === "offline" ? "status" : undefined}>
          {view === "checking" ? <span>Loading your personal wishlist</span> : null}
          {view === "public" ? (
            <>
              <span>{serviceMessage || (source === "api" ? "Public wishlist preview · Illustrative prices" : "Public fallback preview · Illustrative prices")}</span>
              <nav className={styles.accessActions} aria-label="Wishlist account actions">
                <Link href="/login?returnTo=%2Fwishlist">Sign in</Link>
                <Link href="/register?returnTo=%2Fwishlist">Register</Link>
              </nav>
            </>
          ) : null}
          {view === "offline" ? (
            <>
              <span><strong>Personal wishlist unavailable — showing public preview.</strong> {serviceMessage}</span>
              <button type="button" className={styles.control} onClick={() => setRefreshKey((current) => current + 1)}>Retry personal wishlist</button>
            </>
          ) : null}
        </div>
      ) : null}

      <section className={styles.toolbarArea} aria-label="Search and filter wishlist">
        <div className={styles.toolbar}>
          <div className={styles.search}>
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="9" cy="9" r="5.4" /><path d="m13.2 13.2 3.8 3.8" strokeLinecap="round" />
            </svg>
            <label className="sr-only" htmlFor="wishlist-search">Search wishlist</label>
            <input ref={searchRef} id="wishlist-search" type="search" placeholder="Search wishlist…"
              value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} />
            {searchQuery ? <button type="button" className={styles.iconButton} aria-label="Clear wishlist search"
              onClick={() => { setSearchQuery(""); searchRef.current?.focus(); }}>×</button> : null}
          </div>

          <details className={styles.filters} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.preventDefault();
            event.currentTarget.open = false;
            filterRef.current?.focus();
          }}>
            <summary ref={filterRef} className={styles.iconButton} aria-label="Wishlist filters" title="Wishlist filters">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M3 5h14M3 10h14M3 15h14M7 3v4m6 1v4m-5 1v4" strokeLinecap="round" />
              </svg>
            </summary>
            <div className={styles.filterMenu}>
              <label>Filter wishlist
                <select value={activeFilter} onChange={(event) => setActiveFilter(event.target.value as WishlistFilter)}>
                  {wishlistFilters.map((filter) => <option value={filter} key={filter}>{filter === "All" ? "All games" : filter}</option>)}
                </select>
              </label>
            </div>
          </details>
          {isPersonal && authToken ? (
            <div className={styles.collectionActions}>
              <button className={styles.control} type="button" disabled={isRefreshingPrices} onClick={() => void handleRefreshPrices()}>
                {isRefreshingPrices ? "Checking live prices…" : refreshNextCursor !== null ? "Check next batch" : "Check live prices"}
              </button>
              <button className={styles.primary} id="wishlist-add-game" type="button" aria-haspopup="dialog"
                onClick={(event) => openAdd(event.currentTarget)}>Add game <span aria-hidden="true">+</span></button>
            </div>
          ) : null}
        </div>
        {view !== "checking" ? (
          <div className={styles.results}>
            <span role="status"><strong>{filteredItems.length}</strong> {isPersonal ? "saved games shown" : "preview games shown"}</span>
            {activeFilter !== "All" ? <button type="button" className={styles.control} aria-label={`Clear wishlist filter: ${activeFilter}`}
              onClick={() => { setActiveFilter("All"); filterRef.current?.focus(); }}>{activeFilter} <span aria-hidden="true">×</span></button> : null}
          </div>
        ) : null}
      </section>

      {isPersonal && operationMessage && (!operationMessage.itemId || openDialogItemId !== operationMessage.itemId) ? (
        <div className={styles.operationStack}>
          <p className={styles.operation} role={operationMessage.kind === "error" ? "alert" : "status"}>
            <span className={styles.operationText}>
              {operationMessage.itemTitle ? `${operationMessage.itemTitle}: ` : ""}{operationMessage.text}
              {operationMessage.kind === "error" ? <RequestIdSupportText requestId={operationMessage.requestId} /> : null}
            </span>
            <span className={styles.operationActions}>
              {operationMessage.kind === "error" && operationMessage.retry ? (
                <button type="button" className={styles.control}
                  onClick={() => {
                    const retryItemId = operationMessage.itemId;
                    const retryAction = operationMessage.retry;
                    queueWorkspaceFocus(retryItemId);
                    setOperationMessage(null);
                    retryAction?.();
                  }}>
                  {operationMessage.retryLabel ?? "Retry"}
                </button>
              ) : null}
              <button type="button" className={styles.control}
                aria-label={operationMessage.kind === "error" ? "Dismiss error" : "Dismiss status message"}
                onClick={() => { queueWorkspaceFocus(operationMessage.itemId); setOperationMessage(null); }}>
                Dismiss
              </button>
            </span>
          </p>
        </div>
      ) : null}
      {isPersonal && !addIsOpen && addOperationMessage ? (
        <div className={styles.operationStack}>
          <p className={styles.operation} role={addOperationMessage.tone === "error" ? "alert" : "status"}>
            <span className={styles.operationText}>
              {addOperationMessage.retryPayload ? `${addOperationMessage.retryPayload.title}: ` : ""}{addOperationMessage.text}
              {addOperationMessage.tone === "error" ? <RequestIdSupportText requestId={addOperationMessage.requestId} /> : null}
            </span>
            <span className={styles.operationActions}>
              {addOperationMessage.tone === "error" ? (
                <button type="button" className={styles.control}
                  onClick={() => {
                    const retryPayload = addOperationMessage.retryPayload;
                    if (retryPayload) {
                      queueWorkspaceFocus();
                      void handleAddItem(retryPayload);
                    } else {
                      openAdd(document.querySelector<HTMLButtonElement>("#wishlist-add-game") ?? document.createElement("button"));
                      setAddOperationMessage(null);
                    }
                  }}>
                  Retry add
                </button>
              ) : null}
              <button type="button" className={styles.control}
                aria-label={addOperationMessage.tone === "error" ? "Dismiss add error" : "Dismiss add status"}
                onClick={() => { queueWorkspaceFocus(); setAddOperationMessage(null); }}>
                Dismiss
              </button>
            </span>
          </p>
        </div>
      ) : null}
      {isPersonal ? Object.entries(itemMessages).filter(([id]) =>
        openDialogItemId !== Number(id)
      ).map(([id, msg]) => (
        <div key={id} className={styles.operationStack}>
          <p className={styles.operation} role={msg.kind === "error" ? "alert" : "status"}>
            <span className={styles.operationText}>
              {msg.itemTitle ? `${msg.itemTitle}: ` : ""}{msg.text}
              {msg.kind === "error" ? <RequestIdSupportText requestId={msg.requestId} /> : null}
            </span>
            <span className={styles.operationActions}>
              {msg.kind === "error" && msg.retry ? (
                <button type="button" className={styles.control}
                  onClick={() => {
                    queueWorkspaceFocus(Number(id));
                    setItemMessages((current) => { const next = { ...current }; delete next[Number(id)]; return next; });
                    msg.retry?.();
                  }}>
                  {msg.retryLabel ?? "Retry"}
                </button>
              ) : null}
              <button type="button" className={styles.control}
                aria-label={msg.kind === "error" ? "Dismiss error" : "Dismiss status message"}
                onClick={() => {
                  queueWorkspaceFocus(Number(id));
                  setItemMessages((current) => { const next = { ...current }; delete next[Number(id)]; return next; });
                }}>
                Dismiss
              </button>
            </span>
          </p>
        </div>
      )) : null}

      <section aria-label={isPersonal ? "Personal wishlist games" : "Public wishlist preview games"}>
        <div className={styles.grid} ref={wishlistGridRef} aria-busy={isRefreshingPrices || view === "checking"}>
          {view !== "checking" ? filteredItems.map((item) => (
            <WishlistCard
              alertIsActive={alerts[item.id] ?? item.alertActive}
              authToken={authToken}
              canManage={isPersonal}
              isDeleting={deletingIds.has(item.id)}
              isUpdating={updatingIds.has(item.id)}
              item={item}
              message={openDialogItemId === item.id
                ? (operationMessage?.itemId === item.id ? operationMessage : itemMessages[item.id])
                : undefined}
              key={wishlistCardIdentity({ accountRevision: personalWishlistRevision, source, view }, item)}
              onAuthenticationRequired={handleAuthenticationRequired}
              onDelete={(candidate, button) => void handleDelete(candidate, button)}
              onTokenChanged={(nextToken) => {
                if (consumerLifetimeRef.current.active && consumerSessionRevision === readAuthSessionRevision()) setAuthToken(nextToken);
              }}
              onUpdateAlert={handleAlertUpdate}
              onDialogOpenChange={handleCardDialogOpenChange}
            />
          )) : null}
          {view === "checking" ? (
            <UxStatePanel className={styles.empty} title="Loading your wishlist" tone="loading" role="status"
              description="Checking your session and saved games…" />
          ) : null}
          {!isPersonal && view !== "checking" && displayedItems.length === 0 ? (
            <UxStatePanel className={styles.empty} title="No preview wishlist entries" tone="empty" role="status"
              description="Sign in to create your own wishlist.">
              <Link className={styles.control} href="/login?returnTo=%2Fwishlist">Sign in</Link>
              <ProductFeedRetry label="wishlist preview" />
            </UxStatePanel>
          ) : null}
          {isPersonal && displayedItems.length === 0 ? (
            <UxStatePanel className={styles.empty} title="Your personal wishlist is empty" tone="empty" role="status"
              description="Add a game or save one from Deals to start tracking prices.">
              <button className={styles.primary} type="button" aria-haspopup="dialog"
                onClick={(event) => openAdd(event.currentTarget)}>Add your first game</button>
              <Link className={styles.control} href="/deals">Explore Deals</Link>
            </UxStatePanel>
          ) : null}
          {view !== "checking" && displayedItems.length > 0 && filteredItems.length === 0 ? (
            <UxStatePanel className={styles.empty} title="No matching wishlist games" tone="empty" role="status"
              description="Try a different search or filter.">
              <button className={styles.control} type="button"
                onClick={() => { resetFilters(); searchRef.current?.focus(); }}>Reset search and filters</button>
            </UxStatePanel>
          ) : null}
        </div>
      </section>

      {isPersonal && authToken ? (
        <WishlistAlertPanel alertEvents={alertEvents} alertEventsLoading={alertEventsLoading}
          alertEventsMessage={alertEventsMessage} alerts={alerts} authToken={authToken}
          onAuthenticationRequired={handleAuthenticationRequired} onTokenChanged={setAuthToken}
          view={view} wishlistItems={displayedItems} />
      ) : null}

      {addIsOpen && addDialog && authToken ? (
        <WishlistDialog title="Add a game" trigger={addDialog.trigger} fallbackId="wishlist-add-game" onClose={closeAdd}>
          <AddWishlistItemForm token={authToken} onAdded={handleItemAdded}
            onAuthenticationRequired={handleAuthenticationRequired}
            onTokenChanged={(token) => { if (consumerLifetime.active && consumerSessionRevision === readAuthSessionRevision()) setAuthToken(token); }}
            onSubmitItem={handleAddItem}
            externalSubmitting={addSubmitting}
            externalMessage={addOperationMessage}
            onClearExternalMessage={() => setAddOperationMessage(null)} />
        </WishlistDialog>
      ) : null}
    </>
  );
}
