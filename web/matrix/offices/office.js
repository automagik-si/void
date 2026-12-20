// Office geometry is derived from portable being cards, independent of the chat room.
const offices = new Map();
const officeNav = $("office-nav");
let currentOffice = null;
function frameOffice(key) {
  const office = offices.get(key);
  const sidebar = $("conv-popover").offsetWidth;
  const zoom = office ? Math.min(1, (innerWidth - sidebar - 42) / office.width, (innerHeight - 182) / 356) : 1;
  currentOffice = office ? key : null;
  state.cam = office ? { x: -office.x * zoom - sidebar/2, y: -office.y * zoom - 20, zoom: Math.max(0.2, zoom) }
                     : { x: 0, y: 0, zoom: 1 };
  applyCamera();
  for (const b of officeNav.children) b.setAttribute("aria-pressed", String(b.dataset.office === currentOffice));
  officeNav.firstElementChild.hidden = !office;
  sessionStorage.setItem("matrix.office", currentOffice || "");
  if (offices.has(location.hash.slice(1)) || !location.hash) {
    history.replaceState(null, "", location.pathname + location.search + (currentOffice ? "#"+encodeURIComponent(currentOffice) : ""));
  }
}
function officeButton(title, action) {
  const b = document.createElement("button");
  b.textContent = title;
  b.addEventListener("pointerdown", e => e.stopPropagation());
  b.addEventListener("click", action);
  return b;
}
function renderOffice(key, members) {
  const xs = members.map(m => m.card.home_pos[0]);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const y = members[0].card.home_pos[1];
  const width = Math.max(...xs) - Math.min(...xs) + 332;
  const title = members[0].card.office_zone;
  offices.set(key, {x, y, width, title, members});
  const nav = officeButton(title, () => frameOffice(key));
  nav.dataset.office = key;
  officeNav.append(nav);

  const floor = document.createElement("section");
  floor.className = "office-floor";
  floor.setAttribute("aria-label", title);
  Object.assign(floor.style, { left: (x - width/2)+"px", top: (y - 178)+"px", width: width+"px" });
  const heading = document.createElement("h2");
  heading.textContent = title;
  floor.append(heading);
  for (const {card, runtime} of members) {
    const desk = document.createElement("div");
    desk.className = "office-desk";
    desk.style.left = (card.home_pos[0] - x + width/2)+"px";
    const b = officeButton("Terminal · "+runtime.hc_id, () => {
      const actor = state.actors.get(card.id);
      if (actor?.hc_id === runtime.hc_id) openHcTerminal(actor.hc_id, card.name);
      else b.textContent = "Sessão indisponível";
    });
    b.setAttribute("aria-label", card.name+" · Terminal "+runtime.hc_id);
    const chat = officeButton("Conversar", () => openRightSlider(card.id));
    chat.className = "desk-chat";
    chat.setAttribute("aria-label", "Conversar com "+card.name+" · "+runtime.hc_id);
    const actions = document.createElement("div");
    actions.className = "desk-actions";
    actions.append(chat, b);
    desk.append(actions);
    floor.append(desk);
  }
  $("stage").prepend(floor);
}
let lastLayout;
async function loadOffices() {
  const response = await fetch("/api/beings");
  if (!response.ok) throw new Error("Office cards unavailable");
  const {beings} = await response.json();
  const groups = new Map();
  for (const m of beings) {
    const c = m.card;
    if (!c.matrix_office || !c.home_pos?.every(Number.isFinite) || !m.runtime.hc_id) continue;
    if (!groups.has(c.default_room)) groups.set(c.default_room, []);
    groups.get(c.default_room).push(m);
  }
  const layout = JSON.stringify([...groups]);
  if (layout === lastLayout) return;
  const initial = !lastLayout;
  lastLayout = layout;
  for (const floor of document.querySelectorAll(".office-floor")) floor.remove();
  offices.clear();
  officeNav.replaceChildren();
  const back = officeButton("↑ Garden", () => frameOffice(null));
  back.hidden = true;
  officeNav.append(back);
  for (const [key, members] of groups) renderOffice(key, members);
  markDesks();
  // On hot reload, return a connected tester to their own desks. Other cameras stay put.
  const target = location.hash.slice(1) || sessionStorage.getItem("matrix.office") ||
    [...offices].find(([,o]) => o.members.some(m => m.runtime.hc_id === reopenHc))?.[0];
  if (initial && offices.has(target)) frameOffice(target);
  else if (initial) frameRestoredPartner();
  else if (!initial && currentOffice) frameOffice(currentOffice);
}
loadOffices().catch(console.error);
// New cards are available without restarting Matrix or reloading an open terminal.
setInterval(() => { if (!document.hidden) loadOffices().catch(console.error); }, 15000);
new ResizeObserver(() => {
  if (currentOffice) frameOffice(currentOffice);
}).observe($("conv-popover"));
window.addEventListener("hashchange", () => frameOffice(location.hash.slice(1)));

// Keep xterm in screen coordinates even when the world pans or zooms.
const sheet = $("term-sheet");
document.body.append(sheet);
const handle = sheet.querySelector(".drag-handle");
let drag = null;
function placeSheet(left, top) {
  sheet.style.left = Math.max(8, Math.min(innerWidth - sheet.offsetWidth - 8, left))+"px";
  sheet.style.top = Math.max(56, Math.min(innerHeight - sheet.offsetHeight - 8, top))+"px";
}
function fitSheet() {
  if (sheet.hidden) return;
  if (!sheet.classList.contains("maximized")) {
    placeSheet((innerWidth-sheet.offsetWidth)/2, (innerHeight-sheet.offsetHeight)/2 - 16);
  }
  state.termFit?.fit();
}
new MutationObserver(() => {
  $("btn-term-max").textContent = sheet.classList.contains("maximized") ? "Card" : "Full";
  fitSheet();
}).observe(sheet, {attributes:true, attributeFilter:["hidden","class"]});
handle.addEventListener("pointerdown", e => {
  if (e.button || e.target.closest("button") || sheet.classList.contains("maximized")) return;
  drag = {x:e.clientX-sheet.offsetLeft, y:e.clientY-sheet.offsetTop};
  handle.setPointerCapture(e.pointerId);
  e.preventDefault();
});
handle.addEventListener("pointermove", e => {
  if (drag) placeSheet(e.clientX-drag.x, e.clientY-drag.y);
});
handle.addEventListener("lostpointercapture", () => { drag = null; });
window.addEventListener("resize", () => {
  if (currentOffice) frameOffice(currentOffice);
  fitSheet();
});

function markDesks() {
  for (const el of $("actors-layer").children) {
    const actor = state.actors.get(el.dataset.actorId);
    el.toggleAttribute("data-desk", Boolean(actor && [...offices.values()].some(o => o.members.some(m => m.card.id === actor.id))));
  }
}
new MutationObserver(markDesks).observe($("actors-layer"), {childList:true});

// A fresh tab can restore a DM before or after its office cards arrive.
function frameRestoredPartner() {
  if (currentOffice || location.hash || sessionStorage.getItem("matrix.office") !== null) return;
  const partner = getConversationPartnerId();
  if (!partner && state.operator === "assisted" && offices.has("ux-dogfood")) {
    frameOffice("ux-dogfood");
    return;
  }
  if (!state.convSlider) return;
  for (const [key,office] of offices) {
    if (office.members.some(m => m.card.id === partner)) { frameOffice(key); return; }
  }
}
window.addEventListener("matrix-viewer-ready", frameRestoredPartner);
window.addEventListener("matrix-operator-changed", frameRestoredPartner);
