/** What the page and the bridge (bridge/attached.mjs) both know of a file that goes along with words. */

/** `hc put` takes no more. */
export const MOST = 8 * 1024 * 1024;
export const TOO_LARGE = "At most 8 MB can go along.";
/** As it stands with the words it went with. `picture`: the page can show it. */
export type Sent = { id: string; name: string; picture?: boolean };
