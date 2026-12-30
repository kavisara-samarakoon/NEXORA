"use client";

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ProductFeedRetry } from "@/components/ProductFeedNotice";
import SentinelButton from "@/components/SentinelButton";
import UxStatePanel from "@/components/UxStatePanel";
import {
  giveawayFilters,
  liveGiveawayPlatformFilters,
  liveGiveawayTypeFilters,
  type Giveaway,
  type GiveawayFilter,
  type LiveGiveaway,
  type LiveGiveawaysCatalog,
} from "@/data/giveaways";
import { getLiveGiveaways, type GiveawaysResult } from "@/lib/api";
import styles from "@/components/GiveawaysProduct.module.css";

type GiveawaysMode = "live" | "sample";

function safeGamerPowerDestinationUrl(value: string | null | undefined) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (host !== "www.gamerpower.com" && host !== "gamerpower.com") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeGiveawayMediaUrl(value: string | null | undefined) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function formatGiveawayDate(value: string | null | undefined, fallback: string) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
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

type Reward =
  | { kind: "live"; giveaway: LiveGiveaway }
  | { kind: "sample"; giveaway: Giveaway };

function rewardKey(reward: Reward) {
  return `${reward.kind}:${reward.giveaway.id}`;
}

function formatAvailability(giveaway: LiveGiveaway) {
  const endDate = formatGiveawayDate(giveaway.endsAtUtc, "");
  if (!endDate) return giveaway.endsAtUtc ? "End date unavailable" : "End date not supplied";
  const prefix = giveaway.status === "expired" ? "Ended" : giveaway.status === "active" ? "Ends" : "Listed end date";
  return `${prefix} ${endDate}`;
}

const availabilityLabels = {
  active: "Active",
  expired: "Expired",
  unknown: "Status unknown",
  sample: "Unverified sample",
};

function RewardImage({ src, title }: { src: string | null; title: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <span className={styles.artworkCaption}>Artwork unavailable</span>;
  // The server-rendered image can fail before its React error listener is attached.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={`${title} cover artwork`} className={styles.cardMediaImg}
    loading="lazy" decoding="async" referrerPolicy="no-referrer"
    ref={(image) => {
      if (image?.complete && image.naturalWidth === 0) setFailed(true);
    }}
    onError={() => setFailed(true)}
  />;
}

function RewardCard({ reward, onView }: {
  reward: Reward;
  onView: (reward: Reward, trigger: HTMLButtonElement) => void;
}) {
  const { giveaway } = reward;
  const titleId = `giveaway-title-${reward.kind}-${giveaway.id}`;
  const live = reward.kind === "live" ? reward.giveaway : null;
  const status = live?.status ?? "sample";
  const mediaUrl = live ? safeGiveawayMediaUrl(live.thumbnailUrl) ?? safeGiveawayMediaUrl(live.imageUrl) : null;

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <div className={styles.cardMedia}>
        {live
          ? <RewardImage key={mediaUrl} src={mediaUrl} title={giveaway.title} />
          : <span className={styles.artworkCaption}>Sample artwork unavailable</span>}
      </div>
      <span className={styles.statusBadge} data-availability={status}>
        {availabilityLabels[status]}
      </span>

      <div className={styles.cardSummary}>
        <h2 className={styles.cardTitle} id={titleId}>{giveaway.title}</h2>
        <p className={styles.cardMetadata}>
          {giveaway.platformLabel}{live?.type ? ` · ${live.type}` : ""}
        </p>
        <p className={styles.cardMetadata}>
          {reward.kind === "live" ? formatAvailability(reward.giveaway) : reward.giveaway.timer}
          {live?.worth ? ` · Listed value ${live.worth}` : ""}
        </p>
        <button
          className={styles.viewButton}
          type="button"
          aria-haspopup="dialog"
          aria-label={`${live?.status === "active" ? "View giveaway" : "Availability details"}: ${giveaway.title}`}
          onClick={(event) => onView(reward, event.currentTarget)}
        >
          {live?.status === "active" ? "View Giveaway" : "Availability Details"}
          <span aria-hidden="true">→</span>
        </button>
      </div>
    </article>
  );
}

