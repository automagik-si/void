/**
 * The work board: what is going on, as the copilot keeps it. The owner only looks. A `task` is one piece of work; the
 * thing `work`, of kind `board`, shows them all with its own face (board.tsx). Both kinds are private.
 *
 * Live, never written to the world:
 *   live[task]  { agents }: the crew agents and `hc` terminals its `agent` names, one or a list (id, exact title or
 *               terminal address)
 *   live.work   { agents: at work and named by no task, stale: [{ id, why }] tasks that say `now` and may not be }
 */

const STATES = ["you", "now", "waiting", "next", "later", "done"];
const text = { type: "string" };
const AT_WORK = new Set(["working", "quiet"]); // a crew agent that has not ended
const ADDRESS = /^(?:[\w.-]+\/)?t[0-9a-z]+$/; // t9w7, mac/t11s4
const REPORT = 2000;

const ofAgent = (a) => ({ ...a, report: a.report && a.report.length > REPORT ? `${a.report.slice(0, REPORT - 1)}…` : a.report });
const ofTerminal = ({ id, title, state, where, project }) => ({ id, title, state, where, project });

export function createLive({ now = Date.now } = {}) {
  const stoppedSince = new Map(); // terminal address -> when it was first seen not at work

  return ({ things, agents, terminals }) => {
    const out = {}, named = new Set(), stale = [];
    const look = (address, terminal) => {
      if (terminal?.state === "working") stoppedSince.delete(address);
      else if (!stoppedSince.has(address)) stoppedSince.set(address, now());
    };
    for (const task of things("task")) {
      const { agent, state } = task.data;
      const names = [agent].flat().filter((n) => typeof n === "string" && n);
      const its = [], doubts = [];
      let atWork = false;
      for (const name of names) {
        const crew = agents.find((a) => a.id === name || a.title === name);
        if (crew) {
          named.add(crew.id);
          its.push(ofAgent(crew));
          if (AT_WORK.has(crew.state)) atWork = true;
          else doubts.push(`its agent ended: ${crew.state}`);
          continue;
        }
        if (!ADDRESS.test(name)) { doubts.push(`no agent or terminal is called ${name}`); continue; }
        if (!terminals) { atWork = true; continue; } // nothing is known of terminals, so nothing is claimed
        const terminal = terminals.find((t) => t.id === name);
        named.add(name);
        look(name, terminal);
        its.push(terminal ? ofTerminal(terminal) : { id: name, title: name, state: "done", where: "", project: "" });
        // Only when it stopped since the task was written: who wrote it after that knew.
        if (terminal?.state === "working" || !(stoppedSince.get(name) > (task.updated_at_ms ?? 0))) atWork = true;
        else doubts.push(terminal ? `terminal ${name} is ${terminal.state}` : `terminal ${name} is closed`);
      }
      if (its.length) out[task.id] = { agents: its };
      if (state === "now" && !names.length) stale.push({ id: task.id, why: "no agent is named" });
      else if (state === "now" && !atWork) stale.push({ id: task.id, why: doubts.join("; ") });
    }
    out.work = {
      agents: [
        ...agents.filter((a) => AT_WORK.has(a.state) && !named.has(a.id)).map(ofAgent),
        ...(terminals ?? []).filter((t) => t.state === "working" && !named.has(t.id)).map(ofTerminal),
      ],
      stale,
    };
    return out;
  };
}

export default {
  id: "work-board",
  name: "Work board",
  description: "What is going on, kept by the copilot.",
  kinds: {
    board: {
      label: "Work board",
      private: true,
      face: "board.tsx",
      schema: { type: "object", required: ["title", "shows"], properties: { title: text, shows: { type: "array" } } },
    },
    task: {
      label: "Task",
      private: true,
      schema: {
        type: "object",
        required: ["title", "state"],
        properties: {
          title: text, project: text, state: { enum: STATES }, order: { type: "number" }, note: text, agent: {}, // one name or a list
          ask: { type: "object", required: ["text"], properties: { text, recommend: text, options: { type: "array" }, urgent: { type: "boolean" } } },
        },
      },
    },
  },
  things: [{ id: "work", kind: "board", data: { title: "Work", shows: ["task"] } }],
  live: createLive(),
};
