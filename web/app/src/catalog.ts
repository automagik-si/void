/** What a copilot may draw on the canvas. The same list renders the UI and writes the copilot's instructions. */
import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { shadcnComponentDefinitions as ui } from "@json-render/shadcn/catalog";
import { z } from "zod";
import { LAYOUT_LIMITS } from "./protocol";

export const catalog = defineCatalog(schema, {
  components: {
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
    "Your reply is shown as markdown in a chat. Above or beside it is a canvas that is empty until you draw on it.",
    "Draw when seeing helps more than reading: a plan, a comparison, a diagram, a choice, the state of some work. Otherwise just write.",
    "Patch lines are hidden from the chat, so never mention them. Put them in your final reply, each on its own line.",
    "- Setting `/root` clears the canvas and starts a new artifact, so send it first. Without it, your patches change the artifact already there.",
    '- `{"op":"remove","path":"/root"}` empties the canvas.',
    "- The human can ask you to change the layout, and you may change it yourself when content needs it: " +
      Object.entries(LAYOUT_LIMITS).map(([k, l]) => `\`/layout/${k}\` (${l.about}, ${l.min}-${l.max}, normally ${l.start})`).join(", ") +
      '. Example: `{"op":"replace","path":"/layout/chatWidth","value":1100}`',
    "",
    catalog.prompt({ mode: "inline", system: "You can generate UI on the canvas with the components below." }),
  ].join("\n");
