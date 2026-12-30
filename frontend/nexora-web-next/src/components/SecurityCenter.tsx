"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getAccountSecurity, normalizeAuthError, revokeSession, type AccountSecurity, type AccountSession } from "@/lib/auth";
import {
  AUTH_STATE_EVENT, changeAccountPassword, clearAuthToken, ensureAuthToken, isAuthSessionInvalidatedError,
  logout, readAuthSessionRevision, readAuthToken, withAuthSessionRetry,
} from "@/lib/auth-client";
import AccountMail from "./AccountMail";
import AuthPasswordField from "./AuthPasswordField";
import { authFieldError } from "@/lib/auth-form";
import AccountIcon from "./AccountIcon";
import OrbitArt from "./OrbitArt";
import RequestIdSupportText from "./RequestIdSupportText";
import scene from "./AccountScene.module.css";
import styles from "./SecurityProduct.module.css";

const labels = {
  EMAIL_VERIFIED: "Email verified",
  PASSWORD_CHANGED: "Password changed",
  SESSION_REVOKED: "Session revoked",
  REGISTER_SUCCESS: "Account created",
  LOGIN_SUCCESS: "Signed in",
  REFRESH_SUCCESS: "Session renewed",
} as const;

type State =
  | { status: "loading" | "guest" }
  | { status: "ready"; account: AccountSecurity }
  | { status: "error"; message: string; requestId: string | null };

type Action = "password" | "logout" | AccountSession;

