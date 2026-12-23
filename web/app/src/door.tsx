/** The way into somebody else's space. The page draws it itself: what stands behind the door has no say in it. */
import type { ThingData } from "./things";

const MAY: Record<string, string> = { see: "You can look", comment: "You can comment", edit: "You can edit" };
const light = (c: unknown) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? String(c) : "#8a8f9e");

export function Door({ thing }: { thing: ThingData }) {
  const { title, by, may, color } = thing.data;
  return (
    <button type="button" className="vd" style={{ "--door": light(color) } as React.CSSProperties} onClick={(e) => dispatchEvent(new CustomEvent("void-visit", { detail: { share: thing.id.slice(5), from: e.currentTarget } }))}>
      <span className="vd-way" aria-hidden="true"><i /></span>
      <span className="vd-words"><b>{String(title)}</b><span>{String(by)} shares it with you. {MAY[String(may)]}.</span><em>Visit</em></span>
    </button>
  );
}
