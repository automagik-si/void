/**
 * What waits for the owner's yes in Arca, right above the line they type in. The yes is their passkey's signature over the
 * card's statement; Arca checks it (bridge/approvals.mjs). Nothing here can say yes without them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fromB64url, proofOf, challengeOf, split, type Waiting } from "./approval";

type List = { ready: boolean; origin?: string; rp?: string; page?: string; passkeys?: string[]; cards: Waiting[] };
type Busy = "" | "passkey" | "applying" | "declining";
const EMPTY: List = { ready: false, cards: [] };
const until = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const NO_KEY = "No passkey was used. If you closed it, try again.";
const NOT_LISTED = "Your Arca does not take your passkey from this window yet. Run scripts/arca-approvals.sh and restart Arca.";

const Fingerprint = () => (
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4M14 13.12c0 2.38 0 6.38-1 8.88M17.29 21.02c.12-.6.43-2.3.5-3.02M2 12a10 10 0 0 1 18-6M2 16h.01M21.8 16c.2-2 .131-5.354 0-6M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2M8.65 22c.21-.66.45-1.32.57-2M9 6.8a6 6 0 0 1 9 5.2v2" />
  </svg>
);

async function post(action: string, body: object) {
  const r = await fetch(`/api/approvals/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!out.ok) throw new Error(out.message || "Arca did not accept it.");
  return out;
}

/** `place` belongs to the chat panel, which is built again now and then and puts it back each time. */
export function Approvals({ place }: { place: HTMLElement }) {
  const [list, setList] = useState<List>(EMPTY);
  const [busy, setBusy] = useState<Busy>("");
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const challenge = useRef<{ id: string; bytes: ArrayBuffer } | null>(null);

  const load = useCallback(async () => {
    if (window.VoidViewer?.()?.role !== "owner") return setList(EMPTY); // nobody else has any
    try { const d = await (await fetch("/api/approvals", { cache: "no-store" })).json(); setList(d.ok ? d : EMPTY); } catch { /* the next event asks again */ }
  }, []);
  useEffect(() => {
    void load();
    const onEvent = (e: Event) => { const t = (e as CustomEvent).detail?.type; if (t === "init" || t === "approvals" || t === "approval") void load(); };
    addEventListener("void-sse-event", onEvent);
    addEventListener("matrix-viewer-ready", load);
    const fresh = setInterval(load, 60_000); // a statement may be signed for some minutes only
    return () => { removeEventListener("void-sse-event", onEvent); removeEventListener("matrix-viewer-ready", load); clearInterval(fresh); };
  }, [load]);

  const card = list.cards[0];
  const statement = card?.statement;
  // Made ready before the press: a browser opens the passkey only right after one.
  useEffect(() => {
    challenge.current = null;
    if (card && statement) void challengeOf(statement).then((bytes) => { challenge.current = { id: card.id, bytes }; });
  }, [card?.id, statement]);
  useEffect(() => {
    if (!said || said.bad) return;
    const t = setTimeout(() => setSaid(null), 6000);
    return () => clearTimeout(t);
  }, [said]);

  if (!list.ready || (!card && !said)) return null;
  const here = list.origin === location.origin;
  const hasKey = Boolean(list.passkeys?.length);

  const run = async (what: () => Promise<void>) => {
    setSaid(null);
    try { await what(); } catch (e) {
      const err = e as Error;
      setSaid({ text: err.name === "NotAllowedError" ? NO_KEY : err.name === "SecurityError" ? NOT_LISTED : err.message, bad: true });
    } finally { setBusy(""); void load(); }
  };
  /** The passkey the owner already has in Arca, asked for right here: Arca's host lists this window's address for the browser. */
  const approve = () => run(async () => {
    const ready = challenge.current?.id === card!.id ? challenge.current.bytes : await challengeOf(card!.statement);
    setBusy("passkey");
    const got = (await navigator.credentials.get({
      publicKey: { challenge: ready, rpId: list.rp, userVerification: "required", timeout: 120_000, allowCredentials: list.passkeys!.map((id) => ({ type: "public-key" as const, id: fromB64url(id) })) },
    })) as PublicKeyCredential | null;
    if (!got) throw new Error(NO_KEY);
    setBusy("applying");
    await post("approve", { id: card!.id, proof: proofOf(got) });
    setSaid({ text: `Approved: ${card!.summary}` });
  });
  const decline = () => run(async () => {
    setBusy("declining");
    await post("decline", { id: card!.id });
    setSaid({ text: "Declined. Nothing was changed." });
  });

  if (!card) return createPortal(<div className="vc va-ask-arca done" role="status">{said!.text}</div>, place);
  const { short, long } = split(card.details);
  return createPortal(
    <section className={`vc va-ask-arca${card.kind === "delete" ? " danger" : ""}`} aria-label="Arca asks for your approval" aria-busy={busy !== ""}>
      <header><span>Arca asks{card.host ? ` · ${card.host}` : ""}</span><span>{list.cards.length > 1 ? `1 of ${list.cards.length} · ` : ""}until {until(card.expires)}</span></header>
      <h3>{card.summary}</h3>
      {card.uses && <p>{card.uses}</p>}
      {short.length > 0 && <dl>{short.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl>}
      {(long.length > 0 || card.undo) && (
        <details><summary>More</summary>
          <dl>{long.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}{card.undo && <div><dt>To undo</dt><dd>{card.undo}</dd></div>}</dl>
        </details>
      )}
      {here && !hasKey && !card.onArca && <p>Your Arca has no passkey yet. Add one on <a href={`${list.page}/auth/passkeys`} target="_blank" rel="noreferrer">its own page</a>.</p>}
      {said && <p className={said.bad ? "bad" : ""} role="status">{said.text}</p>}
      <footer>
        {!here
          ? <a className="yes" href={`${list.origin}/matrix`}>Open Void's own window to approve</a>
          : card.onArca ? <a className="yes" href={card.onArca} target="_blank" rel="noreferrer">Approve this one on Arca's page</a>
          : <button type="button" className="yes" disabled={busy !== "" || card.running || !hasKey} onClick={() => void approve()}><Fingerprint />{busy === "passkey" ? "Waiting for your fingerprint…" : busy === "applying" || card.running ? "Arca is doing it…" : "Approve"}</button>}
        {here && <button type="button" disabled={busy !== "" || card.running} onClick={() => void decline()}>Decline</button>}
      </footer>
    </section>, place);
}
