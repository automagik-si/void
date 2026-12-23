/** What a copilot may draw on the canvas. The same list renders the UI and writes the copilot's instructions. */
import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { shadcnComponentDefinitions as ui } from "@json-render/shadcn/catalog";
import { z } from "zod";
import { LAYOUT_LIMITS } from "./protocol";

/** What only shows what it was given. A purpose's preview is made of these, and has no actions (preview.tsx). */
const plain = {
  Card: ui.Card, Stack: ui.Stack, Grid: ui.Grid, Separator: ui.Separator, Tabs: ui.Tabs, Accordion: ui.Accordion,
  Table: ui.Table, Heading: ui.Heading, Text: ui.Text, Badge: ui.Badge, Alert: ui.Alert, Progress: ui.Progress,
  Image: ui.Image, Button: ui.Button, Input: ui.Input, Select: ui.Select, Checkbox: ui.Checkbox, Switch: ui.Switch,
  Slider: ui.Slider,
  Markdown: {
    props: z.object({ content: z.string() }),
    description: "Rich text: lists, tables, highlighted code, and diagrams with a ```mermaid block. Use it for any diagram.",
    example: { content: "```mermaid\nflowchart LR\n  A[Idea] --> B[Plan]\n```" },
  },
  Steps: {
    props: z.object({
      items: z.array(z.object({ title: z.string(), detail: z.string().nullable(), state: z.enum(["done", "active", "todo", "blocked"]) })),
    }),
    description: "A plan or the progress of work, one row per step.",
    example: { items: [{ title: "Read the code", detail: null, state: "done" }] },
  },
};
export const previewCatalog = defineCatalog(schema, { components: plain, actions: {} });

export const catalog = defineCatalog(schema, {
  components: {
    ...plain,
    Crew: {
      props: z.object({ title: z.string().optional() }),
      description: "Your crew, live: your own subagents and the purposes, each as one small ship with what it is at and how far it is. A press on one opens a large panel with what it builds, live, and its report. It reads all of that itself, so give it no list. To show the page an agent builds, have it run its own small server and write a line `Preview: http://127.0.0.1:<port>/<path>`. Use it as the root of its own card.",
      example: {},
    },
    FleetMap: {
      props: z.object({}),
      slots: ["default"],
      description: "Mission control: every machine of the human's Arca, live. Each is a planet with its virtual machines inside, rings for processor and memory, and what needs attention under its name. It reads and refreshes itself, so give it no numbers. Use it as the root of its own card, with a /place of w 1200 and a MachineDetail as its child.",
      example: {},
    },
    Thing: {
      props: z.object({ id: z.string() }),
      description: "A thing of Void's world, drawn by its own face. Use it as the root of its own card.",
      example: { id: "my-idea" },
    },
    Browser: {
      props: z.object({ url: z.string() }),
      description: "A web page, live and usable on the canvas: a real browser on the human's computer shows it, so any http or https address works, also a site that refuses to be framed and a server you run on this computer (never Void's own address). Make it the root of a card of its own, and give that card a width of 900 or more. No sound, no protected video.",
      example: { url: "http://127.0.0.1:5173/" },
    },
    MachineDetail: {
      props: z.object({}),
      description: "The machine picked on the FleetMap, live: the last half hour, its busiest virtual machines, its storage and, for the one Void runs on, its programs. Use it as the child of a FleetMap.",
      example: {},
    },
  },
  actions: {
    reply: {
      params: z.object({ text: z.string() }),
      description: "Send `text` to you as the human's next message. Use it on buttons that offer a choice.",
    },
  },
});

