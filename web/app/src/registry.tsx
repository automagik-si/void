import { defineRegistry } from "@json-render/react";
import { shadcnComponents as ui } from "@json-render/shadcn";
import { catalog } from "./catalog";
import { Markdown } from "./markdown";
import { FleetMap, MachineDetail } from "./fleet";

const MARK = { done: "✓", active: "●", todo: "○", blocked: "!" } as const;
const SAY = { done: "Done", active: "In progress", todo: "To do", blocked: "Blocked" } as const;

export async function reply(text: string) {
  await fetch("/api/copilot/message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

export const { registry, handlers } = defineRegistry(catalog, {
  components: {
    Card: ui.Card, Stack: ui.Stack, Grid: ui.Grid, Separator: ui.Separator, Tabs: ui.Tabs, Accordion: ui.Accordion,
    Table: ui.Table, Heading: ui.Heading, Text: ui.Text, Badge: ui.Badge, Alert: ui.Alert, Progress: ui.Progress,
    Image: ui.Image, Button: ui.Button, Input: ui.Input, Select: ui.Select, Checkbox: ui.Checkbox, Switch: ui.Switch,
    Slider: ui.Slider,
    Markdown: ({ props, loading }) => <Markdown text={props.content ?? ""} streaming={Boolean(loading)} />,
    Steps: ({ props }) => (
      <ol className="vc-steps">
        {(props.items ?? []).map((s, i) => (
          <li key={i} data-state={s.state}>
            <span className="vc-mark" aria-label={SAY[s.state]}>{MARK[s.state]}</span>
            <div><strong>{s.title}</strong>{s.detail && <p>{s.detail}</p>}</div>
          </li>
        ))}
      </ol>
    ),
    FleetMap: ({ children }) => <FleetMap>{children}</FleetMap>,
    MachineDetail: () => <MachineDetail ask={reply} />,
  },
  actions: {
    reply: async (params) => { if (params?.text) await reply(params.text); },
  },
});
