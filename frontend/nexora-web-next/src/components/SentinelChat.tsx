"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import RequestIdSupportText from "@/components/RequestIdSupportText";
import {
  AUTH_STATE_EVENT,
  clearAuthToken,
  ensureAuthToken,
  isAuthSessionInvalidatedError,
  readAuthSessionRevision,
  readAuthToken,
} from "@/lib/auth-client";
import { createSentinelRequestGuard } from "@/lib/sentinel-request-guard";
import {
  normalizeSentinelInsightError,
  requestSentinelInsight,
  withSentinelAuthRetry,
  type SentinelInsightContext,
  type SentinelInsightError,
  type SentinelInsightResponse,
  type SentinelProviderFallbackReason,
} from "@/lib/user-sentinel";

type GatewayAuthState = "checking" | "authenticated" | "anonymous" | "unavailable";

const gatewayContexts = [
  { value: "general", label: "General" },
  { value: "wishlist", label: "Wishlist" },
  { value: "deals", label: "Deals" },
  { value: "security", label: "Security" },
] as const satisfies readonly { value: SentinelInsightContext; label: string }[];

const prompts: Record<SentinelInsightContext, string> = {
  general: "What’s in my wishlist and the latest giveaway feed?",
  deals: "What’s the largest discount in the latest snapshot?",
  wishlist: "How many games and active alerts do I have?",
  security: "How can I spot a suspicious game store link?",
};

const fallbackReasonCopy: Record<SentinelProviderFallbackReason, string> = {
  gemini_not_configured: "External AI is not configured for this local session.",
  gemini_auth_failed: "The external provider rejected authentication.",
  gemini_model_unavailable: "The configured external AI model could not be found.",
  gemini_rate_limited: "The external provider is temporarily rate-limited.",
  gemini_non_success_response: "The external provider returned a non-success response.",
  gemini_invalid_response: "The external provider returned an unusable response.",
  gemini_timeout_or_network: "The external provider could not be reached in time.",
  gemini_configuration_invalid: "The external provider configuration is invalid.",
  gemini_unavailable: "The external provider is currently unavailable.",
  unknown: "The external provider could not complete the request.",
};

function GatewayResponseCard({ response }: { response: SentinelInsightResponse }) {
  const provider = response.provider === "gemini" ? "Gemini"
    : response.mode === "local-fallback" ? "Local fallback" : "Local guidance";
  const destination = response.context === "general" ? "giveaways" : response.context;
  return (
    <article className="insight">
      <header><strong>{response.context}</strong><span>{provider}</span></header>
      <p>{response.answer}</p>
      {response.mode === "local-fallback" && response.fallbackReason && (
        <p className="fallback">{fallbackReasonCopy[response.fallbackReason]} Showing local guidance.</p>
      )}
      {response.recommendations.length > 0 && <div role="group" aria-label="Top recommendations">
        <h3>Recommendations</h3>
        <ul>{response.recommendations.slice(0, 3).map((item, i) => <li key={i}>{item}</li>)}</ul>
      </div>}
      <div role="group" aria-label="Suggested next actions">
        <h3>Next steps</h3>
        {response.nextActions.slice(0, 3).map((item, i) => <p key={i}>{item}</p>)}
        <Link href={`/${destination}`}>Open {destination} ↗</Link>
      </div>
      {response.safetyNotes.length > 0 && <details>
        <summary>Safety notes</summary>
        <ul>{response.safetyNotes.map((item, i) => <li key={i}>{item}</li>)}</ul>
      </details>}
    </article>
  );
}

