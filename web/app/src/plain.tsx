import { shadcnComponents as ui } from "@json-render/shadcn";
import { Live } from "./live";

const MARK = { done: "✓", active: "●", todo: "○", blocked: "!" } as const;
const SAY = { done: "Done", active: "In progress", todo: "To do", blocked: "Blocked" } as const;

/** Its text may hold live names (live.tsx). */
const alive = <P extends { props: { text: string } }>(Drawn: (p: P) => React.ReactNode) => (p: P) => <>{Drawn({ ...p, props: { ...p.props, text: typeof p.props.text === "string" && p.props.text.includes("{") ? ((<Live text={p.props.text} />) as unknown as string) : p.props.text } })}</>;

/** These show what they are given and do nothing else. A purpose's preview draws with them too (preview.tsx). */
export const plain = {
  Card: ui.Card, Stack: ui.Stack, Grid: ui.Grid, Separator: ui.Separator, Tabs: ui.Tabs, Accordion: ui.Accordion,
  Table: ui.Table, Heading: alive(ui.Heading), Text: alive(ui.Text), Badge: alive(ui.Badge), Alert: ui.Alert, Progress: ui.Progress,
  Button: ui.Button, Input: ui.Input, Select: ui.Select, Checkbox: ui.Checkbox, Switch: ui.Switch,
  Slider: ui.Slider,
  Steps: ({ props }: { props: { items?: { title: string; detail?: string | null; state: keyof typeof MARK }[] } }) => (
    <ol className="vc-steps">
      {(props.items ?? []).map((s, i) => (
        <li key={i} data-state={s.state}>
          <span className="vc-mark" aria-label={SAY[s.state]}>{MARK[s.state]}</span>
          <div><strong>{s.title}</strong>{s.detail && <p>{s.detail}</p>}</div>
        </li>
      ))}
    </ol>
  ),
};
