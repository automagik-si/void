/** Which card each agent works on: the card of the thing whose `agent` names it, by its id or its exact title. */
import type { Agent } from "./crew";

export type Assigned = Agent & { card: string | null; asks: boolean; home?: boolean };
type Place = { id: string; data: Record<string, unknown> };

export const namesOf = (data: Place["data"]) => [data.agent].flat().map((n) => (n && typeof n === "object" ? (n as { id?: unknown }).id : n));
/** Two of one title: the work was given out again, and the later one has it. */
export const agentNamed = (agents: Agent[], name: unknown) =>
  agents.find((a) => a.id === name || (a.hc && a.hc === name)) ?? agents.filter((a) => a.title === name).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
// Of several cards that name it: where the work needs the person, then where it goes on now.
const urgency = ({ data }: Place) => (data.state === "you" ? 0 : data.state === "now" ? 1 : 2);

export function assign(agents: Agent[], places: Place[]): Assigned[] {
  const at = new Map<string, Place>();
  for (const place of [...places].sort((a, b) => urgency(a) - urgency(b))) for (const name of namesOf(place.data)) {
    const agent = agentNamed(agents, name);
    if (agent && !at.has(agent.id)) at.set(agent.id, place);
  }
  return agents.map((a) => { const place = at.get(a.id); return { ...a, card: place?.id ?? null, asks: !a.ended_at && place?.data.state === "you" }; });
}
