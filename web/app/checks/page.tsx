/** The page of faces.mjs: things below each other, drawn as the canvas draws them. `?things=a,b` says which. */
import { createRoot } from "react-dom/client";
import { Thing } from "../src/thing";

(window as { VoidField?: unknown }).VoidField = { pan: (x: number, y: number) => { const w = window as { panned?: number[] }; w.panned = [(w.panned?.[0] ?? 0) + x, (w.panned?.[1] ?? 0) + y]; } };
const events = new EventSource("/events");
events.onmessage = (e) => dispatchEvent(new CustomEvent("void-sse-event", { detail: JSON.parse(e.data) }));
const ids = new URLSearchParams(location.search).get("things")!.split(",");
createRoot(document.getElementById("all")!).render(ids.map((id) => <div key={id} data-id={id} style={{ width: 420, margin: 10 }}><Thing id={id} /></div>));
