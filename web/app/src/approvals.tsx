/**
 * What waits for the owner's yes in Arca, right above the line they type in. The yes is their passkey's signature over the
 * card's statement; Arca checks it (bridge/approvals.mjs). Nothing here can say yes without them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fromB64url, proofOf, challengeOf, split, type Waiting } from "./approval";

type List = { ready: boolean; origin?: string; passkeys?: string[]; cards: Waiting[] };
type Busy = "" | "passkey" | "adding" | "applying" | "declining";
const EMPTY: List = { ready: false, cards: [] };
const until = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const NO_KEY = "No passkey was used. If you closed the window, try again.";

async function post(action: string, body: object) {
  const r = await fetch(`/api/approvals/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!out.ok) throw new Error(out.message || "Arca did not accept it.");
  return out;
}

export function Approvals({ host }: { host: HTMLElement }) {
  const [list, setList] = useState<List>(EMPTY);
  const [busy, setBusy] = useState<Busy>("");
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [place, setPlace] = useState<HTMLElement | null>(null);
  const challenge = useRef<{ id: string; bytes: ArrayBuffer } | null>(null);

  const load = useCallback(async () => {
    try { const d = await (await fetch("/api/approvals", { cache: "no-store" })).json(); setList(d.ok ? d : EMPTY); } catch { /* the next event asks again */ }
  }, []);
  useEffect(() => {
    void load();
    const onEvent = (e: Event) => { const t = (e as CustomEvent).detail?.type; if (t === "init" || t === "approvals" || t === "approval") void load(); };
    addEventListener("void-sse-event", onEvent);
    const fresh = setInterval(load, 60_000); // a statement may be signed for some minutes only
    return () => { removeEventListener("void-sse-event", onEvent); clearInterval(fresh); };
  }, [load]);
  useEffect(() => {
    const el = document.createElement("div");
    host.after(el);
    setPlace(el);
    return () => el.remove();
  }, [host]);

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

  if (!place || !list.ready || (!card && !said)) return null;
  const here = list.origin === location.origin;
  const hasKey = Boolean(list.passkeys?.length);

  const run = async (what: () => Promise<void>) => {
    setSaid(null);
    try { await what(); } catch (e) {
      const err = e as Error;
      setSaid({ text: err.name === "NotAllowedError" ? NO_KEY : err.message, bad: true });
    } finally { setBusy(""); void load(); }
  };
  const add = () => run(async () => {
    setBusy("adding");
    const made = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: location.hostname, name: "Void" },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "Void approvals", displayName: "Void approvals" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { userVerification: "required", residentKey: "preferred" }, timeout: 180_000,
      },
    })) as PublicKeyCredential | null;
    const key = (made?.response as AuthenticatorAttestationResponse | undefined)?.getPublicKey();
    if (!made || !key) throw new Error(NO_KEY);
    await post("passkey", { id: made.id, key: btoa(String.fromCharCode(...new Uint8Array(key))) });
    setSaid({ text: "Your passkey is saved. Now you can approve." });
  });
  const approve = () => run(async () => {
    const ready = challenge.current?.id === card!.id ? challenge.current.bytes : await challengeOf(card!.statement);
    setBusy("passkey");
    const got = (await navigator.credentials.get({
      publicKey: { challenge: ready, rpId: location.hostname, userVerification: "required", timeout: 120_000, allowCredentials: list.passkeys!.map((id) => ({ type: "public-key" as const, id: fromB64url(id) })) },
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
      {said && <p className={said.bad ? "bad" : ""} role="status">{said.text}</p>}
      <footer>
        {!here
          ? <a className="yes" href={`${list.origin}/matrix`}>Open Void's own window to approve</a>
          : !hasKey
            ? <button type="button" className="yes" disabled={busy !== ""} onClick={() => void add()}>{busy === "adding" ? "Waiting for your passkey…" : "Add your passkey"}</button>
            : <button type="button" className="yes" disabled={busy !== "" || card.running} onClick={() => void approve()}>{busy === "passkey" ? "Waiting for your passkey…" : busy === "applying" || card.running ? "Arca is doing it…" : "Approve"}</button>}
        {here && <button type="button" disabled={busy !== "" || card.running} onClick={() => void decline()}>Decline</button>}
        {here && !hasKey && <span>Once. Arca trusts only this one for Void.</span>}
      </footer>
    </section>, place);
}
