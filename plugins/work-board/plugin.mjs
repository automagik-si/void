/**
 * The work board: what is going on, as the copilot keeps it. The owner only looks. A `task` is one piece of work; the
 * thing `work`, of kind `board`, shows them all with its own face (board.tsx). Both kinds are private.
 *
 * Live, never written to the world:
 *   live[task]  { agents, preview }: the crew agents and `hc` terminals its `agent` names, one or a list (id, exact title or
 *               terminal address, or { id, as } to give it a short name), and
 *               where the page they make can be opened while it answers (bridge/previews.mjs)
 *   live.work   { agents: the copilot's subagents at work and named by no task, stale: [{ id, why }] tasks that say `now` and may not be }
 */

import { finishedAt, isDone, isFinished, isRead } from "../../web/app/src/queue.ts";
import { cards } from "./cards.mjs";

const STATES = ["you", "now", "waiting", "next", "later", "done"];
const text = { type: "string" };
// What the person will get. The bridge writes the times, and only the copilot may set "checked" (bridge/copilot-hook.sh).
const results = {
  type: "array", maxItems: 8, // seven, and what the person missed
  items: {
    type: "object", required: ["text", "state"],
    properties: { text: { type: "string", maxLength: 140 }, state: { enum: ["open", "shown", "checked"] }, note: { type: "string", maxLength: 200 }, shown_at: text, checked_at: text },
  },
};
// The real things a card is about. Void reads them itself (plugins/facts), so nobody types how they stand. A later version names each with one
// `name`, and `part` and `until` beside it: such a card is kept as it is here, and says "Not known" of them, so that a way back loses nothing.
const FACT = {
  part: { type: "string", maxLength: 80 }, until: { type: "string", maxLength: 60 },
  kind: { enum: ["change", "release", "page", "computer", "terminal", "task"] }, label: { type: "string", maxLength: 60 },
  repo: text, number: { type: "integer", minimum: 1 }, version: { type: "string", maxLength: 60 }, url: text, has: { type: "string", maxLength: 200 }, lacks: { type: "string", maxLength: 200 }, name: text, id: text,
};
const AT_WORK = new Set(["working", "quiet"]); // a crew agent that has not ended
const ADDRESS = /^(?:[\w.-]+\/)?t[0-9a-z]+$/; // t9w7, mac/t11s4
const REPORT = 2000;
const MISSING = "What was missing is there";
const WORDS = 400; // what is missing, in the person's words

const ofAgent = (a) => ({ ...a, report: a.report && a.report.length > REPORT ? `${a.report.slice(0, REPORT - 1)}…` : a.report });
/** A terminal's name as a person would say it: without a trailing " / 1", and not "x / x lead" but "x lead". */
function readable(title) {
  const short = title.replace(/\s*\/\s*1$/, ""), [a, b, ...more] = short.split(" / ");
  return b && !more.length && `${b} `.toLowerCase().startsWith(`${a} `.toLowerCase()) ? b : short;
}
const ofTerminal = ({ id, title, state, stands, where, project }) => ({ id, title: readable(title), state, ...(stands && { stands }), where, project, terminal: true });

export function createLive({ now = Date.now } = {}) {
  const stoppedSince = new Map(); // terminal address -> when it was first seen not at work

  return ({ things, agents, terminals, open = {} }) => {
    const out = {}, named = new Set(), stale = [];
    const look = (address, terminal) => {
      if (terminal?.state === "working") stoppedSince.delete(address);
      else if (!stoppedSince.has(address)) stoppedSince.set(address, now());
    };
    for (const task of things("task")) {
      const { agent, state } = task.data;
      const names = [agent].flat().map((n) => (typeof n === "string" ? { id: n } : n)).filter((n) => typeof n?.id === "string" && n.id);
      const its = [], doubts = [];
      let atWork = false;
      for (const { id: name, as } of names) {
        const called = (a) => (typeof as === "string" && as ? { ...a, as } : a);
        const crew = agents.find((a) => a.id === name || a.title === name);
        if (crew) {
          named.add(crew.id);
          its.push(called(ofAgent(crew)));
          if (AT_WORK.has(crew.state)) atWork = true;
          else doubts.push(`its agent ended: ${crew.state}`);
          continue;
        }
        if (!ADDRESS.test(name)) { doubts.push(`no agent or terminal is called ${name}`); continue; }
        if (!terminals) { atWork = true; continue; } // nothing is known of terminals, so nothing is claimed
        const terminal = terminals.find((t) => t.id === name);
        named.add(name);
        look(name, terminal);
        its.push(called(terminal ? ofTerminal(terminal) : { id: name, title: name, state: "closed", where: "", project: "", terminal: true }));
        // Only when it stopped since the task was written: who wrote it after that knew.
        if (terminal?.state === "working" || !(stoppedSince.get(name) > (task.updated_at_ms ?? 0))) atWork = true;
        else doubts.push(terminal ? `terminal ${name} is ${terminal.state}` : `terminal ${name} is closed`);
      }
      if (its.length || open[task.id]) out[task.id] = { agents: its, ...(open[task.id] && { preview: open[task.id] }) };
      if (isDone(task.data) && !isFinished(task.data) && !isRead(task.data)) stale.push({ id: task.id, why: "it is done, but there is no proof yet" });
      if (state === "now" && !names.length) stale.push({ id: task.id, why: "no agent is named" });
      else if (state === "now" && !atWork) stale.push({ id: task.id, why: doubts.join("; ") });
    }
    out.work = { agents: agents.filter((a) => AT_WORK.has(a.state) && !named.has(a.id)).map(ofAgent), stale };
    return out;
  };
}