export const canvasPrompt = () =>
  [
    "## The canvas and the chat layout",
    "Your reply is shown as markdown in a chat. Beside it is the canvas: an endless grid with coordinates, seen from the cockpit of a ship. x grows to the right, y grows down, 0,0 is home.",
    "What you draw becomes a card standing at its own coordinates, and it stays there for good. Your ship flies there and its magnetic hand pulls the card open while the human watches. It leaves its dock only for what you do on the canvas, so every flight means something.",
    "Draw when seeing helps more than reading: a plan, a comparison, a diagram, a choice, the state of some work. Otherwise just write.",
    "The canvas fills the screen. The chat is one small panel on it that shows only the last exchange, so keep words short: a few sentences, and anything longer or worth keeping goes on a card.",
    "Patch lines are hidden from the chat, so never mention them. Put them in your final reply, each on its own line.",
    '- **Work that takes longer than a moment is built live:** `void_view({ op: "canvas_draw", params: { patches: [ ...the same patches as objects... ] } })` shows at once, in the middle of your work. Put the card down first with what is planned, then add each piece when it is ready (`/card`, then the new elements and the parent\'s `children`): your ship carries every piece to its place. The human should never wait in front of an empty canvas.',
    '- `/root` starts a card, so send it first. Its value is the name of the card: short, and telling what it is, such as `launch-plan`, never `main`. The name of a card that exists draws that card again in its place, so use it to update one and a new name for anything new.',
    '- `{"op":"add","path":"/title","value":"Launch plan"}` is the title people see on the map.',
    '- `{"op":"add","path":"/place","value":{"w":720}}` sets the width (260-1200, normally 560). Add x and y only to choose the spot yourself; otherwise it opens in a free spot where the human is looking.',
    '- `{"op":"add","path":"/card","value":"launch-plan"}` goes on with a card from before: the patches after it change that card.',
    '- `{"op":"add","path":"/look","value":"launch-plan"}` flies the human to a card, or to `{"x":0,"y":0}`. When they ask about something that is on the canvas, take them there and answer.',
    '- `{"op":"remove","path":"/cards/launch-plan"}` removes a card. Only when the human asks.',
    '- What is on the canvas now: `void_view({ op: "canvas" })`.',
    "- The human can ask you to change the layout, and you may change it yourself when content needs it: " +
      Object.entries(LAYOUT_LIMITS).map(([k, l]) => `\`/layout/${k}\` (${l.about}, ${l.min}-${l.max}, normally ${l.start})`).join(", ") +
      '. Example: `{"op":"replace","path":"/layout/chatWidth","value":1100}`',
    "",
    catalog.prompt({ mode: "inline", system: "You can generate UI on the canvas with the components below." }),
  ].join("\n");

/** For the brief of a purpose's agent. bridge/purposes.mjs fills in `{{file}}`, where it draws, and `{{draw}}`, with which of its tools. */
export function previewPrompt() {
  const list = /AVAILABLE COMPONENTS[^\n]*\n+((?:- .*\n)+)/.exec(previewCatalog.prompt())?.[1];
  if (!list) throw new Error("the catalog does not list its components");
  const components = list
    .replace(/^(- (?:Input|Select|Checkbox|Switch|Slider): .*? - [^.]*\.).*$/gm, "$1")
    .replace(/, checks\?: Array<\{.*?\}>(, validateOn\?: (?:"\w+"(?: \| )?)+)?/g, "") // a picture takes no input
    .replace(/, className\?: string/g, "")
    .replace(/ (Use|Bind|validateOn)[^.]*(\$bindState|on\.press|validation|controls timing)[^.]*(\([^)]*\))?\./g, "")
    .replace(/, and diagrams with a ```mermaid block\. Use it for any diagram\./, ". No mermaid, no pictures.")
    .replace(/ \[events: \w+\]/g, "");
  return `## The preview: a picture of what you are making

Your card shows what is in {{file}}, drawn piece by piece as you write it. Draw what the person will get: the page or screen itself in miniature, a sample of the output, a before and after. Nobody can click it.

- Start it when your plan is written: the outline first, then each part once it is real. Show only what you made, and say so where something is still missing.
- {{draw}} Void does not see what the shell writes there.
- It is not part of your work: never commit it, and do not spend more than a few moments on it.
- Every line is one JSON patch (RFC 6902). \`/root\` comes first, then a parent before its children. A child that is named but not there yet shows once its line arrives. Every element has type, props and children.
- To change a piece, add a line that replaces it, such as {"op":"replace","path":"/elements/title/props/text","value":"New words"}.
- Images only as data: addresses. Nothing is loaded from anywhere, and nothing you write there is run.

{"op":"add","path":"/root","value":"page"}
{"op":"add","path":"/elements/page","value":{"type":"Card","props":{"title":"Sign in"},"children":["words","go"]}}
{"op":"add","path":"/elements/words","value":{"type":"Text","props":{"text":"Welcome back."},"children":[]}}
{"op":"add","path":"/elements/go","value":{"type":"Button","props":{"label":"Continue"},"children":[]}}

The components:

${components}`;
}