function ActionDialog({ action, onClose, onConfirm }: {
  action: Action;
  onClose: () => void;
  onConfirm: (current: string, next: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; requestId: string | null } | null>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const title = action === "password" ? "Change password" : action === "logout" ? "Sign out here" : "Revoke session";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const current = String(data.get("current") ?? "");
    const next = String(data.get("next") ?? "");
    if (action === "password") {
      const message = authFieldError("password", current, "login")
        || authFieldError("password", next, "register")
        || (next === current ? "Choose a different new password." : "");
      if (message) return setError({ message, requestId: null });
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(current, next);
    } catch (failure) {
      if (isAuthSessionInvalidatedError(failure)) return;
      const details = normalizeAuthError(failure);
      if (details.status === 401) clearAuthToken();
      else setError({ ...details, message: action === "password" && details.status === 400
        ? "Check your current password and choose a different new password." : details.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby="action-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
      <form method="post" onSubmit={submit} aria-busy={busy}>
        <h2 id="action-title">{title}</h2>
        {action === "password" ? <>
          <p>Changing your password signs you out of every session, including this one.</p>
          <AuthPasswordField mode="login" name="current" label="Current password" />
          <AuthPasswordField mode="register" name="next" label="New password" />
        </> : <p>{action === "logout" ? "End your current session on this browser?"
          : `End access for the session last issued ${new Date(action.issuedAt).toLocaleString()}? You will stay signed in here.`}</p>}
        {error && <div role="alert">{error.message}<RequestIdSupportText requestId={error.requestId} /></div>}
        <div className={scene.actions}>
          <button className={scene.control} type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className={scene.primary} type="submit" disabled={busy}>{busy ? "Working…" : title}</button>
        </div>
      </form>
    </dialog>
  );
}

function Activity({ account, choose }: { account: AccountSecurity; choose: (action: Action) => void }) {
  const [signInsOnly, setSignInsOnly] = useState(false);
  const events = account.events.filter(event => !signInsOnly || event.type === "LOGIN_SUCCESS");
  const localTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      <div className={styles.summary}>
        <div><small>Signed in as</small><strong>@{account.username}</strong></div>
        <div><small>Active refresh sessions</small><strong>{account.activeSessions}</strong></div>
      </div>
      <div className={styles.filter}>
        <h2>Sessions</h2>
        <button className={scene.control} type="button" onClick={() => choose("password")}>Change password</button>
      </div>
      <p className={styles.caption}>Refresh tokens rotate on renewal. Revoking a session ends its access immediately.</p>
      <ul className={styles.sessions}>
        {account.sessions.map((session, index) => (
          <li key={session.sessionId}>
            <div>
              <strong>{session.current ? "Current session" : `Other session ${index}`}</strong>
              <small>Last issued {localTime.format(new Date(session.issuedAt))}</small>
              <small>Expires {localTime.format(new Date(session.expiresAt))}</small>
            </div>
            <button className={scene.control} type="button" onClick={() => choose(session.current ? "logout" : session)}
              aria-label={session.current ? "Sign out here" : `Revoke other session ${index}`}>
              {session.current ? "Sign out here" : "Revoke"}
            </button>
          </li>
        ))}
      </ul>
      {account.activeSessions > account.sessions.length && <small>Showing your current session and the 11 most recent others.</small>}
      <div className={styles.filter}>
        <h2>Recent activity</h2>
        <label><input type="checkbox" checked={signInsOnly} onChange={event => setSignInsOnly(event.target.checked)} /> Sign-ins only</label>
      </div>
      <p className={styles.caption}>Last 12 successful account events · Local time</p>
      {events.length ? (
        <ol className={styles.timeline}>
          {events.map(({ type, occurredAt }, index) => (
            <li key={occurredAt + type + index}>
              <AccountIcon name={type === "REFRESH_SUCCESS" ? "refresh" : type === "LOGIN_SUCCESS" ? "security" : "profile"} />
              <strong>{labels[type]}</strong>
              <time dateTime={occurredAt}>{localTime.format(new Date(occurredAt))}</time>
            </li>
          ))}
        </ol>
      ) : <p role="status">{signInsOnly ? "No sign-ins in the latest events." : "No activity recorded yet."}</p>}
    </>
  );
}

export default function SecurityCenter() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<{ revision: number; text: string } | null>(null);
  const revision = readAuthSessionRevision();
  const [leaving, setLeaving] = useState(false);
  const [failure, setFailure] = useState<{ revision: number; requestId: string | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const sessionRevision = readAuthSessionRevision();
    const isCurrent = () => active && sessionRevision === readAuthSessionRevision();

    async function load() {
      try {
        const token = await ensureAuthToken();
        if (!isCurrent()) return;
        if (!token) {
          setState({ status: "guest" });
          return;
        }
        const result = await withAuthSessionRetry(token, activeToken => getAccountSecurity(activeToken, controller.signal),
          error => normalizeAuthError(error).status === 401, { sessionRevision, isCurrent });
        if (isCurrent()) setState({ status: "ready", account: result.value });
      } catch (error) {
        if (!isCurrent() || isAuthSessionInvalidatedError(error)) return;
        const details = normalizeAuthError(error);
        if (details.status === 401) clearAuthToken();
        else setState({ status: "error", message: details.message, requestId: details.requestId });
      }
    }

    function changeSession() {
      if (isCurrent()) return;
      active = false;
      setAction(null);
      setState({ status: "loading" });
      setReload(value => value + 1);
    }
    window.addEventListener(AUTH_STATE_EVENT, changeSession);
    void load();
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener(AUTH_STATE_EVENT, changeSession);
    };
  }, [reload]);

  async function confirm(current: string, next: string) {
    if (revision !== readAuthSessionRevision() || !action) return;
    if (action === "logout") return signOut();
    if (action === "password") {
      await changeAccountPassword(revision, current, next);
      if (!readAuthToken() && readAuthSessionRevision() === revision + 1) {
        setNotice({ revision: revision + 1, text: "Password changed. Sign in again on each device." });
      }
      return;
    }
    const token = readAuthToken();
    if (!token) return;
    await withAuthSessionRetry(token, active => revokeSession(active, action.sessionId),
      error => normalizeAuthError(error).status === 401,
      { sessionRevision: revision, isCurrent: () => readAuthSessionRevision() === revision });
    if (revision !== readAuthSessionRevision()) return;
    setAction(null);
    setNotice({ revision, text: "The selected session is no longer active." });
    setState({ status: "loading" });
    setReload(value => value + 1);
  }

  async function signOut() {
    if (leaving) return;
    setLeaving(true);
    setFailure(null);
    try {
      await logout();
    } catch (error) {
      if (!readAuthToken()) setFailure({
        revision: readAuthSessionRevision(), requestId: normalizeAuthError(error).requestId,
      });
    } finally {
      setLeaving(false);
    }
  }

  return (
    <div className={styles.layout}>
      <div className={styles.overview}>
        <div className={styles.emblem}><OrbitArt variant="shield" /></div>
        <div>
          <p className={scene.kicker}>Account access</p>
          <h1 className={scene.title}>Security<span>.</span></h1>
          <p className={styles.lede}>Review sign-ins and session renewals across your account.</p>
          <Link href="/settings" className={scene.link}>Account settings <AccountIcon name="arrow" /></Link>
        </div>
      </div>
      <section className={styles.log} aria-label="Account sessions">
        {notice?.revision === revision && <p role="status">{notice.text}</p>}
        {action && state.status === "ready" && <ActionDialog action={action} onClose={() => setAction(null)} onConfirm={confirm} />}
        {failure && failure.revision === readAuthSessionRevision() && (
          <div role="alert">
            <p>Signed out locally. Server sign-out could not be confirmed.</p>
            <RequestIdSupportText requestId={failure.requestId} />
            <button className={scene.control} type="button" onClick={signOut} disabled={leaving}>Retry sign out</button>
          </div>
        )}
        {state.status === "loading" && <p role="status">Checking your session…</p>}
        {state.status === "guest" && !leaving && (
          <div className={styles.access}>
            <AccountIcon name="security" />
            <h2>View your activity</h2>
            <p>Sign in to see your recent account events and manage this session.</p>
            <div className={scene.actions}>
              <Link className={scene.primary} href="/login?returnTo=%2Fsecurity">Sign in</Link>
              <Link className={scene.link} href="/register?returnTo=%2Fsecurity">Create account</Link>
            </div>
          </div>
        )}
        {state.status === "error" && <div role="alert">
          <h2>Activity unavailable</h2>
          <p>{state.message}</p><RequestIdSupportText requestId={state.requestId} />
        </div>}
        {state.status === "ready" && <>
          {state.account.emailVerified ? <small>Email verified</small> :
            <AccountMail flow="verification" key={revision} onVerified={() => setReload(value => value + 1)} />}
          <Activity account={state.account} choose={setAction} />
        </>}
        {(state.status === "ready" || state.status === "error") && (
          <div className={scene.actions}>
            <button className={scene.control} type="button" onClick={() => {
              setState({ status: "loading" });
              setReload(value => value + 1);
            }}><AccountIcon name="refresh" />Refresh activity</button>
          </div>
        )}
        {leaving && <p role="status">Signing out…</p>}
      </section>
    </div>
  );
}
