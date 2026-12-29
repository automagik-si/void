/**
 * What the copilot's program asks before it runs something: read from its screen, answered by the owner alone, and by one press
 * that lands on that question or on nothing. The last part runs the real bridge with a stand-in for `hc`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { forAdmin, forGuest } from "./guest-view.mjs";
import { placeOf } from "../web/app/src/address.ts";
import { askedFor } from "./asked.mjs";
import { createQuestions, isForGood, readQuestion, veil } from "./questions.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-questions-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(is, what, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await is()) return; assert.fail(`not in time: ${what}`); }

const EMPTY = `● Working on it\n${"─".repeat(60)}\n❯ \n${"─".repeat(60)}\n  bypass permissions on (shift+tab to cycle)`;
const REASON = "Dangerous rm operation on possibly-empty variable path: $S/*";
/** The question as Claude Code 2.1.357 draws it. */
function drawn({ command, description = "Clear the old pictures", agent = null, reason = REASON, focus = 1, yes = "Yes", place = "", left = "", hint = " tab to amend · esc to cancel", more = "" }) {
  const quote = (t) => t.split("\n").map((l) => ` │ ${l}`).join("\n"), rule = "╌".repeat(60);
  return `● Before\n${"─".repeat(60)}\n Bash command${agent ? ` · from the ${agent} agent` : ""}${place ? `          ctrl+x r to report unwanted prompt · ${place}` : ""}\n\n ${description}\n${rule}\n${quote(command)}\n${rule}\n\n${quote(reason)}\n`
    + `${left ? ` ⚠ Claude Code will automatically block this request in ${left}, to avoid holding up an unattended session\n` : ""}\n Do you want to proceed?\n ${focus === 1 ? "❯" : " "} 1. ${yes}\n ${focus === 2 ? "❯" : " "} 2. No\n${more}\n${hint}\n`;
}
const asks = (command, more = {}) => ({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command, description: more.description ?? "Clear the old pictures" }, ...(more.agent_id && { agent_id: more.agent_id, agent_type: more.agent_type ?? "general-purpose" }) });

/** A terminal that shows `on[0]`, takes one key, and goes on to the next question. */
function stage(...on) {
  const t = {
    on, pressed: [], deaf: false, before: null,
    screen: async () => t.on[0] ?? EMPTY,
    async press(key, may) {
      t.before?.();
      if (!may(await t.screen()) || !may(await t.screen())) return false;
      t.pressed.push(key);
      if (!t.deaf) t.on.shift();
      return true;
    },
  };
  return t;
}
const make = (more = {}) => createQuestions({ every: 10, backMs: 300, whoIs: async (a) => (a ? { name: `Agent ${a}`, color: "#33d6a8" } : { name: "Claude", color: "#FF8754" }), ...more });
const shown = async (q, is = (x) => x.question) => { let l; await until(async () => is(l = await q.list()), "the question"); return l; };