export default function SentinelChat() {
  const renderSessionRevision = readAuthSessionRevision();
  const inFlight = useRef<AbortController | null>(null);
  const requestLifetime = useRef<object | null>(null);
  const [draft, setDraft] = useState("");
  const [context, setContext] = useState<SentinelInsightContext>("general");
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [gatewayResponse, setGatewayResponse] = useState<SentinelInsightResponse | null>(null);
  const [gatewayError, setGatewayError] = useState<Pick<
    SentinelInsightError,
    "code" | "message" | "requestId"
  > | null>(null);
  const [requestState, setRequestState] = useState<"idle" | "submitting" | "cancelled">("idle");
  const isSubmitting = requestState === "submitting";
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [sessionRetryKey, setSessionRetryKey] = useState(0);
  const [authState, setAuthState] = useState<GatewayAuthState>("checking");
  const composerInputRef = useRef<HTMLInputElement>(null);
  const requestGuardRef = useRef(createSentinelRequestGuard());
  const authSessionRevisionRef = useRef(readAuthSessionRevision());

  const clearPrivateConversation = useCallback(() => {
    requestGuardRef.current.invalidate();
    inFlight.current?.abort();
    inFlight.current = null;
    setDraft("");
    setContext("general");
    setSubmittedMessage(null);
    setGatewayResponse(null);
    setGatewayError(null);
    setRequestState("idle");
  }, []);

  function returnMessageToComposer(message: string) {
    if (!requestLifetime.current || renderSessionRevision !== readAuthSessionRevision()) return;
    if (requestState === "cancelled") setRequestState("idle");
    setDraft(message);
    setGatewayError(null);
    window.requestAnimationFrame(() => composerInputRef.current?.focus());
  }

  useEffect(() => {
    let active = true;
    const requestGuard = requestGuardRef.current;
    requestLifetime.current = {};

    async function refreshAuthentication() {
      const revisionAtStart = readAuthSessionRevision();
      setAuthState("checking");
      const memoryToken = readAuthToken();
      if (memoryToken) {
        if (active) {
          setAuthToken(memoryToken);
          setAuthState("authenticated");
        }
        return;
      }

      try {
        const token = await ensureAuthToken();
        if (!active || readAuthSessionRevision() !== revisionAtStart) return;
        setAuthToken(token);
        setAuthState(token ? "authenticated" : "anonymous");
      } catch {
        if (!active || readAuthSessionRevision() !== revisionAtStart) return;
        setAuthToken(null);
        setAuthState("unavailable");
      }
    }

    function handleAuthChange() {
      const revision = readAuthSessionRevision();
      if (revision !== authSessionRevisionRef.current) {
        authSessionRevisionRef.current = revision;
        clearPrivateConversation();
      }
      void refreshAuthentication();
    }

    void refreshAuthentication();
    window.addEventListener(AUTH_STATE_EVENT, handleAuthChange);
    return () => {
      active = false;
      requestLifetime.current = null;
      requestGuard.invalidate();
      inFlight.current?.abort();
      inFlight.current = null;
      window.removeEventListener(AUTH_STATE_EVENT, handleAuthChange);
    };
  }, [clearPrivateConversation, sessionRetryKey]);

  async function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lifetime = requestLifetime.current;
    if (!lifetime || renderSessionRevision !== readAuthSessionRevision()
      || renderSessionRevision !== authSessionRevisionRef.current) return;
    const message = draft.trim();
    if (!message || isSubmitting || authState !== "authenticated" || !authToken) return;
    const requestGuard = requestGuardRef.current;
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const requestVersion = requestGuard.begin();
    const isCurrent = () => requestLifetime.current === lifetime && requestGuard.isCurrent(requestVersion)
      && renderSessionRevision === readAuthSessionRevision();

    setSubmittedMessage(message);
    setGatewayResponse(null);
    setGatewayError(null);

    setRequestState("submitting");
    try {
      const result = await withSentinelAuthRetry(
        authToken,
        (activeToken) => requestSentinelInsight(activeToken, { message, context }, controller.signal),
        { sessionRevision: renderSessionRevision, isCurrent },
      );
      if (!isCurrent()) return;
      setAuthToken(result.token);
      setAuthState("authenticated");
      setGatewayResponse(result.value);
      setDraft("");
    } catch (error) {
      if (!isCurrent() || isAuthSessionInvalidatedError(error)) return;
      const details = normalizeSentinelInsightError(error);
      if (details.status === 401) {
        clearAuthToken();
        clearPrivateConversation();
        setAuthToken(null);
        setAuthState("anonymous");
      } else {
        setGatewayError({
          code: details.code,
          message: details.message,
          requestId: details.requestId,
        });
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (isCurrent()) {
        setRequestState("idle");
      }
    }
  }

  const signedIn = authState === "authenticated";
  const busy = isSubmitting || authState === "checking";
  return (
    <section aria-labelledby="sentinel-chat-title">
      <div className="assistant-heading">
        <h2 id="sentinel-chat-title">{submittedMessage ? "Your question" : "What would you like to know?"}</h2>
        {isSubmitting && (
          <button type="button" onClick={() => {
            if (renderSessionRevision !== readAuthSessionRevision() || !inFlight.current) return;
            requestGuardRef.current.invalidate();
            inFlight.current.abort();
            inFlight.current = null;
            setRequestState("cancelled");
            setSubmittedMessage(null);
            if (submittedMessage) returnMessageToComposer(submittedMessage);
          }}>Cancel</button>
        )}
        {submittedMessage && !isSubmitting && (
          <button type="button" onClick={() => {
            clearPrivateConversation();
            composerInputRef.current?.focus();
          }}>Clear</button>
        )}
      </div>
      <div role="log" aria-live="polite" aria-label="Sentinel conversation">
        {submittedMessage && <p className="question">{submittedMessage}</p>}
        {isSubmitting && <p role="status">Preparing your answer…</p>}
        {requestState === "cancelled" && <p role="status">Request cancelled. Your question is ready to edit.</p>}
        {gatewayResponse && <GatewayResponseCard response={gatewayResponse} />}
        {gatewayError && <div role="alert">
          <strong>{gatewayError.code === "rate_limit_exceeded" ? "Request limit reached" : "Sentinel unavailable"}</strong>
          <p>{gatewayError.message}</p>
          <RequestIdSupportText requestId={gatewayError.requestId} />
          {submittedMessage && <button type="button" onClick={() => returnMessageToComposer(submittedMessage)}>
            Return message to composer
          </button>}
        </div>}
      </div>
      <form aria-busy={isSubmitting} onSubmit={submitQuestion}>
        <div className="topics" role="group" aria-label="Choose a topic">
          {gatewayContexts.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={context === value} disabled={isSubmitting}
              onClick={() => {
                if (draft === prompts[context]) setDraft(prompts[value]);
                setContext(value);
              }}>{label}</button>
          ))}
        </div>
        <button className="suggestion" type="button" disabled={isSubmitting}
          onClick={() => returnMessageToComposer(prompts[context])}>
          <span aria-hidden="true">↳</span>{prompts[context]}
        </button>
        <div className="composer">
          <label className="sr-only" htmlFor="sentinel-message">Message Sentinel</label>
          <input id="sentinel-message" ref={composerInputRef} type="text" value={draft} disabled={isSubmitting}
            maxLength={500} autoComplete="off" onChange={event => {
              if (requestState === "cancelled") setRequestState("idle");
              setDraft(event.target.value);
            }}
            aria-describedby="sentinel-composer-help" placeholder="Ask Sentinel…" />
          <button type="submit" aria-label="Send message to Sentinel" disabled={!signedIn || !draft.trim() || busy}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20V4m-7 7 7-7 7 7" />
            </svg>
          </button>
        </div>
        <small id="sentinel-composer-help">One question at a time. No saved history. Gemini may receive your question and a limited summary when enabled. Keep credentials private.</small>
      </form>
      {authState === "checking" && <p role="status">Checking your session…</p>}
      {!signedIn && authState !== "checking" && (
        <div className="assistant-access">
          <p role="status">{authState === "unavailable" ? "Session unavailable." : "Sign in to ask Sentinel."}</p>
          {authState === "unavailable" && <button type="button" onClick={() => setSessionRetryKey(value => value + 1)}>Retry session</button>}
          <Link href="/login?returnTo=%2Fsentinel">Sign in ↗</Link>
        </div>
      )}
    </section>
  );
}
