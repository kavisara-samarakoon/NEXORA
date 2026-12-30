"use client";

import Link from "next/link";
import NotificationPreferencesPanel from "@/components/NotificationPreferencesPanel";
import RequestIdSupportText from "@/components/RequestIdSupportText";
import AccountIcon from "./AccountIcon";
import scene from "./AccountScene.module.css";
import styles from "./SettingsProduct.module.css";
import { normalizeAuthError, updateDisplayName, type AuthUser } from "@/lib/auth";
import {
  assertAuthSessionRevision,
  AUTH_STATE_EVENT,
  clearAuthToken,
  isAuthSessionInvalidatedError,
  readAuthSessionRevision,
  readAuthToken,
  readCurrentUser,
  updateSignedInUserCache,
  withAuthSessionRetry,
} from "@/lib/auth-client";
import {
  getServerDevicePreferencesSnapshot,
  isDevicePreferenceId,
  readStoredDevicePreferencesSnapshot,
  setDevicePreferenceFlag,
  toggleDeviceMotionPause,
  subscribeDevicePreferences,
} from "@/lib/device-preferences";
import { type FormEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { appearancePreferences } from "@/data/settings";

const sections = ["profile", "notifications", "appearance"] as const;
const controls = appearancePreferences.filter(item => item.interactive);

type SettingsAuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: AuthUser }
  | { status: "unavailable"; message: string };

function initialsFor(user: AuthUser): string {
  const initials = user.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("");

  return (initials || user.username.slice(0, 2)).toUpperCase();
}

