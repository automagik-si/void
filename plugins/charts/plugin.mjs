/**
 * How much gets done, and what to change today. The thing `report` says it at a glance, from what the plugin `history` brings;
 * `as_other` in its data names the projects that shall stand in it as "Other", and `hide_money` takes every sum of money out of
 * it, as when it is filmed or shown to somebody.
 *
 * Charts of what Void remembers of its single jobs: the thing `all-charts` stands them together under one switch, and every thing
 * of kind `chart` is one of them: its data says what it shows, so another chart is only data. Both kinds are private.
 */
const text = { type: "string" };
const SHOWS = ["work", "task", "run", "change", "number", "plan", "reading"];

export default {
  id: "charts",
  name: "Charts",
  description: "How much gets done, how long it takes and what it costs.",
  kinds: {
    report: {
      label: "Report",
      private: true,
      face: "report.tsx",
      actions: ["days", "money"],
      schema: { type: "object", required: ["shows"], properties: { title: text, shows: { type: "array" }, days: { enum: [1, 7, 30] }, as_other: { type: "array", items: text, description: "Projects that stand as Other." }, hide_money: { type: "boolean", description: "No sum of money stands on it." }, fits_phone: { type: "boolean", description: "On a phone its card is as wide as the others." } } },
    },
    charts: {
      label: "Charts",
      private: true,
      face: "charts.tsx",
      actions: ["days"],
      schema: { type: "object", required: ["shows"], properties: { title: text, shows: { type: "array" }, days: { enum: [1, 7, 30] }, who: { type: "object" } } },
    },
    chart: {
      label: "Chart",
      private: true,
      face: "charts.tsx",
      actions: ["days"],
      schema: {
        type: "object",
        required: ["title", "as"],
        properties: {
          title: text, note: text, order: { type: "number" }, wide: { type: "boolean" }, hide: { type: "boolean" },
          as: { enum: ["number", "columns", "dots", "times", "parts"] },
          kind: text, field: text, unit: text, by: text, name: text, from: text, to: text, // `kind` is `run` and `name` is `title` when nothing is said
          add: { enum: ["sum", "count", "middle"] }, where: { type: "object" }, days: { enum: [1, 7, 30] }, shows: { type: "array" },
        },
      },
    },
  },
  things: [
    { id: "report", kind: "report", data: { title: "How much gets done", shows: SHOWS, days: 1, fits_phone: true } },
    { id: "all-charts", kind: "charts", data: { title: "Job by job", shows: ["chart", "run"], days: 7, who: { field: "who", names: { agent: "Your agents", copilot: "Your copilot" } } } },
    ...[
      { id: "chart-done", title: "Jobs finished", as: "number", add: "count", where: { who: "agent", state: "done" }, note: "by your agents" },
      { id: "chart-worked", title: "Work done", as: "number", field: "active_ms", unit: "time", note: "added up over everybody" },
      { id: "chart-typical", title: "A usual job takes", as: "number", add: "middle", field: "active_ms", unit: "time", where: { who: "agent", state: "done" }, note: "half of them take less" },
      { id: "chart-cost", title: "Cost at list prices", as: "number", field: "cost_usd", unit: "money", note: "not a bill" },
      { id: "chart-when", title: "Who worked when", as: "times", field: "active_ms", wide: true },
      { id: "chart-money", title: "Cost over time", as: "columns", field: "cost_usd", unit: "money", note: "at list prices" },
      { id: "chart-long", title: "How long each job took", as: "dots", field: "active_ms", unit: "time", where: { who: "agent", state: "done" }, note: "The dashed line is the usual job" },
      { id: "chart-where", title: "Where the money went", as: "parts", field: "cost_usd", unit: "money", wide: true },
    ].map(({ id, ...data }, order) => ({ id, kind: "chart", data: { order, ...data } })),
  ],
  /** The switches stay where the person left them. */
  act: ({ name, args, owner }) => (name === "days" && [1, 7, 30].includes(args.days) ? { days: args.days } : name === "money" && owner && typeof args.hide === "boolean" ? { hide_money: args.hide } : null),
  /** A report from before it said what to change learns to, and to stand on a phone. */
  async keep({ things }) {
    const { shows, fits_phone } = things.get("report")?.data ?? {};
    if (Array.isArray(shows) && (SHOWS.some((kind) => !shows.includes(kind)) || fits_phone === undefined)) await things.change("report", { shows: [...new Set([...shows, ...SHOWS])], fits_phone: fits_phone ?? true });
  },
};
