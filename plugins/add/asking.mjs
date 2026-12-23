/**
 * The copilot was asked to let a device or a person in. It cannot: it asks here, the question stands above the line the owner
 * types in, and a press opens "Add a device or a person" at the right way with what is known filled in. There the owner
 * chooses what a person may do, and gets the code or the link. Neither ever comes to the copilot, and nor does a name from the network.
 */
import crypto from "node:crypto";

const fail = (error, message, status = 400) => ({ ok: false, status, error, message });
const DAYS = [1, 7, 30];

export function createAsking({ tell = () => {}, changed = () => {} } = {}) {
  const asks = new Map(); // id -> { id, what: "device" | "person", who?, days? }, only in memory
  function ask(one) {
    const same = [...asks.values()].find((a) => a.what === one.what && a.who === one.who), id = same?.id ?? crypto.randomBytes(8).toString("hex");
    asks.set(id, { id, ...one });
    changed();
    return { ok: true, id, message: "Nothing is open yet. It stands above the line your human types in. A press there opens it for them, and they do the rest themselves." };
  }
  return {
    stand: () => ({ ok: true, asks: [...asks.values()] }),
    device: () => ask({ what: "device" }),
    person({ who, days = 7 } = {}) {
      const name = typeof who === "string" ? who.replace(/\s+/g, " ").trim() : "";
      if (!name || name.length > 100) return fail("bad_who", "who is their name or address, as your human said it.");
      if (!DAYS.includes(days)) return fail("bad_days", `days is ${DAYS.join(", ")}.`);
      return ask({ what: "person", who: name, days });
    },
    /** The owner's press: yes opens it on their page. */
    press({ id, yes } = {}) {
      const one = asks.get(id);
      if (!one || typeof yes !== "boolean") return fail("gone", "This was decided already.", 409);
      asks.delete(id);
      changed();
      const what = one.what === "device" ? "adding a device" : `inviting ${one.who}`;
      tell(yes ? `Your human opened ${what}. They do the rest themselves.` : `Your human said No to ${what}.`);
      return { ok: true };
    },
  };
}