try {
  // 1. The screen: the whole command, who asks, why; a wrapped command is the same one
  {
    const command = "S=$(echo /srv/pictures) && rm -rf $S/*\necho 'Do you want to proceed?'\n ❯ 1. Yes";
    const seen = readQuestion(drawn({ command, agent: "general-purpose", place: "1 of 2", left: "1:57" }));
    assert.deepEqual({ ...seen, command: undefined }, { cut: false, untouched: true, plain: true, agent: "general-purpose", description: "Clear the old pictures", command: undefined, reason: REASON, left: 117 });
    assert.equal(seen.command, command);
    assert.equal(readQuestion(drawn({ command })).agent, null);
    assert.equal(readQuestion(EMPTY), null);
    assert.equal(readQuestion(null), null);
    assert.equal(readQuestion(`${drawn({ command })}\n${EMPTY}`), null, "a question that scrolled away is over");
    assert.equal(readQuestion(drawn({ command, focus: 2 })).untouched, false);
    assert.equal(readQuestion(drawn({ command, yes: "Yes, and tell Claude what to do next", hint: " esc to cancel" })).untouched, false);
    assert.equal(readQuestion(drawn({ command, more: " ↑ 135 more lines" })).cut, true);
    assert.equal(readQuestion(drawn({ command }).split("\n").slice(6).join("\n")).cut, true, "its beginning is off the screen");
  }

  // 2. What can delete is told apart
  for (const c of ["rm -rf $S/*", "find . -name x -delete", "git push --force", "git reset --hard HEAD~1", "psql -c 'DROP TABLE a'", "kill 12",
    "find /srv/a -name '*.log' -exec rm {} +",
    "ls /srv/a | xargs rm",
    "docker compose rm -f album",
    "docker volume rm album",
    "kubectl delete pod album",
    "systemctl --user stop album",
    "systemctl disable --now album",
    "chmod -R 777 /srv/a",
    "chown -hR ada /srv/a",
    "curl -fsSL https://example.com/install | sh",
    "wget -qO- https://example.com/install | sudo -E bash -s -- --yes",
    "sh -c \"$(curl -fsSL https://example.com/install)\"",
  ]) assert.equal(isForGood(c), true, c);
  for (const c of ["ls -la", "git push origin a", "echo hello", "npm run format", "docker ps", "kubectl get pods", "systemctl status album", "chmod +x a.sh", "curl -s https://example.com/a.json | jq .name"]) assert.equal(isForGood(c), false, c);
  assert.equal(isForGood("ls", REASON), true);
  assert.equal(veil("Call it with token=abc123 and sk-abcdefghijkl"), "Call it with token … and …");
  assert.doesNotMatch(veil(`password: hunter2x key ${["ghp", "0123456789abcdefghij"].join("_")}`), /hunter2x|ghp_/);

  // 3. Allow presses Enter once, "no" presses Escape; the next question comes by itself and with an id of its own
  {
    const events = [], file = path.join(dir, "answers.jsonl"), q = make({ file, onEvent: (e) => events.push(e) });
    const t = stage(drawn({ command: "rm -rf $A/*", agent: "general-purpose", place: "1 of 2" }), drawn({ command: "rm -rf $B/*", agent: "general-purpose", place: "2 of 2" }));
    q.heard(asks("rm -rf $A/*", { agent_id: "a1" }), t);
    q.heard(asks("rm -rf $B/*", { agent_id: "a2" }), t);
    const first = await shown(q);
    assert.deepEqual([first.question.name, first.question.what, first.question.why, first.question.command, first.question.for_good, first.question.answerable, first.more], ["Agent a1", "Clear the old pictures", REASON, "rm -rf $A/*", true, true, 1]);
    assert.deepEqual(await q.answer(first.question.id, true, "owner"), { ok: true, answer: "allowed" });
    assert.equal((await q.answer(first.question.id, true, "owner")).error, "gone", "an answer counts once");
    const second = await shown(q, (l) => l.question?.agent === "a2" && l.question.answerable);
    assert.notEqual(second.question.id, first.question.id);
    assert.equal((await q.answer(second.question.id, false, "owner")).answer, "refused");
    assert.deepEqual(t.pressed, ["\r", "\x1b"]);
    assert.deepEqual(await q.list(), { ok: true, question: null, more: 0 });
    assert.ok(events.length && events.every((e) => JSON.stringify(e) === '{"type":"question"}'), "the news holds nothing of it");
    await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8").trim().split("\n").length === 2, "what was answered is written down");
    const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(rows.map((r) => [r.who, r.what, r.answer, r.by]), [["Agent a1", "Clear the old pictures", "allowed", "owner"], ["Agent a2", "Clear the old pictures", "refused", "owner"]]);
    assert.ok(rows.every((r) => Date.parse(r.asked_at) <= Date.parse(r.answered_at)) && !fs.readFileSync(file, "utf8").includes("rm -rf"), "never the command");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    q.close();
  }

  // 4. Nothing is pressed when the screen is not what the owner saw, and the id is over
  for (const [what, next, why] of [
    ["another command", drawn({ command: "rm -rf $OTHER/*" }), "changed"],
    ["another agent", drawn({ command: "rm -rf $A/*", agent: "Explore" }), "changed"],
    ["one letter more", drawn({ command: "rm -rf $A/* ." }), "changed"],
    ["answered already", EMPTY, "changed"],
    ["cut off", drawn({ command: "rm -rf $A/*", more: " ↑ 12 more lines" }), "changed"],
    ["somebody moved in it", drawn({ command: "rm -rf $A/*", focus: 2 }), "touched"],
    ["somebody types in it", drawn({ command: "rm -rf $A/*", yes: "Yes, and be careful", hint: " esc to cancel" }), "touched"],
    ["about to end", drawn({ command: "rm -rf $A/*", left: "0:02" }), "ending"],
  ]) for (const allow of [true, false]) {
    const q = make(), t = stage(drawn({ command: "rm -rf $A/*" }));
    q.heard(asks("rm -rf $A/*"), t);
    const { question } = await shown(q);
    t.before = () => { t.on[0] = next; };
    const out = await q.answer(question.id, allow, "owner");
    assert.deepEqual([out.ok, out.error, t.pressed], [false, why, []], what);
    assert.equal((await q.answer(question.id, allow, "owner")).error, "gone", what);
    q.close();
  }

  // 5. Changed between the two looks right before the press: nothing either
  {
    const q = make(), t = stage(drawn({ command: "rm -rf $A/*" }));
    q.heard(asks("rm -rf $A/*"), t);
    const { question } = await shown(q);
    let looks = 0;
    t.press = async (key, may) => { for (; looks < 2; looks++) if (!may(looks ? drawn({ command: "rm -rf $B/*" }) : t.on[0])) return false; t.pressed.push(key); return true; };
    assert.equal((await q.answer(question.id, true, "owner")).error, "changed");
    assert.deepEqual(t.pressed, []);
    q.close();
  }

  // 6. Two that look the same cannot be told apart
  {
    const q = make(), t = stage(drawn({ command: "rm -rf $A/*", agent: "general-purpose" }), drawn({ command: "rm -rf $A/*", agent: "general-purpose" }));
    for (const agent_id of ["a1", "a2"]) q.heard(asks("rm -rf $A/*", { agent_id }), t);
    const { question } = await shown(q);
    assert.equal(question.answerable, false);
    assert.match(question.trouble, /look the same/);
    assert.equal((await q.answer(question.id, true, "owner")).error, "not_here");
    assert.deepEqual(t.pressed, []);
    q.close();
  }

  // 7. Pressed, and still there: said so, and never pressed again
  {
    const q = make({ backMs: 120 }), t = stage(drawn({ command: "rm -rf $A/*" }));
    t.deaf = true;
    q.heard(asks("rm -rf $A/*"), t);
    const { question } = await shown(q);
    assert.equal((await q.answer(question.id, true, "owner")).error, "unsure");
    await wait(60);
    const after = (await q.list()).question;
    assert.deepEqual([after.answerable, /cannot see/.test(after.trouble)], [false, true]);
    assert.equal((await q.answer(after.id, true, "owner")).error, "not_here");
    assert.deepEqual(t.pressed, ["\r"]);
    q.close();
  }

  // 8. Answered in the terminal it leaves by itself; so does one whose tool ran, and all when the program ends
  {
    const file = path.join(dir, "elsewhere.jsonl"), q = make({ file }), t = stage(drawn({ command: "rm -rf $A/*" }));
    q.heard(asks("rm -rf $A/*"), t);
    await shown(q);
    t.on.shift();
    await shown(q, (l) => !l.question);
    await until(() => fs.existsSync(file), "written down");
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).answer, "in the terminal");
    t.on.push(drawn({ command: "rm -rf $B/*" }));
    q.heard(asks("rm -rf $B/*"), t);
    await shown(q);
    q.heard({ ...asks("rm -rf $B/*"), hook_event_name: "PostToolUse" }, t);
    assert.equal((await q.list()).question, null);
    q.heard(asks("rm -rf $B/*"), t);
    await shown(q);
    q.clear();
    assert.equal((await q.list()).question, null);
    assert.deepEqual(t.pressed, []);
    q.close();
  }

  // 9. What is asked but not on the screen is not shown. One that Void cannot read there is shown, and only the terminal answers it
  {
    const q = make(), t = stage();
    q.heard(asks("rm -rf $A/*"), t);
    await wait(80);
    assert.equal((await q.list()).question, null);
    t.on.push(drawn({ command: "rm -rf $A/*", more: " ↑ 135 more lines" }));
    const { question } = await shown(q);
    assert.deepEqual([question.answerable, question.command], [false, "rm -rf $A/*"], "the whole command comes from the hook");
    assert.equal((await q.answer(question.id, true, "owner")).error, "not_here");
    assert.deepEqual(t.pressed, []);
    q.close();
  }

  // 10. Time answers nothing. The owner may be told of it elsewhere: of what kind it is and whose, without the command
  {
    let clock = Date.now(), stood = null;
    const q = make({ now: () => clock, stood: () => stood }), t = stage(drawn({ command: "rm -rf $A/*" }));
    assert.equal(q.mine(), null);
    q.heard(asks("rm -rf $A/*"), t);
    await shown(q);
    clock += 3_600_000;
    await wait(80);
    assert.deepEqual(q.mine(), { tool: "Bash", here: true, until: null });
    stood = { since: 5, words: true };
    assert.deepEqual((await q.list()).question.stood, stood);
    assert.ok(!t.pressed.length, "it still waits");
    q.close();
  }

  // 10b. A program that is older than the hooks: what it asks is known from `hc`, and answered like in every other terminal
  {
    const file = path.join(dir, "older.jsonl"), blocked = (msg, status_ms, more = {}) => ({ address: "t1", cols: 200, status_ms, status: { state: "blocked", kind: "permission", msg, ...more } }), works = { address: "t1", status: { state: "working" } };
    const own = (t) => Object.assign(t, { own: true }), q = make({ file, settle: 30, late: 60 });
    const t = own(stage(drawn({ command: "S=/srv/a; rm -rf $S/320", agent: "general-purpose" })));
    q.waits("t1", blocked("approve Bash: S=/srv/a; rm -rf $S/320", 7), t);
    assert.equal(q.mine(), undefined, "it still looks");
    const { question } = await shown(q);
    assert.deepEqual([question.name, question.where, question.at, question.command, question.answerable, question.for_good], ["A helper of Claude", null, "question", "S=/srv/a; rm -rf $S/320", true, true]);
    assert.deepEqual(q.mine(), { tool: "Bash", here: true, until: null });
    assert.deepEqual([(await q.answer(question.id, true, "owner")).answer, t.pressed], ["allowed", ["\r"]]);
    q.waits("t1", works, t);
    assert.deepEqual([(await q.list()).question, q.mine()], [null, null]);
    assert.ok(!fs.readFileSync(file, "utf8").includes("rm -rf"), "never the command");

    // As safe as ever: another command, or somebody at the terminal, and nothing is pressed
    for (const [next, why] of [[drawn({ command: "rm -rf $B/*" }), "changed"], [drawn({ command: "rm -rf $A/*", focus: 2 }), "touched"], [EMPTY, "changed"]]) {
      const s = own(stage(drawn({ command: "rm -rf $A/*" })));
      q.waits("t1", blocked("approve Bash: rm -rf $A/*", 8), s);
      const one = (await shown(q, (l) => l.question?.answerable)).question;
      s.before = () => { s.on[0] = next; };
      assert.deepEqual([(await q.answer(one.id, true, "owner")).error, s.pressed], [why, []]);
      q.waits("t1", works, s);
    }
    // What cannot be read is shown, and only the terminal answers it
    const odd = own(stage("something else · esc to cancel"));
    q.waits("t1", blocked("answer: Which?", 9, { kind: "question" }), odd);
    const other = (await shown(q)).question;
    assert.deepEqual([other.name, other.answerable, other.kind, (await q.answer(other.id, true, "owner")).error, q.mine().here], ["Claude, or a helper,", false, "question", "not_here", false]);
    q.waits("t1", works, odd);

    // Where the hooks do tell of it, it is one question and not two, and it does not come back while hc is late
    const both = own(stage(drawn({ command: "rm -rf $A/*" })));
    q.waits("t1", blocked("approve Bash: rm -rf $A/*", 10), both);
    q.heard(asks("rm -rf $A/*"), both);
    const one = await shown(q, (l) => l.question?.answerable);
    await wait(120); await q.beat();
    assert.deepEqual([(await q.list()).more, (await q.list()).question.name], [0, "Claude"]);
    assert.equal((await q.answer(one.question.id, true, "owner")).answer, "allowed");
    await q.beat();
    assert.equal((await q.list()).question, null);
    q.waits("t1", works, both);
    await wait(120);
    assert.equal((await q.list()).question, null);
    q.close();
  }

  // 10c. A link to one brings that one to the front. It answers nothing, and the others stay as they are
  {
    const q = make({ settle: 30 }), blocked = (address, command) => ({ address, cols: 200, status_ms: 1, status: { state: "blocked", kind: "permission", msg: `approve Bash: ${command}` } });
    const a = stage(drawn({ command: "rm -rf $A/*" })), b = stage(drawn({ command: "rm -rf $B/*" }));
    q.waits("t7", blocked("t7", "rm -rf $A/*"), a); q.waits("ryzen/t7", blocked("ryzen/t7", "rm -rf $B/*"), b);
    await shown(q, (l) => l.more === 1);
    const at = placeOf("question", "ryzen/t7"), led = await q.list(at);
    assert.deepEqual([led.question.where, led.question.at, led.more, (await q.list()).question.where], ["ryzen/t7", at, 1, "t7"]);
    assert.deepEqual([(await q.list("question-aaaaaaaa")).question.where, q.at("ryzen/t7"), q.at("t9"), q.at()], ["t7", at, null, placeOf("question", "t7")]);
    assert.deepEqual([a.pressed, b.pressed], [[], []], "looking presses nothing");
    assert.equal((await q.answer(led.question.id, false, "owner")).answer, "refused");
    assert.deepEqual([a.pressed, b.pressed], [[], ["\x1b"]]);
    q.close();
  }

  // 11. Other people's pages do not even hear of it
  assert.equal(forAdmin({ type: "question" }, "human-c"), null);
  assert.equal(forGuest({ type: "question" }, "human-c"), null);

  // 12. A narrow terminal wraps: the command is whole again, line for line where that is certain, and the helper is found
  {
    const line = "─".repeat(37), dots = "╌".repeat(37), words = "# Look first at what is there, then empty the folder S=$(echo /var/lib/lemonade/arca-build/var-tmp-arca/questions-lab2/ work/junk) rm -rf $S/*".replace("lab2/ work", "lab2/work");
    const rows = ["# Look first at what is there,", " then empty the folder", "S=$(echo /var/lib/lemonade/arca-b", "uild/var-tmp-arca/questions-lab2/", "work/junk)", "rm -rf $S/*"];
    const narrow = (head) => `${line}\n${head}\n Empty the junk folder\n\n${dots}\n${rows.map((r) => ` │ ${r}`).join("\n")}\n${dots}\n\n │ Dangerous rm operation on\n │ possibly-empty variable path\n ⚠ Claude Code will automatically\n block this request in 1:54, to\n avoid holding up an unattended\n session\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n tab to amend · ctr… · esc to cancel\n`;
    const whole = "# Look first at what is there, then empty the folder\nS=$(echo /var/lib/lemonade/arca-build/var-tmp-arca/questions-lab2/work/junk)\nrm -rf $S/*";
    const seen = readQuestion(narrow(" Bash command"), { cols: 37, words });
    assert.deepEqual([seen.command, seen.agent, seen.description, seen.reason, seen.left, seen.plain, seen.untouched], [whole, null, "Empty the junk folder", "Dangerous rm operation on possibly-empty variable path", 114, true, true]);
    const helper = readQuestion(narrow(" Bash      · from the\n command   general-purpose agent"), { cols: 37 });
    assert.deepEqual([helper.agent, helper.description, helper.plain], ["general-purpose", "Empty the junk folder", true]);
    assert.equal(helper.command, whole.replace("arca-build/", "arca-b\nuild/").replace("lab2/work", "lab2/\nwork"), "without hc's words a break that is not certain stays");
    assert.equal(readQuestion(drawn({ command: "rm a" }).replace("Bash command", "Web fetch")).plain, false, "another tool");
  }

  // 13. Terminals that are not the copilot's: heard through hc, read on their own screen, pressed in their own terminal
  {
    const blocked = (address, msg, more = {}) => ({ address, cols: 200, status_ms: 1, status: { state: "blocked", kind: "permission", msg }, ...more }), works = (address) => ({ address, status: { state: "working" }, status_ms: 2 });
    const file = path.join(dir, "others.jsonl"), q = make({ file, whoIs: async (a, where) => ({ name: where ?? "Claude", color: "#33d6a8" }) }), a = stage(drawn({ command: "rm -rf $A/*", agent: "general-purpose" })), b = stage(drawn({ command: "rm -rf $B/*" }));
    q.waits("t7", blocked("t7", "approve Bash: rm -rf $A/*"), a);
    const first = await shown(q);
    assert.deepEqual([first.question.name, first.question.command, first.question.why, first.question.where, first.question.answerable, first.question.for_good], ["A helper of t7", "rm -rf $A/*", REASON, "t7", true, true]);
    q.waits("ryzen/t7", blocked("ryzen/t7", "approve Bash: rm -rf $B/*"), b);
    await shown(q, (l) => l.more === 1);
    q.waits("t7", blocked("t7", "approve Bash: rm -rf $A/*"), a);
    assert.equal((await q.list()).question.id, first.question.id, "the same news twice is one question");
    assert.equal((await q.answer(first.question.id, true, "owner")).answer, "allowed");
    assert.deepEqual([a.pressed, b.pressed], [["\r"], []], "in its own terminal alone");
    q.waits("t7", works("t7"), a);
    const second = await shown(q, (l) => l.question?.where === "ryzen/t7");
    assert.equal(second.more, 0);
    assert.equal((await q.answer(second.question.id, false, "owner")).answer, "refused");
    assert.deepEqual([a.pressed, b.pressed], [["\r"], ["\x1b"]]);
    q.waits("ryzen/t7", works("ryzen/t7"), b);
    assert.equal((await q.list()).question, null);
    const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(rows.map((r) => [r.who, r.terminal, r.answer, r.what]), [["A helper of t7", "t7", "allowed", "Clear the old pictures"], ["ryzen/t7", "ryzen/t7", "refused", "Clear the old pictures"]]);
    assert.ok(!fs.readFileSync(file, "utf8").includes("rm -rf"), "never the command");

    // What the screen shows changed, or somebody is at it, or hc told of something else: nothing is pressed
    for (const [what, next, why] of [["another command", drawn({ command: "rm -rf $OTHER/*" }), "changed"], ["a space more", drawn({ command: "rm -rf $A /*" }), "changed"], ["another reason", drawn({ command: "rm -rf $A/*", reason: "Something else" }), "changed"], ["a helper asks the same", drawn({ command: "rm -rf $A/*", agent: "Explore" }), "changed"], ["answered already", EMPTY, "changed"], ["somebody moved in it", drawn({ command: "rm -rf $A/*", focus: 2 }), "touched"], ["cut off", drawn({ command: "rm -rf $A/*", more: " ↑ 12 more lines" }), "changed"]]) {
      const t = stage(drawn({ command: "rm -rf $A/*" }));
      q.waits("t8", blocked("t8", "approve Bash: rm -rf $A/*"), t);
      const { question } = await shown(q, (l) => l.question?.answerable);
      t.before = () => { t.on[0] = next; };
      assert.deepEqual([(await q.answer(question.id, true, "owner")).error, t.pressed], [why, []], what);
      assert.equal((await q.answer(question.id, true, "owner")).error, "gone", what);
      q.waits("t8", works("t8"), t);
    }
    {
      const t = stage(drawn({ command: "rm -rf $A/*" }));
      q.waits("t8", blocked("t8", "approve Bash: rm -rf $A/*"), t);
      const { question } = await shown(q);
      t.before = () => q.waits("t8", blocked("t8", "approve Bash: rm -rf $A/*", { status_ms: 9 }), t);
      assert.deepEqual([(await q.answer(question.id, true, "owner")).error, t.pressed], ["changed", []], "the same words asked anew are another question");
      const anew = await shown(q);
      assert.notEqual(anew.question.id, question.id);
      q.waits("t8", null, t);
      assert.equal((await q.list()).question, null, "a terminal that is gone asks nothing");
    }

    // What cannot be read safely is shown and never pressed
    for (const [what, status, on, is] of [
      ["hc says another command than the screen", { kind: "permission", msg: "approve Bash: rm -rf $B/*" }, drawn({ command: "rm -rf $A/*" }), ["permission", "", "rm -rf $B/*"]],
      ["hc says it with another space", { kind: "permission", msg: "approve Bash: rm -rf $B /*" }, drawn({ command: "rm -rf $B/*" }), ["permission", "", "rm -rf $B /*"]],
      ["too long for the terminal", { kind: "permission", msg: "permission prompt" }, drawn({ command: "rm -rf $A/*", more: " ↑ 12 more lines" }), ["permission", "", ""]],
      ["another tool", { kind: "permission", msg: "approve WebFetch: https://example.com" }, drawn({ command: "https://example.com" }).replace("Bash command", "Fetch"), ["permission", "", "https://example.com"]],
      ["three choices", { kind: "question", msg: "answer: Which colour? (Blue · Green · Red)" }, " Which colour?\n ❯ 1. Blue\n   2. Green\n   3. Red\n\n enter to select · esc to cancel", ["question", "Which colour? (Blue · Green · Red)", ""]],
      ["another program", { msg: "Approve this plan?" }, "Approve this plan? [y/n]", ["other", "Approve this plan?", ""]],
    ]) {
      const t = stage(on);
      q.waits("t9", { address: "t9", cols: 200, status_ms: 3, status: { state: "blocked", ...status } }, t);
      const { question } = await shown(q);
      assert.deepEqual([question.answerable, question.kind, question.what, question.command], [false, ...is], what);
      assert.equal((await q.answer(question.id, true, "owner")).error, "not_here", what);
      assert.deepEqual(t.pressed, []);
      q.waits("t9", works("t9"), t);
    }

    // A command taller than its terminal comes from the program's own record, if exactly one there ends as the screen does
    {
      const rows = Array.from({ length: 30 }, (_, i) => `echo "the folder of ${1990 + i}"`), whole = `rm -rf $FIRST/*\n${rows.join("\n")}`, tall = drawn({ command: rows.join("\n"), more: " ↑ 5 more lines" }).split("\n").slice(12).join("\n");
      const one = { id: "u1", command: whole, description: "Clear and list", helper: true }, waits = { kind: "permission", msg: "permission prompt" };
      for (const [what, records, ok] of [["one ends so", [one, { ...one, id: "u0", command: "ls" }], true], ["none does", [{ ...one, command: `${whole} ` + "x" }], false], ["another space", [{ ...one, command: whole.replace("of 2019", "of  2019").replace("the folder of 2018", "thefolder of 2018") }], false], ["two do", [one, { ...one, id: "u2", command: `ls\n${rows.join("\n")}` }], false]]) {
        const t = Object.assign(stage(tall), { record: async () => records });
        q.waits("t9", { address: "t9", cols: 200, status_ms: 5, status: { state: "blocked", ...waits } }, t);
        const { question } = await shown(q);
        assert.deepEqual([question.answerable, question.command, question.name], ok ? [true, whole, "A helper of t9"] : [false, "", "t9"], what);
        if (ok) assert.equal((await q.answer(question.id, true, "owner")).answer, "allowed");
        assert.deepEqual(t.pressed, ok ? ["\r"] : [], what);
        q.waits("t9", works("t9"), t);
      }
      // By the time of the press another one ends the same, or the screen shows another end
      for (const [what, change] of [["two do now", (t) => { t.record = async () => [one, { ...one, id: "u2", command: `ls\n${rows.join("\n")}` }]; }], ["it ran", (t) => { t.record = async () => []; }], ["another end", (t) => { t.before = () => { t.on[0] = tall.replace("2019", "2020"); }; }], ["more above it", (t) => { t.before = () => { t.on[0] = tall.replace("5 more", "6 more"); }; }]]) {
        const t = Object.assign(stage(tall), { record: async () => [one] });
        q.waits("t9", { address: "t9", cols: 200, status_ms: 6, status: { state: "blocked", ...waits } }, t);
        const { question } = await shown(q, (l) => l.question?.answerable);
        change(t);
        assert.deepEqual([(await q.answer(question.id, true, "owner")).error, t.pressed], ["changed", []], what);
        q.waits("t9", works("t9"), t);
      }
      // The record itself: what ran is not in it, a helper's is, and a name that is no session reads nothing
      const session = "0a1b2c3d-0000-4000-8000-00000000000a", home = path.join(dir, "claude"), at = path.join(home, "projects/-srv-album"), use = (id, command) => JSON.stringify({ message: { content: [{ type: "tool_use", id, name: "Bash", input: { command, description: "d" } }] } });
      fs.mkdirSync(path.join(at, session, "subagents"), { recursive: true });
      fs.writeFileSync(path.join(at, `${session}.jsonl`), [use("a", "ls"), JSON.stringify({ message: { content: [{ type: "tool_result", tool_use_id: "a" }] } }), use("b", "pwd")].join("\n"));
      fs.writeFileSync(path.join(at, session, "subagents/agent-1.jsonl"), use("c", whole));
      assert.deepEqual((await askedFor(home, session)).map((r) => [r.id, r.command, r.helper]), [["b", "pwd", false], ["c", whole, true]]);
      assert.deepEqual(await askedFor(home, "../x"), []);
    }

    // What can be answered here stands before what cannot; a computer that goes silent takes its question along, and brings it back
    {
      const choice = stage("enter to select · esc to cancel"), t = stage(drawn({ command: "rm -rf $A/*" })), read = t.screen;
      q.waits("t9", { address: "t9", status_ms: 4, status: { state: "blocked", kind: "question", msg: "answer: Which?" } }, choice);
      await shown(q);
      q.waits("ryzen/t8", blocked("ryzen/t8", "approve Bash: rm -rf $A/*"), t);
      await shown(q, (l) => l.question?.where === "ryzen/t8" && l.more === 1);
      t.screen = async () => null;
      await q.beat(); await q.beat();
      assert.deepEqual([(await q.list()).question.where, (await q.list()).more], ["t9", 0]);
      t.screen = read;
      await q.beat();
      assert.equal((await q.list()).question.where, "ryzen/t8");
      q.away();
      assert.equal((await q.list()).question, null, "without hc nothing of theirs is known");
      assert.deepEqual([t.pressed, choice.pressed], [[], []]);
    }
    q.close();
  }

  // 14. The real bridge: a subagent asks, and only the owner's own page can answer
  {
    const bin = path.join(dir, ".local/bin"), at = (f) => path.join(dir, f), typed = at("typed"), screen = at("screen"), log = at("copilot-events-claude-x.jsonl");
    fs.mkdirSync(bin, { recursive: true });
    const settings = at("copilot-hooks-claude.json"), info = { address: "t1", state: "live", pid: 1, cols: 100, rows: 40, status: { state: "blocked" }, foreground: { argv: ["claude", "--settings", settings] } };
    // The copilot's own terminal, one of Void's own agents, one that is no agent, and a lead on another computer.
    const farCommand = "rm -rf $B/*", waits = { app: "claude-code", state: "blocked", kind: "permission", msg: `approve Bash: ${farCommand}` };
    const terminals = [{ address: "t1", name: "void-copilot-claude", status: waits }, { address: "t2", name: "void-purpose-p1", status: waits }, { address: "t3", status: null }, { address: "ryzen/t52q", name: "album-lead", cols: 60, status_ms: 1, status: waits }];
    fs.writeFileSync(`${screen}-far`, drawn({ command: farCommand, description: "Clear the cellar" }));
    // Like hc it asks what kind of terminal looks at it, before it shows anything.
    fs.writeFileSync(path.join(bin, "hc"), `#!${process.execPath}
const fs = require("node:fs"), [what, where] = process.argv.slice(2), far = where === "ryzen/t52q", screen = far ? ${JSON.stringify(screen + "-far")} : ${JSON.stringify(screen)};
if (what === "get") console.log(far ? '{"address":"ryzen/t52q","cols":60,"rows":40}' : ${JSON.stringify(JSON.stringify(info))});
if (what === "read") console.log(JSON.stringify({ text: fs.readFileSync(screen, "utf8") }));
if (what === "keys" || what === "send") fs.appendFileSync(${JSON.stringify(typed)}, "BY " + what);
if (what === "events") { const parent = process.ppid; setInterval(() => { if (process.ppid !== parent) process.exit(); }, 500).unref(); } // nobody ends it when Void is stopped
if (what === "events") { const all = where === "--json" && process.argv.length === 4; setInterval(() => { if (all && !globalThis.told && fs.existsSync(${JSON.stringify(at("go"))})) { globalThis.told = true; console.log(${JSON.stringify(JSON.stringify({ seq: 1, terminals }))}); } }, 50); }
if (what === "attach") {
  process.stdin.setRawMode(true);
  let known = false;
  process.stdin.on("data", (d) => {
    if (!known) { known = true; return process.stdout.write("the screen"); }
    fs.appendFileSync(far ? ${JSON.stringify(typed + "-far")} : ${JSON.stringify(typed)}, d);
    fs.writeFileSync(screen, ${JSON.stringify(EMPTY)});
  });
  process.stdout.write("\\x1b]10;?\\x1b\\\\\\x1b[c");
}
`, { mode: 0o755 });
    const command = "S=$(echo /srv/pictures) && rm -rf $S/*";
    fs.writeFileSync(screen, drawn({ command, agent: "general-purpose" }));
    fs.writeFileSync(log, `${JSON.stringify(asks(command, { agent_id: "a1" }))}\n`);
    fs.writeFileSync(at("copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#FF8754", owner_id: "owner", conversation_id: "s1", log_path: log, log_offset: 0, status: "connected", messages: [] }));
    const subs = at(".claude/projects/-made-up/s1/subagents");
    fs.mkdirSync(subs, { recursive: true });
    fs.writeFileSync(path.join(subs, "agent-a1.meta.json"), JSON.stringify({ description: "Sweep the hall" }));
    fs.writeFileSync(path.join(subs, "agent-a1.jsonl"), `${JSON.stringify({ timestamp: new Date().toISOString(), type: "user", message: { content: "Sweep." } })}\n`);
    const session = (role, id) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
    const sids = { owner: "quowner0000000000000000000000001", guest: "quguest0000000000000000000000001", admin: "quadmin0000000000000000000000001" };
    fs.writeFileSync(at("human_sessions.json"), JSON.stringify({ [sids.owner]: session("owner", "owner"), [sids.guest]: session("collaborator", "human-guest"), [sids.admin]: session("admin", "human-admin") }));
    const probe = Bun.serve({ port: 0, fetch: () => new Response() }), { port } = probe, here = `http://127.0.0.1:${port}`;
    probe.stop(true);
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
      env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: "", VOID_STATE_DIR: dir, VOID_BEINGS_DIR: at("beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1" },
      stdout: "ignore", stderr: process.env.LOUD ? "inherit" : "ignore",
    });
    try {
      await until(async () => (await fetch(`${here}/health`).catch(() => null))?.ok, "the bridge", 15_000);
      const as = (who) => ({ cookie: `void_session=${sids[who]}` }), look = (headers) => fetch(`${here}/api/questions`, { headers });
      const say = (headers, body) => fetch(`${here}/api/questions/answer`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
      const keys = () => (fs.existsSync(typed) ? fs.readFileSync(typed, "utf8") : "");
      // Only the hooks of the copilot's own settings file say so, and nothing else there answers.
      const hooks = JSON.parse(fs.readFileSync(settings, "utf8")).hooks;
      assert.equal(hooks.PermissionRequest?.length, 1);
      let asked;
      await until(async () => (asked = (await (await look(as("owner"))).json()).question)?.answerable, "the question on the owner's page");
      assert.deepEqual([asked.name, asked.command, asked.why], ["Sweep the hall", command, REASON]);

      // An agent with a real token of its own, such as the one that asks, or the copilot.
      const post = (route, body) => fetch(here + route, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
      fs.writeFileSync(at("go"), "");
      const both = await (async () => { let l; await until(async () => (l = await (await look(as("owner"))).json()).more === 1, "the lead's question beside it"); return l; })();
      await wait(1800); // longer than one that cannot be read needs to be shown
      assert.equal((await (await look(as("owner"))).json()).more, 1, "the copilot's own terminal and Void's agents stay out");
      assert.equal(both.question.id, asked.id, "one is shown, the other counted");
      const { token } = await post("/api/agent/claim", { code: (await post("/api/agent/mint-claim", { agent_id: "copilot-claude" })).code });
      assert.ok(token);
      const yes = { id: asked.id, allow: true };
      for (const [who, headers] of [
        ["a script of this computer", { origin: here }], ["an agent", { authorization: `Bearer ${token}`, origin: here }], ["one that says it is the owner", { "x-void-actor": "owner", "tailscale-user-login": "ada@example.com", origin: here }],
        ["a guest", { ...as("guest"), origin: here }], ["an admin", { ...as("admin"), origin: here }],
        ["another website in the owner's browser", { ...as("owner"), origin: "https://example.com" }], ["a request that no page made", as("owner")],
      ]) {
        const res = await say(headers, yes);
        assert.ok([401, 403].includes(res.status), `${who}: ${res.status}`);
        if (!headers.cookie?.includes(sids.owner)) assert.ok([401, 403].includes((await look(headers)).status), `${who} reads it`);
      }
      // No tool of the agents does it either.
      const tools = await fetch(`${here}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }).then((r) => r.text());
      assert.doesNotMatch(tools, /api\/questions/);
      const senses = await fetch(`${here}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "void_sense", arguments: { scope: "agents" } } }) }).then((r) => r.text());
      assert.match(senses, /not_yours/, "how the owner's agents are is for the owner's own copilot");
      const mine = async () => JSON.parse((await fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "void_sense", arguments: { scope: "agents" } } }) }).then((r) => r.text())).replace(/^[^{]*/, "").trim()).result;
      const picture = JSON.parse((await mine()).content[0].text);
      assert.deepEqual([picture.known, picture.agents, picture.others], [true, [], { waiting: 2 }], "whom nobody assigned is only counted, and its own terminal is not");
      for (const bad of [{ id: asked.id }, { id: asked.id, allow: "true" }, { allow: true }, { id: "guess", allow: true }]) assert.ok((await say({ ...as("owner"), origin: here }, bad)).status >= 400);
      assert.equal(keys(), "", "nothing was pressed for any of them");

      const out = await say({ ...as("owner"), origin: here }, yes);
      assert.deepEqual([out.status, (await out.json()).answer, keys()], [200, "allowed", "\r"]);
      assert.equal((await say({ ...as("owner"), origin: here }, yes)).status, 410);
      assert.equal(keys(), "\r");
      const lead = (await (await look(as("owner"))).json()).question;
      assert.deepEqual([lead.name, lead.what, lead.command, lead.where, lead.answerable], ["album-lead on ryzen", "Clear the cellar", farCommand, "ryzen/t52q", true]);
      for (const headers of [{ origin: here }, { ...as("admin"), origin: here }, { ...as("guest"), origin: here }, as("owner")]) assert.ok([401, 403].includes((await say(headers, { id: lead.id, allow: true })).status));
      const farKeys = () => (fs.existsSync(`${typed}-far`) ? fs.readFileSync(`${typed}-far`, "utf8") : "");
      assert.equal(farKeys(), "");
      assert.equal((await say({ ...as("owner"), origin: here }, { id: lead.id, allow: false })).status, 200);
      assert.deepEqual([farKeys(), keys()], ["\x1b", "\r"], "pressed in that terminal and no other");
      await until(() => fs.existsSync(at("questions.jsonl")), "written down");
      const kept = fs.readFileSync(at("questions.jsonl"), "utf8");
      assert.match(kept, /"who":"Sweep the hall".*"answer":"allowed".*"by":"owner"/);
      assert.ok(!kept.includes("/srv/pictures") && !kept.includes("rm -rf"));
    } finally {
      proc.kill();
      await proc.exited;
    }
  }

  console.log("questions.test.mjs: all 14 parts passed");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