export default function SettingsCenter() {
  const consumerSessionRevision = readAuthSessionRevision();
  const consumerLifetimeRef = useRef({ active: false });
  const consumerLifetime = consumerLifetimeRef.current;
  const displayNameOpOwner = useRef<object | null>(null);
  const [retry, setRetry] = useState(0);
  const [section, setSection] = useState<typeof sections[number]>("profile");
  const [authState, setAuthState] = useState<SettingsAuthState>({ status: "loading" });
  const [authToken, setAuthToken] = useState<string | null>(null);
  const devicePreferences = useSyncExternalStore(
    subscribeDevicePreferences,
    readStoredDevicePreferencesSnapshot,
    getServerDevicePreferencesSnapshot,
  );
  const compactSaved = devicePreferences.compactMode;
  const glassSaved = devicePreferences.glassEffects;
  const [preferenceMessage, setPreferenceMessage] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const [editingDisplayName, setEditingDisplayName] = useState(false);
  const [displayNameDraft, setDisplayNameDraft] = useState("");
  const [displayNameSaving, setDisplayNameSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{
    kind: "success" | "error";
    text: string;
    requestId?: string | null;
  } | null>(null);
  const { motionPaused, reducedMotion } = devicePreferences;

  useEffect(() => {
    const lifetime = { active: true };
    consumerLifetimeRef.current = lifetime;
    return () => {
      lifetime.active = false;
      displayNameOpOwner.current = null;
    };
  }, []);

  const displayedPreferences: Record<string, boolean> = {
    "compact-mode": compactSaved,
    "glass-effects": glassSaved,
    animations: !motionPaused,
  };

  useEffect(() => {
    let active = true;
    let requestVersion = 0;

    async function refreshAuthState() {
      const version = ++requestVersion;
      const sessionRevision = readAuthSessionRevision();
      try {
        const user = await readCurrentUser();
        if (!active || version !== requestVersion || sessionRevision !== readAuthSessionRevision()) return;

        if (user) {
          const token = readAuthToken();
          setAuthToken(token);
          setAuthState(token
            ? { status: "authenticated", user }
            : { status: "anonymous" });
          if (!token) {
            setEditingDisplayName(false);
            setDisplayNameDraft("");
            setDisplayNameSaving(false);
            displayNameOpOwner.current = null;
          }
        } else {
          setAuthToken(null);
          setAuthState({ status: "anonymous" });
          setEditingDisplayName(false);
          setDisplayNameDraft("");
          setDisplayNameSaving(false);
          displayNameOpOwner.current = null;
        }
      } catch (error) {
        if (!active || version !== requestVersion || sessionRevision !== readAuthSessionRevision()) return;
        setAuthToken(null);
        setAuthState({ status: "unavailable", message: normalizeAuthError(error).message });
        setEditingDisplayName(false);
        setDisplayNameSaving(false);
        displayNameOpOwner.current = null;
      }
    }

    let activeRevision = readAuthSessionRevision();
    function handleAuthChange(event: Event) {
      if (activeRevision === readAuthSessionRevision()) {
        if (event.type === "storage") void refreshAuthState();
        else setAuthToken(readAuthToken());
        return;
      }
      activeRevision = readAuthSessionRevision();
      setAuthState({ status: "loading" });
      setAuthToken(null);
      setEditingDisplayName(false);
      setDisplayNameDraft("");
      displayNameOpOwner.current = null;
      setDisplayNameSaving(false);
      setProfileMessage(null);
      void refreshAuthState();
    }

    void refreshAuthState();
    window.addEventListener("storage", handleAuthChange);
    window.addEventListener(AUTH_STATE_EVENT, handleAuthChange);

    return () => {
      active = false;
      requestVersion += 1;
      window.removeEventListener("storage", handleAuthChange);
      window.removeEventListener(AUTH_STATE_EVENT, handleAuthChange);
    };
  }, [retry]);

  const signedInUser = authState.status === "authenticated" ? authState.user : null;
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editingDisplayName && section === "profile") editButton.current?.focus();
    wasEditing.current = editingDisplayName;
  }, [editingDisplayName, section]);

  function openDisplayNameEditor() {
    if (!signedInUser) return;
    setDisplayNameDraft(signedInUser.displayName);
    setProfileMessage(null);
    setEditingDisplayName(true);
  }

  async function handleDisplayNameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lifetime = consumerLifetimeRef.current;
    const sessionRevision = consumerSessionRevision;
    if (
      !lifetime.active ||
      sessionRevision !== readAuthSessionRevision() ||
      !authToken ||
      !signedInUser ||
      displayNameSaving
    ) {
      return;
    }

    const trimmed = displayNameDraft.trim();
    if (trimmed.length === 0 || trimmed.length > 100) {
      setProfileMessage({
        kind: "error",
        text: "Display name must be between 1 and 100 characters.",
      });
      return;
    }

    const opOwner = {};
    displayNameOpOwner.current = opOwner;
    const isCurrent = () =>
      lifetime.active &&
      displayNameOpOwner.current === opOwner &&
      sessionRevision === readAuthSessionRevision();

    setDisplayNameSaving(true);
    setProfileMessage(null);

    try {
      const result = await withAuthSessionRetry(
        authToken,
        (activeToken) => updateDisplayName(activeToken, trimmed),
        (error) => normalizeAuthError(error).status === 401,
        { sessionRevision, isCurrent },
      );
      if (!isCurrent()) return;
      assertAuthSessionRevision(result.sessionRevision);
      const cached = updateSignedInUserCache(result.value, result.sessionRevision);
      if (!cached || !isCurrent()) return;

      setAuthToken(result.token);
      setAuthState({ status: "authenticated", user: result.value });
      setEditingDisplayName(false);
      setProfileMessage({
        kind: "success",
        text: `Display name updated to "${result.value.displayName}" and saved to your account.`,
      });
    } catch (error) {
      if (
        !isCurrent() ||
        isAuthSessionInvalidatedError(error) ||
        sessionRevision !== readAuthSessionRevision()
      ) {
        return;
      }
      const details = normalizeAuthError(error);
      if (details.status === 401) {
        clearAuthToken();
        setAuthToken(null);
        setAuthState({ status: "anonymous" });
        setEditingDisplayName(false);
      } else {
        setProfileMessage({
          kind: "error",
          text: details.message,
          requestId: details.requestId,
        });
      }
    } finally {
      if (displayNameOpOwner.current === opOwner) {
        displayNameOpOwner.current = null;
      }
      if (lifetime.active && sessionRevision === readAuthSessionRevision()) {
        setDisplayNameSaving(false);
      }
    }
  }

  function togglePreference(id: string) {
    const item = controls.find((preference) => preference.id === id);
    if (!item) return;

    if (id === "animations") {
      const nextAnimationsEnabled = motionPaused;
      const persisted = toggleDeviceMotionPause();
      setPreferenceMessage(
        persisted
          ? nextAnimationsEnabled
            ? reducedMotion
              ? "Device-local setting saved. Your system reduced motion preference is still active."
              : "Device-local setting saved: animations enabled in this browser."
            : "Device-local setting saved: animations paused in this browser."
          : `Device-local setting applied for this session only (${item.label} ${nextAnimationsEnabled ? "enabled" : "paused"}); browser storage could not persist it across reloads.`,
      );
      return;
    }

    if (isDevicePreferenceId(id)) {
      const currentValue = id === "compact-mode" ? compactSaved : glassSaved;
      const nextValue = !currentValue;
      const { persisted } = setDevicePreferenceFlag(id, nextValue);
      setPreferenceMessage(
        persisted
          ? `Device-local preference saved in this browser: ${item.label} ${nextValue ? "enabled" : "disabled"}.`
          : `Device-local preference applied for this session only (${item.label} ${nextValue ? "enabled" : "disabled"}); browser storage could not persist it across reloads.`,
      );
      return;
    }
  }

  const handleNotificationAuthenticationRequired = useCallback(() => {
    if (!consumerLifetime.active || consumerSessionRevision !== readAuthSessionRevision()) {
      return;
    }
    clearAuthToken();
    setAuthToken(null);
    setAuthState({ status: "anonymous" });
  }, [consumerLifetime, consumerSessionRevision]);

  const accountAccess = authState.status === "loading" ? (
    <p role="status">Checking your session…</p>
  ) : authState.status === "unavailable" ? (
    <div>
      <p role="alert">{authState.message}</p>
      <button type="button" className={scene.control} onClick={() => {
        setAuthState({ status: "loading" });
        setRetry(value => value + 1);
      }}>Retry connection</button>
    </div>
  ) : (
    <div className={styles.guest}>
      <p>Sign in to edit your profile and notification preferences. Appearance settings work on this device.</p>
      <div className={scene.actions}>
        <Link href="/login?returnTo=%2Fsettings" className={scene.primary}>Sign in</Link>
        <Link href="/register?returnTo=%2Fsettings" className={scene.link}>Create account</Link>
      </div>
    </div>
  );

  return (
    <div className={styles.workspace}>
      <aside className={styles.rail}>
        <p className={scene.kicker}>Your space</p>
        <h1 className={scene.title}>Settings<span>.</span></h1>
        <nav aria-label="Settings sections">
          {sections.map(item => (
            <button key={item} type="button" aria-controls={`settings-${item}`}
              aria-current={section === item ? "true" : undefined} onClick={() => setSection(item)}>
              <AccountIcon name={item} />{item}
            </button>
          ))}
          <Link href="/security"><AccountIcon name="security" />Security <span aria-hidden="true">↗</span></Link>
        </nav>
      </aside>

      <div className={styles.editor}>
        <section id="settings-profile" hidden={section !== "profile"} aria-labelledby="profile-title">
          <div className={styles.banner}>
            <div className={styles.avatar} aria-hidden="true">{signedInUser ? initialsFor(signedInUser) : <AccountIcon name="profile" />}</div>
            <div>
              <h2 id="profile-title">{signedInUser?.displayName ?? "Player profile"}</h2>
              {signedInUser && <p>@{signedInUser.username}</p>}
            </div>
          </div>
          {signedInUser ? (
            <>
              {editingDisplayName ? (
                <form onSubmit={handleDisplayNameSubmit} className={styles.edit}>
                  <label htmlFor="settings-display-name">Display name</label>
                  <input id="settings-display-name" required autoFocus autoComplete="nickname" maxLength={100}
                    disabled={displayNameSaving} value={displayNameDraft} onChange={event => setDisplayNameDraft(event.target.value)} />
                  <div className={scene.actions}>
                    <button className={scene.primary} type="submit" disabled={displayNameSaving}>{displayNameSaving ? "Saving…" : "Save changes"}</button>
                    <button className={scene.control} type="button" disabled={displayNameSaving}
                      onClick={() => { setEditingDisplayName(false); setProfileMessage(null); }}>Cancel</button>
                  </div>
                </form>
              ) : (
                <div className={styles.row}>
                  <div><small>Display name</small><strong>{signedInUser.displayName}</strong></div>
                  <button ref={editButton} type="button" className={scene.control} onClick={openDisplayNameEditor}>Edit Display Name</button>
                </div>
              )}
              {profileMessage && <p role={profileMessage.kind === "error" ? "alert" : "status"}>
                {profileMessage.text} <RequestIdSupportText requestId={profileMessage.requestId} />
              </p>}
              <div className={styles.row}><div><small>Email address</small><strong>{signedInUser.email}</strong></div></div>
              <Link className={scene.link} href="/security">Manage password, sessions and sign-ins <AccountIcon name="arrow" /></Link>
            </>
          ) : accountAccess}
        </section>
        <section id="settings-notifications" hidden={section !== "notifications"} aria-labelledby="notification-title">
          <p className={scene.kicker}>Saved to your account</p>
          <h2 id="notification-title">Notifications</h2>
          <p>These preferences control which alerts you want. Email delivery depends on the configured provider.</p>
          <Link className={scene.link} href="/wishlist">Review Wishlist alerts <AccountIcon name="arrow" /></Link>
          {signedInUser && authToken ? (
            <NotificationPreferencesPanel key={consumerSessionRevision} authToken={authToken}
              onAuthenticationRequired={handleNotificationAuthenticationRequired} onTokenChanged={setAuthToken} />
          ) : accountAccess}
        </section>
        <section id="settings-appearance" hidden={section !== "appearance"} aria-labelledby="appearance-title">
          <p className={scene.kicker}>This browser</p>
          <h2 id="appearance-title">Appearance</h2>
          {controls.map(item => (
            <button className={styles.switchRow} type="button" role="switch" key={item.id}
              aria-checked={displayedPreferences[item.id]} aria-labelledby={item.id + "-label"}
              aria-describedby={item.id + "-description"} onClick={() => togglePreference(item.id)}>
              <span><strong id={item.id + "-label"}>{item.label}</strong>
                <small id={item.id + "-description"}>{item.description.replace("Device-local: ", "")}</small></span>
              <span className={styles.switch} aria-hidden="true" />
            </button>
          ))}
          {reducedMotion && <p>Your system’s reduced-motion preference takes priority.</p>}
          <p role="status">{preferenceMessage}</p>
        </section>
      </div>
    </div>
  );
}
