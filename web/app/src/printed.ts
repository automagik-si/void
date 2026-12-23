/** What an agent did, printed for a terminal the way Claude Code prints it. */
import type { Entry, Log } from "./agent-log";
import type { Agent } from "./crew";

export type Item = { key: string; text: string };
/** The parts of xterm's Terminal that are used here. */
export type Screen = {
  buffer: { active: { baseY: number; cursorY: number; viewportY: number } };
  write(text: string, done?: () => void): void;
  registerMarker(): { line: number; isDisposed: boolean };
  scrollToLine(line: number): void;
};

const paint = (code: string) => (text: string) => `\x1b[${code}m${text}\x1b[m`;
const dim = paint("38;5;246"), green = paint("32"), red = paint("31"), bold = paint("1"), heardOn = paint("48;5;237");
const STYLE = /\x1b\[[\d;]*m/g;
/** Words of an agent and what a command gave back never steer the terminal. */
const calm = (text: string) => text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?)/g, "").replace(/\t/g, "  ").replace(/[^\P{Cc}\n]/gu, "");

/** Breaks lines at words. `first` stands before the first one, the others go in as far. */
function wrap(text: string, cols: number, first: string): string[] {
  const deep = first.replace(STYLE, "").length, room = Math.max(10, cols - deep - 1), lines: string[] = [];
  for (const whole of text.split("\n")) {
    let line = "", long = 0;
    for (let word of whole.split(/(?<= )/)) {
      const size = word.replace(STYLE, "").trimEnd().length;
      if (long && long + size > room) { lines.push(line); line = ""; long = 0; }
      for (; !word.includes("\x1b") && word.length > room; word = word.slice(room)) lines.push(word.slice(0, room));
      line += word;
      long += word.replace(STYLE, "").length;
    }
    lines.push(line);
  }
  return lines.map((l, i) => (i ? " ".repeat(deep) : first) + l);
}
const marked = (text: string) => text.replace(/^#+ +(.+)$/gm, (_, t) => bold(t)).replace(/\*\*([^*\n]+)\*\*/g, (_, t) => bold(t)).replace(/`([^`\n]+)`/g, (_, t) => paint("94")(t));

const RESULT = dim("  ⎿  ");
function resultOf(e: Entry, cols: number): string[] {
  if (e.failed === undefined) return [RESULT + dim("Running…")];
  const tone = e.failed ? red : dim, out = e.out ?? [], more = e.more ?? 0;
  if (e.tool === "Read" && !e.failed) return [RESULT + dim(`Read ${out.length + more} ${out.length + more === 1 ? "line" : "lines"}`)];
  if (!out.some((l) => l.trim())) return [RESULT + tone(e.failed ? "Failed" : "(No output)")];
  const lines = out.flatMap((l, i) => wrap(calm(l), cols, i ? "     " : RESULT).map((l) => (l.startsWith(RESULT) ? RESULT + tone(l.slice(RESULT.length)) : tone(l))));
  return more ? [...lines, dim(`     … +${more} ${more === 1 ? "line" : "lines"}`)] : lines;
}
function linesOf(e: Entry, cols: number): string[] {
  const text = calm(e.text);
  if (e.kind === "heard") return wrap(text, cols, "> ").map(heardOn);
  if (e.kind === "note") return [RESULT + (e.failed ? red : dim)(text)];
  if (e.kind === "say") return wrap(marked(text), cols, e.failed ? `${red("●")} ` : "● ");
  const dot = e.failed === undefined ? dim("●") : e.failed ? red("●") : green("●");
  return [...wrap(`${bold(calm(e.tool ?? ""))}(${calm(e.command ?? e.text)})`, cols, `${dot} `), ...resultOf(e, cols)];
}

const ENDED: Record<string, string> = { done: "Finished", failed: "Stopped" };
/** All of it from the top; the last line says how it stands now. */
export function printed(log: Log, agent: Agent | undefined, cols: number): Item[] {
  const item = (key: string, lines: string[]) => ({ key, text: `${lines.join("\r\n")}\r\n\r\n` });
  const busy = log.entries.some((e) => e.kind === "tool" && e.failed === undefined);
  const now = log.note ?? (agent && (ENDED[agent.state] ?? `${(busy && agent.doing) || "Working"}…`));
  return [
    ...log.entries.map((e) => item(String(e.n), linesOf(e, cols))),
    ...log.waiting.map((w) => item(`waits ${w.at}`, [...wrap(calm(w.words), cols, "> ").map(heardOn), dim("  On its way")])),
    ...(now ? [item("now", wrap(calm(now), cols, "✻ ").map(paint("38;5;216")))] : []),
  ];
}

/** Keeps a terminal at the items it is given: it goes back to the first that changed and prints from there, so whoever reads further up stays there. */
export function printer(screen: Screen) {
  let there: (Item & { at: { line: number; isDisposed: boolean } })[] = [], last = Promise.resolve();
  const print = (items: Item[]) => new Promise<void>((done) => {
    const known = new Set(items.map((i) => i.key)), before = there.length, held = screen.buffer.active;
    while (there.length && !known.has(there[0]!.key)) there.shift(); // too old to be kept: it stays printed
    let same = 0;
    while (same < there.length && there[same]!.key === items[same]?.key && there[same]!.text === items[same]!.text) same++;
    if (same === there.length && same === items.length && before) return done();
    const from = there[same], up = from ? held.baseY + held.cursorY - from.at.line : 0;
    const anew = !there.length || from?.at.isDisposed || up > held.cursorY;
    const reading = held.viewportY < held.baseY ? held.viewportY : null;
    if (anew) same = 0;
    there = there.slice(0, same);
    const begin = () => screen.registerMarker();
    let at: ReturnType<typeof begin>;
    screen.write(anew ? "\x1b[2J\x1b[3J\x1b[H" : `\x1b[${up ? `${up}A\x1b[` : ""}J`, () => { at = begin(); });
    for (const item of items.slice(same)) screen.write(item.text, () => { there.push({ ...item, at }); at = begin(); });
    screen.write("\x1b[m", () => { if (anew && reading !== null) screen.scrollToLine(reading); done(); });
  });
  return (items: Item[]) => (last = last.then(() => print(items)));
}
