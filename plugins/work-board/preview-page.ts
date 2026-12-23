/** The page of preview.mjs: the board, drawn as the canvas draws it (web/app/src/thing.tsx). */
import { FRAME_URL, mount, thingOf, watchThings } from "../../web/app/src/things";

const events = new EventSource("events");
events.onmessage = (e) => dispatchEvent(new CustomEvent("void-sse-event", { detail: JSON.parse(e.data) }));
const stop = watchThings(() => {
  if (!thingOf("work")) return;
  stop();
  const frame = document.createElement("iframe");
  frame.className = "vt";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.src = FRAME_URL;
  document.getElementById("board")!.append(frame);
  mount(frame, "work", (h) => { frame.style.height = `${h}px`; });
});