/** Happy: the card goes (cards.mjs) and the task stays to be read again. Not yet: it is open again, with what is missing. */
function verdict({ data }, now, { happy, words }, by) {
  if (data.auto || !isFinished(data)) return null;
  const at = new Date(Math.max(now, finishedAt(data))).toISOString(), said = typeof words === "string" ? words.trim() : "", verdicts = data.verdicts ?? [];
  if (happy === true) return { data: { state: "done", done_at: new Date(finishedAt(data) || now).toISOString(), verdicts: [...verdicts, { happy, at, ...(by && { by }) }] } };
  if (happy !== false || !said || said.length > WORDS) return { wrong: `Say what is missing, in at most ${WORDS} letters.` };
  return {
    data: { state: "now", done_at: null, proof: null, report: null, note: null, spent: null, problem: said, results: [...(data.results ?? []).filter((r) => r.text !== MISSING).slice(-7), { text: MISSING, state: "open" }], verdicts: [...verdicts, { happy, at, words: said, ...(by && { by }) }] },
    say: `Not yet. What is missing: ${said}`,
  };
}

const live = createLive();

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
      face: null, // the page draws it (web/app/src/worker.tsx)
      cards: true, // each piece of work has a card of its own, also while the board lists it
      ownersWords: ["verdicts"], // nobody answers for them (bridge/things.mjs)
      actions: ["answer", "verdict"], // the owner's words, to whoever works on it (bridge/card-answers.mjs), and whether they are happy with it
      schema: {
        type: "object",
        required: ["title", "state"],
        properties: {
          title: text, project: text, state: { enum: STATES }, order: { type: "number" }, note: text, results, agent: {}, // one name or a list
          important: { type: "boolean" }, // it stands further in front in the queue (web/app/src/queue.ts)
          report: { type: "string", maxLength: 280 }, // what the person has now that it is finished
          // What shows that it is really there. Only op proof writes it (bridge/proofs.mjs).
          proof: { type: "array", maxItems: 3, items: { type: "object", required: ["label"], properties: { label: { type: "string", maxLength: 60 }, image: text, video: text, url: text } } },
          problem: { type: "string", maxLength: WORDS }, // what it solves, as the person would say it
          // What the person said of it, oldest first. `by` is an admin (bridge/roles.mjs); without it, it was the owner.
          verdicts: { type: "array", items: { type: "object", required: ["happy", "at"], properties: { happy: { type: "boolean" }, at: text, words: { type: "string", maxLength: WORDS }, by: { type: "object" } } } },
          facts: { type: "array", items: { type: "object", additionalProperties: false, properties: FACT } },
          waits_for: { type: "object", required: ["is"], additionalProperties: false, properties: { ...FACT, is: { type: "string", maxLength: 200 } } },
          links: { type: "array", maxItems: 3, items: { type: "object", required: ["label", "url"], properties: { label: { type: "string", maxLength: 40 }, url: text } } },
          ask: { type: "object", required: ["text"], properties: { text, recommend: text, options: { type: "array" }, urgent: { type: "boolean" }, from: text } }, // from: the overseer who asks
        },
      },
    },
  },
  things: [{ id: "work", kind: "board", data: { title: "Work", shows: ["task"] } }],
  live: async ({ previews, ...now }) => live({ ...now, open: await previews?.look(now.things("task"), now.agents) }),
  acts: { task: { verdict } },
  cards,
};
