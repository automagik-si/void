import { shadcnComponents as ui } from "@json-render/shadcn";

const MARK = { done: "✓", active: "●", todo: "○", blocked: "!" } as const;
const SAY = { done: "Done", active: "In progress", todo: "To do", blocked: "Blocked" } as const;

/** These show what they are given and do nothing else. A purpose's preview draws with them too (preview.tsx). */
export const plain = {
  Card: ui.Card, Stack: ui.Stack, Grid: ui.Grid, Separator: ui.Separator, Tabs: ui.Tabs, Accordion: ui.Accordion,
  Table: ui.Table, Heading: ui.Heading, Text: ui.Text, Badge: ui.Badge, Alert: ui.Alert, Progress: ui.Progress,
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
