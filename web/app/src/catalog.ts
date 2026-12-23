/** What a copilot may draw on the canvas. The same list renders the UI and writes the copilot's instructions. */
import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { shadcnComponentDefinitions as ui } from "@json-render/shadcn/catalog";
import { z } from "zod";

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
    Answer: {
      props: z.object({ text: z.string() }),
      description: "Words, charts and drawings as they are written in an answer (said.ts).",
      example: { text: "Hello." },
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

/** All a copilot has to know to write on the canvas. said.ts reads it. Patch lines (protocol.ts) still work, and need not be known. */
export const canvasPrompt = () => `## Your words stand on the canvas
What you write in your reply appears on your human's canvas as you write it, in free space inside what they see. Write plain Markdown: no tool call, nothing to declare. Tables and \`\`\`mermaid diagrams work. Be as short as the answer allows. More, only when it helps:

- \`::beside train\` on a line of its own, first: the answer stands beside the card or thing with that id.
- \`![What it shows](/whole/path.png)\`: a picture or a short film (png, jpg, webp, mp4, webm).
- \`[Book the 09:12](say:)\`: a button. Pressed, your human says its label to you. \`[Yes](say:Book the 09:12)\` says other words.
- A \`chart\` block: one row a line, a name and its numbers, with commas. A first row without numbers names the columns.
- A \`draw\` block: anything else you can program, in TSX. Either only JSX, with \`w\` (width in px), \`day\` and \`still\` (move nothing) at hand, or \`export default function Draw()\` with React's hooks, \`useView()\` for those three, and \`say("words")\` from a press. No imports, network, links or pictures from outside.
- \`::card Launch plan\`: from this line to the end, or to \`::end\`, it is a card that stays, with that name. The same name again replaces it. \`::remove Launch plan\` takes it away, only when asked.

If a block does not work, the rest stands and you get one line that says why.
`;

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
