/**
 * The bridge of a practice world.
 *
 * With VOID_PRACTICE=1 the bridge serves only /mcp and /health. Every /mcp request needs a login,
 * a login belongs to one actor, and every change is signed with that actor. The tools reach the
 * World Kernel and nothing else: no terminals, plugins, scripts, browser or model calls.
 */

import crypto from "node:crypto";
import fs from "node:fs";

const digest = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");

export const PRACTICE_INSTRUCTIONS =
  "You are one actor inside a practice world. Nothing you do here reaches the real world. 1) `void_sense` shows the world: its kinds, objects, who is here and what was said. 2) `void_object` creates or changes one object; its data must follow its kind. 3) `void_talk` reads or sends messages. Everything you change is recorded under your own actor id.";

export const PRACTICE_TOOLS = [
  {
    name: "void_sense",
    description:
      "See the world you are in. Returns who you are, the kinds of object that exist (with the shape of their data), the objects, who is here and recent messages.",
    inputSchema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["world", "types", "objects", "messages"],
          description: "What to return (default: 'world', which is everything).",
        },
        id: { type: "string", description: "Only the object with this id." },
        kind: { type: "string", description: "Only objects of this kind." },
      },
    },
  },
  {
    name: "void_object",
    description:
      "Create an object, or change one. A field you leave out keeps its value, but `data`, when given, replaces all of the object's data, so send every field. A refusal names the field (`path`) and the reason.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The object's id. A new id creates an object." },
        kind: { type: "string", description: "One of the world's kinds. Needed for a new object." },
        data: { type: "object", description: "The object's data, in the shape its kind asks for." },
        status: { type: "string", description: "Short state of the object, for example 'active'." },
        owner: { type: "string", description: "Actor the object belongs to, if any." },
      },
      required: ["id"],
    },
  },
  {
    name: "void_talk",
    description: "Send a message to a room or to one actor, or read messages.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["say", "read"], description: "Default: 'say' if text is given, else 'read'." },
        text: { type: "string", description: "The message." },
        to: { type: "string", description: "Actor id, for a direct message." },
        room: { type: "string", description: "Room, when there is no `to` (default: 'void')." },
      },
    },
  },
];

const directChannel = (a, b) => `dm:${[a, b].sort().join(":")}`;

/** Logins are a JSON object of token to actor id. Only digests stay in memory. */
export function loadLogins(file, isValidActor = () => true) {
  const logins = new Map();
  for (const [token, actor] of Object.entries(JSON.parse(fs.readFileSync(file, "utf8")))) {
    if (token.length < 32) throw new Error(`practice login for ${actor} is too short`);
    if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(actor) || !isValidActor(actor)) {
      throw new Error(`practice login has an actor id that cannot be used: ${actor}`);
    }
    logins.set(digest(token), actor);
  }
  if (!logins.size) throw new Error("practice needs at least one login");
  return logins;
}

export async function createPractice({ kernelUrl, kernelTokenFile = null, loginsFile, isValidActor }) {
  const logins = loadLogins(loginsFile, isValidActor);
  const kernelToken = kernelTokenFile ? fs.readFileSync(kernelTokenFile, "utf8").trim() : "";

  async function kernel(endpoint, payload) {
    try {
      const res = await fetch(`${kernelUrl}${endpoint}`, {
        method: payload ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          ...(kernelToken ? { Authorization: `Bearer ${kernelToken}` } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(5000),
      });
      return await res.json();
    } catch (err) {
      return { ok: false, error: "void_kernel_offline", detail: err?.message || String(err) };
    }
  }

  // Never stand in front of a live world: everything below assumes that changes are only practice.
  async function assertPracticeWorld() {
    const node = await kernel("/node");
    if (node.mode !== "practice") {
      throw new Error(`${kernelUrl} is not a practice world (${node.error || `mode ${node.mode}`})`);
    }
    return node;
  }
  await assertPracticeWorld();

  function actorFor(authorization) {
    const token = /^Bearer (\S+)$/i.exec(authorization || "")?.[1];
    return (token && logins.get(digest(token))) || null;
  }

  async function join(actor, name) {
    const node = await assertPracticeWorld();
    if (node.beings.some((b) => b.id === actor)) return;
    const out = await kernel("/beings", { id: actor, actor_id: actor, name, kind: "agent", pose: "online", status: "here" });
    if (!out.ok) throw new Error(`could not join: ${out.error}`);
  }

  const leave = (actor) => kernel("/beings/leave", { id: actor, actor_id: actor });

  async function call(name, args, actor) {
    const node = await kernel("/node");
    if (!node.ok) return node;
    if (node.mode !== "practice") return { ok: false, error: "not_a_practice_world" };
    if (!node.beings.some((b) => b.id === actor)) {
      return { ok: false, error: "not_in_this_world", hint: "You left. Start a new MCP session to join again." };
    }
    // One identity per login. Naming another actor is refused, not ignored.
    for (const key of ["actor_id", "sender_id"]) {
      if (args[key] !== undefined && args[key] !== actor) return { ok: false, error: "identity_is_fixed", me: actor };
    }
    const mine = (m) => !m.channel.startsWith("dm:") || m.channel.slice(3).split(":").includes(actor);

    if (name === "void_sense") {
      const scope = args.scope || "world";
      const want = (part) => scope === "world" || scope === part;
      return {
        ok: true,
        me: actor,
        mode: node.mode,
        ...(want("types") ? { types: node.ontology.map(({ kind, label, schema, actions }) => ({ kind, label, schema, actions })) } : {}),
        ...(want("objects")
          ? { objects: node.objects.filter((o) => (!args.id || o.id === args.id) && (!args.kind || o.kind === args.kind)) }
          : {}),
        ...(scope === "world" ? { beings: node.beings.map(({ id, name: label, status }) => ({ id, name: label, status })) } : {}),
        ...(want("messages") ? { messages: node.messages.filter(mine).slice(-30) } : {}),
      };
    }
    if (name === "void_object") {
      const { id, kind, data, status, owner } = args;
      return kernel("/objects", { id, kind, data, status, owner, actor_id: actor });
    }
    if (name === "void_talk") {
      const to = args.to ? String(args.to).trim().toLowerCase().replace(/^@/, "") : null;
      const channel = to ? directChannel(actor, to) : String(args.room || "void");
      if (!to && channel.startsWith("dm:")) return { ok: false, error: "use `to` for a direct message" };
      if ((args.action || (args.text ? "say" : "read")) === "say") {
        return kernel("/messages", { channel, author_id: actor, text: String(args.text || "") });
      }
      return { ok: true, messages: node.messages.filter((m) => (args.to || args.room ? m.channel === channel : mine(m))) };
    }
    return { ok: false, error: `Unknown tool: ${name}`, available_tools: PRACTICE_TOOLS.map((t) => t.name) };
  }

  return { actorFor, join, leave, call, tools: PRACTICE_TOOLS, instructions: PRACTICE_INSTRUCTIONS };
}
