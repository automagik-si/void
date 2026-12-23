/** The page of preview.mjs: the charts, drawn by the component the canvas uses. */
import { createElement } from "../../web/app/node_modules/react";
import { createRoot } from "../../web/app/node_modules/react-dom/client";
import { Thing } from "../../web/app/src/thing";

const events = new EventSource("events");
events.onmessage = (e) => dispatchEvent(new CustomEvent("void-sse-event", { detail: JSON.parse(e.data) }));
for (const el of document.querySelectorAll<HTMLElement>("[data-thing]")) createRoot(el).render(createElement(Thing, { id: el.dataset.thing! }));
