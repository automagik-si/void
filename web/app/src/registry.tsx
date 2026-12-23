import { defineRegistry } from "@json-render/react";
import { shadcnComponents as ui } from "@json-render/shadcn";
import { catalog } from "./catalog";
import { Markdown } from "./markdown";
import { plain } from "./plain";
import { Crew } from "./crew";
import { FleetMap, MachineDetail } from "./fleet";
import { Thing } from "./thing";

export async function reply(text: string) {
  await fetch("/api/copilot/message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

export const { registry, handlers } = defineRegistry(catalog, {
  components: {
    ...plain,
    Image: ui.Image,
    Markdown: ({ props, loading }) => <Markdown text={props.content ?? ""} streaming={Boolean(loading)} />,
    Crew: ({ props }) => <Crew title={props.title} />,
    FleetMap: ({ children }) => <FleetMap>{children}</FleetMap>,
    Thing: ({ props }) => <Thing id={props.id} />,
    MachineDetail: () => <MachineDetail ask={reply} />,
  },
  actions: {
    reply: async (params) => { if (params?.text) await reply(params.text); },
  },
});
