/** The words and bytes of an approval, apart from the page. */
export type Detail = { label: string; value: string };
export type Waiting = { id: string; node: string; kind: "action" | "delete"; host: string; action: string; summary: string; details: Detail[]; uses: string; undo: string; expires: number; statement: string; page: string | null; running: boolean };

const PREFIX = "arca-kernel-approval/v1\narca-kernel-approve\n";
export const challengeOf = (statement: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(PREFIX + statement));

export const b64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** What Arca's verifier reads: the browser's answer, nothing added. */
export function proofOf(c: PublicKeyCredential) {
  const r = c.response as AuthenticatorAssertionResponse;
  return { alg: "ES256", authenticatorData: b64url(r.authenticatorData), clientDataJSON: b64url(r.clientDataJSON), credentialId: b64url(c.rawId), kind: "webauthn", signature: b64url(r.signature), v: 1 };
}

/** Short facts stand on the card; digests and long sentences are one press away. */
export function split(details: Detail[]) {
  const isShort = (d: Detail) => d.value.length <= 60 && !/[0-9a-f]{32}/.test(d.value);
  return { short: details.filter(isShort), long: details.filter((d) => !isShort(d)) };
}
