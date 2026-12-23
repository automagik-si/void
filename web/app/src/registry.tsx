import { defineRegistry } from "@json-render/react";
import { shadcnComponents as ui } from "@json-render/shadcn";
import { catalog } from "./catalog";
import { Markdown } from "./markdown";
import { plain } from "./plain";
import { Crew } from "./crew";
import { LivePage } from "./live-page";
import { FleetMap, MachineDetail } from "./fleet";
import { Answer } from "./parts";
import { Thing } from "./thing";
import { say, threadWith } from "./rooms";

export async function reply(text: string) {
  const talk = window.VoidChatState?.talk;
  if (talk) return void (await say(threadWith(talk), text));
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
    Answer: ({ props, loading }) => <Answer text={props.text ?? ""} writing={Boolean(loading)} say={(text) => void reply(text)} />,
    Thing: ({ props }) => <Thing id={props.id} />,
    MachineDetail: () => <MachineDetail ask={reply} />,
    // An address that is still being written is half an address.
    Browser: ({ props, loading }) => <LivePage url={loading ? null : props.url} />,
  },
  actions: {
    reply: async (params) => { if (params?.text) await reply(params.text); },
  },
});