function RewardDialog({ reward, trigger, searchRef, reminderIsSet, reminderMessage, onToggleReminder, onClose }: {
  reward: Reward;
  trigger: HTMLButtonElement;
  searchRef: RefObject<HTMLInputElement | null>;
  reminderIsSet: boolean;
  reminderMessage: string;
  onToggleReminder: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { giveaway } = reward;
  const live = reward.kind === "live" ? reward.giveaway : null;
  const destination = live ? safeGamerPowerDestinationUrl(live.claimUrl) : null;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const search = searchRef.current;
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      // A refresh can remove the trigger in the same React commit as the dialog.
      queueMicrotask(() => {
        const target = trigger.isConnected ? trigger : search;
        if (!dialog.open && target?.isConnected) target.focus({ preventScroll: true });
      });
    };
  }, [searchRef, trigger]);

  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="giveaway-detail-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className={styles.dialogHeader}>
        <div>
          <p className={styles.dialogEyebrow}>{availabilityLabels[live?.status ?? "sample"]}</p>
          <h2 id="giveaway-detail-title">{giveaway.title}</h2>
        </div>
        <button className={styles.closeButton} type="button" ref={closeRef}
          aria-label="Close giveaway details" onClick={onClose}>×</button>
      </div>
      <div className={styles.dialogBody}>
        {reward.kind === "live" ? (
          <>
            <p>{reward.giveaway.rawPlatforms || reward.giveaway.platformLabel} · {reward.giveaway.type} · {formatAvailability(reward.giveaway)}</p>
            {reward.giveaway.publishedAtUtc ? <p>Published {formatGiveawayDate(reward.giveaway.publishedAtUtc, "Unknown")}</p> : null}
            {reward.giveaway.description ? <p>{reward.giveaway.description}</p> : null}
            {reward.giveaway.instructions ? (
              <p><strong>Eligibility &amp; claim steps:</strong> {reward.giveaway.instructions}</p>
            ) : <p>No additional eligibility instructions supplied. Check the provider listing for requirements.</p>}
            <p>Check eligibility and current availability with GamerPower before claiming.</p>
          </>
        ) : (
          <>
            <p>{reward.giveaway.platformLabel} · {reward.giveaway.genre}</p>
            <p>Sample list price {reward.giveaway.originalPrice}</p>
            <p>No verified claim destination, eligibility, region, entitlement type, or end date is available for this sample.</p>
          </>
        )}
        <div className={styles.dialogActions}>
          {destination ? (
            <a
              className={live?.status === "active" ? styles.claimLinkButton : styles.reminderButton}
              href={destination}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${live?.status === "active" ? "Open giveaway" : "View provider listing"} for ${giveaway.title} on GamerPower in a new tab`}
            >
              {live?.status === "active" ? "Open Giveaway" : live?.status === "expired" ? "View expired listing" : "Check provider listing"}
              <span aria-hidden="true">↗</span>
            </a>
          ) : live ? <p>Claim destination unavailable</p> : null}
          <button className={styles.reminderButton} type="button" aria-pressed={reminderIsSet}
            aria-describedby="giveaway-reminder-note"
            aria-label={`${reminderIsSet ? "Remove" : "Mark"} page-only preview reminder for ${giveaway.title}`}
            onClick={onToggleReminder}>
            {reminderIsSet ? "Marked on page" : "Preview reminder"}
          </button>
        </div>
        <p id="giveaway-reminder-note" className={styles.reminderNote}>
          This preview is page-only, so no reminder is saved and no notification will be sent.
        </p>
        <p className={styles.reminderNote} role="status">{reminderMessage}</p>
      </div>
    </dialog>
  );
}

export default function GiveawaysExplorer({
  giveaways,
  source,
  initialLiveCatalog,
}: GiveawaysResult & { initialLiveCatalog?: LiveGiveawaysCatalog }) {
  const [liveCatalog, setLiveCatalog] = useState<LiveGiveawaysCatalog | null>(
    initialLiveCatalog ?? null,
  );
  const [mode, setMode] = useState<GiveawaysMode>(
    initialLiveCatalog?.source === "gamerpower" ? "live" : "sample",
  );
  const [isRefreshingLive, setIsRefreshingLive] = useState(false);
  const preferSample = useRef(false);
  const [activeFilter, setActiveFilter] = useState<GiveawayFilter>("All");
  const [livePlatformFilter, setLivePlatformFilter] = useState<string>("All");
  const [liveTypeFilter, setLiveTypeFilter] = useState<string>("All Types");
  const [searchQuery, setSearchQuery] = useState("");
  const [reminders, setReminders] = useState<Set<string>>(() => new Set());
  const [reminderMessage, setReminderMessage] = useState("");
  const [detail, setDetail] = useState<{ reward: Reward; trigger: HTMLButtonElement } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const filterTrigger = useRef<HTMLElement>(null);

  const isLiveMode = mode === "live" && liveCatalog?.source === "gamerpower";
  const liveGiveaways = useMemo(
    () => (isLiveMode ? liveCatalog.giveaways : []),
    [isLiveMode, liveCatalog],
  );

  const filteredLiveGiveaways = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return liveGiveaways.filter((item) => {
      const matchesSearch =
        !query ||
        item.title.toLowerCase().includes(query) ||
        item.platformLabel.toLowerCase().includes(query) ||
        (item.rawPlatforms ?? "").toLowerCase().includes(query) ||
        item.type.toLowerCase().includes(query);
      if (!matchesSearch) return false;
      if (livePlatformFilter !== "All") {
        const raw = (item.rawPlatforms ?? "").toLowerCase();
        if (
          item.platformLabel !== livePlatformFilter &&
          !raw.includes(livePlatformFilter.toLowerCase())
        ) {
          return false;
        }
      }
      if (liveTypeFilter !== "All Types" && item.type !== liveTypeFilter) {
        return false;
      }
      return true;
    });
  }, [liveGiveaways, livePlatformFilter, liveTypeFilter, searchQuery]);

  const filteredGiveaways = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return giveaways.filter((giveaway) => {
      const matchesSearch =
        !query ||
        giveaway.title.toLowerCase().includes(query) ||
        giveaway.platformLabel.toLowerCase().includes(query) ||
        giveaway.genre.toLowerCase().includes(query);

      if (!matchesSearch) return false;
      if (activeFilter === "All") return true;
      return giveaway.platformLabel === activeFilter;
    });
  }, [activeFilter, giveaways, searchQuery]);

  async function refreshLiveFeed() {
    preferSample.current = false;
    setIsRefreshingLive(true);
    try {
      const updated = await getLiveGiveaways();
      const nextMode = !preferSample.current && updated.source === "gamerpower" ? "live" : "sample";
      setLiveCatalog(updated);
      if (!preferSample.current) setMode(nextMode);
      setDetail((current) => {
        if (!current || current.reward.kind !== nextMode) return null;
        if (current.reward.kind === "sample") return current;
        const freshOffer = updated.giveaways.find((item) => item.id === current.reward.giveaway.id);
        return freshOffer ? { ...current, reward: { kind: "live", giveaway: freshOffer } } : null;
      });
    } finally {
      setIsRefreshingLive(false);
    }
  }

  function toggleReminder(giveawayId: string) {
    const reminderAlreadySet = reminders.has(giveawayId);
    setReminderMessage(
      reminderAlreadySet
        ? "Preview reminder removed."
        : "Reminder marked for this page only. It is not saved and will not send a notification.",
    );
    setReminders((current) => {
      const next = new Set(current);
      if (next.has(giveawayId)) next.delete(giveawayId);
      else next.add(giveawayId);
      return next;
    });
  }

  function resetFilters() {
    setActiveFilter("All");
    setLivePlatformFilter("All");
    setLiveTypeFilter("All Types");
    setSearchQuery("");
  }

  const displayedCount = isLiveMode ? filteredLiveGiveaways.length : filteredGiveaways.length;
  const totalCount = isLiveMode ? liveGiveaways.length : giveaways.length;
  const providerUnavailable = liveCatalog?.source === "unavailable";
  const selectedPlatform = isLiveMode ? livePlatformFilter : activeFilter;
  const hasTypeFilter = isLiveMode && liveTypeFilter !== "All Types";

  function selectSource(nextMode: GiveawaysMode) {
    if (nextMode === "sample") {
      preferSample.current = true;
      setMode("sample");
    } else if (liveCatalog?.source === "gamerpower") {
      setMode("live");
    } else {
      void refreshLiveFeed();
    }
  }

  function selectPlatform(platform: string) {
    if (isLiveMode) setLivePlatformFilter(platform);
    else setActiveFilter(platform as GiveawayFilter);
  }

  function viewReward(reward: Reward, trigger: HTMLButtonElement) {
    setReminderMessage("");
    setDetail({ reward, trigger });
  }

  return (
    <>
      <section className={styles.filterPanel} aria-label="Search and filter giveaways">
        <div className={styles.toolbar}>
          <div className={styles.searchField}>
            <svg className={styles.searchIcon} viewBox="0 0 20 20" width="18" height="18"
              fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="9" cy="9" r="5.4" />
              <path d="M13.2 13.2 17 17" strokeLinecap="round" />
            </svg>
            <label className="sr-only" htmlFor="giveaway-search">Search giveaways</label>
            <input ref={searchRef} id="giveaway-search" className={styles.searchInput} type="search"
              placeholder="Search giveaways…" value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)} />
            {searchQuery ? (
              <button className={styles.searchClear} type="button" aria-label="Clear giveaway search"
                onClick={() => { setSearchQuery(""); searchRef.current?.focus(); }}>
                <span aria-hidden="true">×</span>
              </button>
            ) : null}
          </div>

          <details className={styles.filters} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.preventDefault();
            event.currentTarget.open = false;
            filterTrigger.current?.focus();
          }}>
            <summary ref={filterTrigger} className={styles.filterToggle} aria-label="Filters" title="Filters">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor"
                strokeWidth="1.5" aria-hidden="true">
                <path d="M3 5h14M3 10h14M3 15h14M7 3v4m6 1v4m-5 1v4" strokeLinecap="round" />
              </svg>
            </summary>
            <div className={styles.filterOptions}>
              <label className={styles.selectControl}>
                Platform
                <select className={styles.input} value={selectedPlatform}
                  onChange={(event) => selectPlatform(event.target.value)}>
                  {(isLiveMode ? liveGiveawayPlatformFilters : giveawayFilters).map((platform) => (
                    <option key={platform} value={platform}>{platform === "All" ? "All platforms" : platform}</option>
                  ))}
                </select>
              </label>
              {isLiveMode ? (
                <label className={styles.selectControl}>
                  Giveaway type
                  <select className={styles.input} value={liveTypeFilter}
                    onChange={(event) => setLiveTypeFilter(event.target.value)}>
                    {liveGiveawayTypeFilters.map((type) => <option key={type} value={type}>{type}</option>)}
                  </select>
                </label>
              ) : null}
            </div>
          </details>
        </div>

        <div className={styles.resultsBar}>
          <span className={styles.resultsCount} role="status"><strong>{displayedCount}</strong> giveaway entries</span>
          <label className={styles.sourceChoice}>
            <span className="sr-only">Giveaway catalog source</span>
            {isLiveMode ? <span className={styles.liveIndicator} aria-hidden="true" /> : null}
            <select className={styles.sourceSelect} value={mode}
              onChange={(event) => selectSource(event.target.value as GiveawaysMode)}>
              <option value="live" disabled={isRefreshingLive}>Live Giveaways</option>
              <option value="sample">Sample Catalog</option>
            </select>
          </label>
          <div className={styles.providerStatus}>
            <span className={styles.providerCopy} role="status">
              <a className={styles.inlineLink} href="https://www.gamerpower.com" target="_blank" rel="noopener noreferrer">GamerPower.com</a>
              {isRefreshingLive ? <span>Checking availability…</span> : isLiveMode ? (
                <>
                  <span>{liveCatalog.cacheState}</span>
                  <span>Checked {formatRefreshTimestamp(liveCatalog.lastRefreshedAtUtc)}</span>
                </>
              ) : <span>{providerUnavailable ? "Live feed unavailable" : "Sample view"}</span>}
            </span>
            <button className={styles.refreshButton} type="button"
              aria-label={providerUnavailable ? "Retry live giveaways" : "Refresh live giveaways"}
              title={providerUnavailable ? "Retry live giveaways" : "Refresh live giveaways"}
              disabled={isRefreshingLive} onClick={() => void refreshLiveFeed()}>
              <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor"
                strokeWidth="1.5" aria-hidden="true">
                <path d="M15 7a6 6 0 1 0 1 6M15 3v4h-4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {providerUnavailable ? <span>Retry</span> : null}
            </button>
          </div>
        </div>

        {selectedPlatform !== "All" || hasTypeFilter ? (
          <div className={styles.appliedFilters} aria-label="Applied filters">
            {selectedPlatform !== "All" ? (
              <button className={styles.chip} type="button" aria-label={`Clear platform filter: ${selectedPlatform}`}
                onClick={() => { selectPlatform("All"); filterTrigger.current?.focus(); }}>{selectedPlatform} <span aria-hidden="true">×</span></button>
            ) : null}
            {hasTypeFilter ? (
              <button className={styles.chip} type="button" aria-label={`Clear giveaway type filter: ${liveTypeFilter}`}
                onClick={() => { setLiveTypeFilter("All Types"); filterTrigger.current?.focus(); }}>{liveTypeFilter} <span aria-hidden="true">×</span></button>
            ) : null}
          </div>
        ) : null}

        {isLiveMode ? (
          liveCatalog.cacheState === "stale" && liveCatalog.notice ? (
            <p className={styles.notice} role="status"><strong>Showing cached GamerPower giveaways.</strong> {liveCatalog.notice}</p>
          ) : null
        ) : (
          <p className={styles.notice} role="status">
            {providerUnavailable ? <strong>Live giveaways unavailable. </strong> : null}
            <strong>Unverified sample catalog.</strong> These are not verified offers and have no claim links or verified deadlines.
            {providerUnavailable && liveCatalog.notice ? ` ${liveCatalog.notice}` : null}
          </p>
        )}
      </section>

      <section className={styles.resultsSection}
        aria-label={isLiveMode ? "Live giveaway entries" : "Giveaway sample entries"}>
        <div className={styles.grid} aria-busy={isRefreshingLive}>
          {isLiveMode
            ? filteredLiveGiveaways.map((giveaway) => (
                <RewardCard key={giveaway.id} reward={{ kind: "live", giveaway }} onView={viewReward} />
              ))
            : filteredGiveaways.map((giveaway) => (
                <RewardCard key={`sample-${giveaway.id}`} reward={{ kind: "sample", giveaway }} onView={viewReward} />
              ))}

          {displayedCount === 0 ? (
            <div className={styles.stateSlot}>
              <UxStatePanel
                className="ux-state--grid giveaways-empty"
                description={
                  totalCount === 0
                    ? "The provider returned no displayed giveaway entries right now. Confirm current availability with each store or retry."
                    : (
                        <>
                          No entries in this displayed feed match{" "}
                          {searchQuery.trim() ? <>“{searchQuery.trim()}” and </> : null}
                          the active filter.
                        </>
                      )
                }
                role="status"
                title={totalCount === 0 ? "No giveaway entries available" : "No matching giveaways"}
                tone="empty"
              >
                {totalCount > 0 ? (
                  <button className="ux-state__action" type="button" onClick={resetFilters}>
                    Reset search and filters
                  </button>
                ) : (
                  <ProductFeedRetry label="giveaways" />
                )}
              </UxStatePanel>
            </div>
          ) : null}
        </div>
      </section>
      <footer className={styles.footer}>
        <span>{isLiveMode ? "Confirm offer availability and eligibility with the provider." : source === "api" ? "Seeded sample entries" : "Bundled sample entries"}</span>
        <div className={styles.sentinelPlacement}><SentinelButton /></div>
      </footer>
      {detail ? (
        <RewardDialog reward={detail.reward} trigger={detail.trigger} searchRef={searchRef}
          reminderIsSet={reminders.has(rewardKey(detail.reward))}
          reminderMessage={reminderMessage} onToggleReminder={() => toggleReminder(rewardKey(detail.reward))}
          onClose={() => setDetail(null)} />
      ) : null}
    </>
  );
}
