"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getCapabilities, normalizeAuthError, submitChallenge, type Capabilities } from "@/lib/auth";
import { AUTH_STATE_EVENT, isAuthSessionInvalidatedError, readAuthSessionRevision,
  readAuthToken, withAuthSessionRetry } from "@/lib/auth-client";
import { authFieldError } from "@/lib/auth-form";
import AuthPasswordField from "./AuthPasswordField";
import RequestIdSupportText from "./RequestIdSupportText";
import scene from "./AccountScene.module.css";
import styles from "./SecurityProduct.module.css";

function useCapabilities() {
  const [value, setValue] = useState<Capabilities | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    void getCapabilities(controller.signal).then(result => {
      if (!controller.signal.aborted) setValue(result);
    }, () => { if (!controller.signal.aborted) setValue(null); });
    return () => controller.abort();
  }, []);
  return value;
}

export function DeliveryNotice() {
  const capabilities = useCapabilities();
  return <>
    {capabilities?.alertEmail
      ? "Target emails require a verified address and both email and target alerts enabled."
      : capabilities ? "Email delivery is disabled. You can still save preferences."
        : "Email delivery availability is unconfirmed."}
    {" "}Other switches save preferences only. Check Wishlist history for individual alert events.
    {capabilities?.scheduledRefresh ? " Automatic checks are enabled for eligible USD alerts." : ""}
  </>;
}

export default function AccountMail({ flow, onVerified }: {
  flow: "verification" | "recovery";
  onVerified?: () => void;
}) {
  const capabilities = useCapabilities();
  const recovery = flow === "recovery";
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<{ message: string; requestId: string | null } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current!;
    const revision = readAuthSessionRevision();
    function retire() {
      if (revision === readAuthSessionRevision()) return;
      pending.current?.abort();
      setOpen(false);
    }
    window.addEventListener(AUTH_STATE_EVENT, retire);
    element.showModal();
    return () => {
      window.removeEventListener(AUTH_STATE_EVENT, retire);
      pending.current?.abort();
      pending.current = null;
      element.close();
    };
  }, [open]);

  useEffect(() => { if (open) input.current?.focus(); }, [open, confirm]);

  if (!capabilities?.[flow]) return null;
  const label = recovery ? "Reset password" : "Verify email";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const code = String(data.get("code") ?? "").trim();
    const newPassword = String(data.get("password") ?? "");
    if (confirm && recovery) {
      const issue = authFieldError("password", newPassword, "register");
      if (issue) return setError({ message: issue, requestId: null });
    }
    const controller = new AbortController();
    pending.current = controller;
    const revision = readAuthSessionRevision();
    const isCurrent = () => !controller.signal.aborted && readAuthSessionRevision() === revision;
    setBusy(true);
    setError(null);
    try {
      if (recovery) {
        await submitChallenge(confirm
          ? { flow: "recovery", step: "confirm", body: { code, newPassword } }
          : { flow: "recovery", step: "request", body: { email: String(data.get("email")).trim() } }, controller.signal);
      } else {
        const token = readAuthToken();
        if (!token) return setError({ message: "Please sign in again.", requestId: null });
        await withAuthSessionRetry(token, active => submitChallenge(confirm
          ? { flow: "verification", step: "confirm", token: active, body: { code } }
          : { flow: "verification", step: "request", token: active, body: null }, controller.signal),
          failure => normalizeAuthError(failure).status === 401, { sessionRevision: revision, isCurrent });
      }
      if (!isCurrent()) return;
      form.reset();
      if (!confirm) {
        setConfirm(true);
        return;
      }
      setOpen(false);
      setMessage(recovery ? "Password reset. Sign in with your new password." : "Email verified.");
      if (!recovery) onVerified?.();
    } catch (failure) {
      if (!isCurrent() || isAuthSessionInvalidatedError(failure)) return;
      const details = normalizeAuthError(failure);
      setError({ requestId: details.requestId, message: details.status === 400 && confirm
        ? "Check your code and details. The code may have expired." : details.message });
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return <>
    <button type="button" className={scene.link} onClick={() => {
      setConfirm(false); setMessage(""); setError(null); setBusy(false); setOpen(true);
    }}>{recovery ? "Forgot password?" : label}</button>
    {message && <p role="status">{message}</p>}
    {open && <dialog ref={dialog} className={styles.dialog} aria-labelledby="mail-heading"
      onCancel={event => { event.preventDefault(); if (!busy) setOpen(false); }}>
      <form method="post" onSubmit={submit} aria-busy={busy}>
        <h2 id="mail-heading">{label}</h2>
        {confirm ? <>
          <p>If eligible, check your inbox for a single-use code. It expires in 15 minutes.</p>
          <label>Account code
            <input ref={input} name="code" required type="password" autoComplete="one-time-code"
              minLength={43} maxLength={43} pattern="[A-Za-z0-9_\-]{43}" />
          </label>
          {recovery && <>
            <AuthPasswordField mode="register" name="password" label="New password" />
            <small>This signs you out of all sessions.</small>
          </>}
        </> : recovery ? <label>Account email
          <input ref={input} type="email" name="email" autoComplete="email" maxLength={320} required />
        </label> : <p>Request a verification code for your signed-in account’s email address.</p>}
        {error && <div role="alert">{error.message}<RequestIdSupportText requestId={error.requestId} /></div>}
        <div className={scene.actions}>
          <button className={scene.control} type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          <button className={scene.primary} type="submit" disabled={busy}>
            {busy ? "Working…" : confirm ? label : "Request code"}
          </button>
        </div>
        <button type="button" className={scene.link} disabled={busy}
          onClick={() => { setConfirm(!confirm); setError(null); }}>
          {confirm ? "Request another code" : "I already have a code"}
        </button>
      </form>
    </dialog>}
  </>;
}
