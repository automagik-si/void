/** Who is in this Void right now, for the top of its chat (void-chat.tsx): nobody who is not connected counts as here. */
import type { Agent } from "./crew";
import type { Actor } from "./rooms";
import { CLAUDE, type Aim } from "./tabs";

/** `aim`: whom a press talks to; without one it is who looks. `ship`: one stands for it, else its name's first letters do. */
export type Here = { key: string; name: string; color?: string | null; ship?: boolean; word: string; says: string; here: boolean; aim?: Aim };
export type Copilot = { name: string; color?: string; connected: boolean; busy: boolean; stuck: boolean };

/** An overseer calls Void when it has something to say or to read. Silent for longer, only its terminal at work says that it is there. */
export const CALLED = 15 * 60_000;
const AT_WORK: Record<string, string> = { starting: "starting", working: "working", quiet: "quiet", waiting: "asks" };

export function whoIsHere({ me, actors, copilot, agents, now }: { me?: string; actors: Actor[]; copilot: Copilot | null; agents: Agent[]; now: number }): Here[] {
  const people = actors.filter((a) => a.kind === "human" && a.here).sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name));
  const leads = agents.filter((a) => a.leads).map((a): Here => {
    const works = a.mood === "works", here = works || (Boolean(a.joined) && now - Date.parse(a.last_at) < CALLED);
    return { key: `agent ${a.id}`, name: a.title, color: a.color, ship: true, word: works ? "working" : here ? "here" : "away", says: `leads ${a.leads}`, here, aim: { to: "agent", id: a.id, title: a.title } };
  });
  return [
    ...people.map((a): Here => (a.id === me ? { key: a.id, name: a.name, color: a.color, word: "you", says: "", here: true }
      : { key: a.id, name: a.name, color: a.color, word: "here", says: "", here: true, aim: { to: "person", id: a.id, title: a.name } })),
    ...(copilot ? [{ key: "claude", name: copilot.name, color: copilot.color, ship: true, word: !copilot.connected ? "away" : copilot.stuck ? "stuck" : copilot.busy ? "working" : "ready", says: "", here: copilot.connected, aim: CLAUDE }] : []),
    ...leads,
    ...agents.filter((a) => !a.leads && AT_WORK[a.state]).map((a): Here => ({ key: `agent ${a.id}`, name: a.title, color: a.color, ship: true, word: AT_WORK[a.state]!, says: a.now || a.doing, here: true, aim: { to: "agent", id: a.id, title: a.title } })),
  ].sort((a, b) => Number(b.here) - Number(a.here));
}
