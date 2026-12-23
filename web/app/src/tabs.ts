/** Whom the one chat talks to: a tab for each. Only the rules; unit.tsx draws them. */
import type { Agent } from "./crew";
import { agentNamed, namesOf } from "./places";

type CardRef = { id: string; title: string };
export type Aim =
  | { to: "claude"; card?: CardRef }
  | { to: "agent"; id: string; title: string; card?: CardRef }
  | { to: "person"; id: string; title: string };

export const CLAUDE: Aim = { to: "claude" };
export const keyOf = (aim: Aim) => (aim.to === "claude" ? `claude${aim.card ? ` ${aim.card.id}` : ""}` : `${aim.to} ${aim.id}`);

/** The one agent of a card. Several cannot all be meant, so then, as without any, the words are for Claude and about the card. */
export function aimAt(card: CardRef, data: Record<string, unknown> | null, agents: Agent[]): Aim {
  const names = data ? namesOf(data).filter(Boolean) : [];
  const agent = names.length === 1 ? agentNamed(agents, names[0]) : undefined;
  return agent ? { to: "agent", id: agent.id, title: agent.title, card } : { to: "claude", card };
}

/** Claude's own tab is always the first; `list` has the others, `at` is the key of the open one. */
export type Tabs = { list: Aim[]; at: string };
export const allOf = (tabs: Tabs) => [CLAUDE, ...tabs.list];
export const openOf = (tabs: Tabs) => tabs.list.find((a) => keyOf(a) === tabs.at) ?? CLAUDE;

export function openTab({ list }: Tabs, aim: Aim): Tabs {
  const key = keyOf(aim);
  if (key === keyOf(CLAUDE)) return { list, at: key };
  return { list: list.some((a) => keyOf(a) === key) ? list.map((a) => (keyOf(a) === key ? aim : a)) : [...list, aim], at: key };
}
/** The one that was open gives its place to the next one, else to the one before. */
export function closeTab({ list, at }: Tabs, key: string): Tabs {
  const i = list.findIndex((a) => keyOf(a) === key);
  if (i < 0) return { list, at };
  const left = list.filter((_, j) => j !== i);
  return { list: left, at: at === key ? keyOf(left[i] ?? left[i - 1] ?? CLAUDE) : at };
}
/** The person is done with a card: its tab goes, too, unless words wait in it. */
export function withoutCard(tabs: Tabs, card: string, waits: (key: string) => boolean): Tabs {
  return tabs.list.filter((a) => "card" in a && a.card?.id === card && !waits(keyOf(a))).reduce((t, a) => closeTab(t, keyOf(a)), tabs);
}

/** What was said after each thing the person wrote that is `mine`, with those. `before`: also what came before they wrote at all. */
export function turnsOf<M extends { from: string }>(messages: M[], mine: (m: M) => boolean, before = false): M[] {
  let on = before;
  return messages.filter((m) => { if (m.from === "human") on = mine(m); return on; });
}

/** What is typed after @ or # just before the cursor, where it stands, and the words without it. */
export type Asked = { sign: "@" | "#"; query: string; rest: string; from: number; to: number };
export function asked(words: string, at: number): Asked | null {
  const m = /(^|\s)([@#])([^@#\s][^@#\n]{0,40}|)$/.exec(words.slice(0, at));
  return m && { sign: m[2] as Asked["sign"], query: m[3]!.trim().toLowerCase(), rest: `${words.slice(0, m.index)} ${words.slice(at)}`.replace(/\s+/g, " ").trim(), from: m.index + m[1]!.length, to: at };
}
