/** What opens at a field on @ (agents and people) and on # (the rooms): a list to choose from with the arrows or a press. */
import { useEffect, useLayoutEffect, useState } from "react";
import { asked, type Asked } from "./tabs";
import { Avatar, type Face } from "./avatar";

export type Choice = { key: string; name: string; note: string; color?: string | null; face?: Face; choose(rest: string, ask: Asked): void };

/** `find` gives the choices for what is typed after the sign. */
export function Picker({ input, find, label = "Who to talk to" }: { input: HTMLInputElement | HTMLTextAreaElement | null; find: (ask: Asked) => Choice[]; label?: string }) {
  const [ask, setAsk] = useState<Asked | null>(null);
  const [at, setAt] = useState(0);
  const choices = ask ? find(ask) : [];
  const open = choices.length > 0;
  const chosen = Math.min(at, choices.length - 1);
  const take = (c: Choice) => { setAsk(null); c.choose(ask!.rest, ask!); };

  useEffect(() => {
    if (!input) return;
    const read = () => { setAsk(document.activeElement === input ? asked(input.value, input.selectionStart ?? input.value.length) : null); setAt(0); };
    const shut = () => setAsk(null);
    input.addEventListener("input", read);
    input.addEventListener("blur", shut);
    return () => { input.removeEventListener("input", read); input.removeEventListener("blur", shut); };
  }, [input]);
  useEffect(() => {
    if (!input || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) setAt((chosen + step + choices.length) % choices.length);
      else if (e.key === "Enter" || e.key === "Tab") take(choices[chosen]!);
      else if (e.key === "Escape") setAsk(null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    (input as HTMLElement).addEventListener("keydown", onKey);
    return () => (input as HTMLElement).removeEventListener("keydown", onKey);
  });
  useLayoutEffect(() => {
    if (!input) return;
    const said: Record<string, string | null> = { role: "combobox", "aria-autocomplete": "list", "aria-expanded": String(open), "aria-controls": open ? "un-picker" : null, "aria-activedescendant": open ? `un-choice-${chosen}` : null };
    for (const [name, value] of Object.entries(said)) if (value === null) input.removeAttribute(name); else input.setAttribute(name, value);
    if (open) document.getElementById(`un-choice-${chosen}`)?.scrollIntoView({ block: "nearest" });
  });

  if (!open) return null;
  return (
    <ul id="un-picker" className="un-picker" role="listbox" aria-label={ask!.sign === "@" ? label : "Rooms"}>
      {choices.map((c, i) => (
        <li key={c.key} id={`un-choice-${i}`} role="option" aria-selected={i === chosen} style={{ "--who": c.color ?? undefined } as React.CSSProperties}
          onPointerMove={() => setAt(i)} onPointerDown={(e) => e.preventDefault() /* the field keeps the keyboard */} onClick={() => take(c)}>
          {c.face ? <Avatar {...c.face} /> : <i aria-hidden="true" />}<span>{c.name}</span><small>{c.note}</small>
        </li>
      ))}
    </ul>
  );
}
