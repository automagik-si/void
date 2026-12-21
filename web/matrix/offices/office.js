// Places live in world space. Conversations and terminals stay in screen space.
let offices = new Map();
const officeNav = $("office-nav");
const actions = $("fleet-actions");
let currentOffice = null;
function fitFleet() {
  const office = offices.get(currentOffice);
  // A full-screen phone chat overlays the fleet instead of resizing it.
  const widthTaken = $("conv-popover").offsetWidth;
  const sidebar = widthTaken < innerWidth ? widthTaken : 0;
  const term = $("term-sheet");
  const width = innerWidth-sidebar;
  const top = innerWidth <= 1250 ? 134 : 92;
  const choosing = innerWidth <= 780 && !$("authorship").dataset.mode;
  const bottom = term.hidden ? innerHeight-(choosing ? 315 : office ? 200 : 145) : term.offsetTop-18;
  const height = Math.max(140,bottom-top);
  let points = office ? office.members.map(({card}) => state.renderPos.get(card.id)?.target ||
    {x:card.home_pos[0],y:card.home_pos[1]}) : Array.from(state.renderPos.values(), rp=>rp.target);
  // A long warp must never shrink the return view down to a few pixels.
  if (!office && offices.size) {
    points = points.filter(p => !p.fixed || [...offices.values()].some(o=>Math.hypot(p.x-o.x,p.y-o.y)<1250));
  }
  const pilot = state.renderPos.get(viewerId());
  if (office && pilot && points.some(p=>Math.hypot(pilot.x-p.x,pilot.y-p.y)<245)) points.push(pilot);
  for (const p of office ? [office] : offices.values()) {
    points.push({x:p.x,y:p.y-36});
  }
  const xs = points.map(p=>p.x), ys = points.map(p=>p.y);
  const left = points.length ? Math.min(...xs) : -560, right = points.length ? Math.max(...xs) : 355;
  const low = points.length ? Math.min(...ys) : -85, high = points.length ? Math.max(...ys) : 455;
  const z = Math.max(.12, Math.min(office ? 1.12 : .86, (width-36)/(right-left+345), height/(high-low+275)));
  state.cam = {x:-(left+right)*z/2-sidebar/2, y:-(low+high)*z/2 + top + height/2 - innerHeight/2, zoom:z};
  applyCamera();
}

function frameOffice(key) {
  const office = offices.get(key);
  currentOffice = office ? key : null;
  actions.replaceChildren();
  actions.hidden = !office;
  if (office) renderActions(office.members);
  for (const b of $("places").children) b.setAttribute("aria-pressed",String(b.dataset.office === currentOffice));
  fitFleet();
  for (const b of officeNav.children) b.setAttribute("aria-pressed", String(b.dataset.office === (currentOffice || "")));
  officeNav.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest",inline:"nearest"});
  sessionStorage.setItem("matrix.office", currentOffice || "");
  if (office || offices.has(location.hash.slice(1)) || !location.hash) {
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
function renderOffice(p) {
  const {id,title} = p;
  const nav = officeButton(title, () => frameOffice(id));
  nav.dataset.office = id;
  officeNav.append(nav);
  const place = officeButton(title, () => frameOffice(id));
  place.dataset.office = id;
  place.className = "station";
  place.setAttribute("aria-label",title);
  place.style.left = p.x+"px";
  place.style.top = p.y+"px";
  const fallback = new Image();
  fallback.src = "/matrix/offices/"+p.type+".png";
  fallback.alt = "";
  place.prepend(fallback);
  $("places").append(place);
}

function renderActions(members) {
  for (const {card, runtime} of [...members].sort((a,b) => a.card.home_pos[0]-b.card.home_pos[0])) {
    const b = officeButton("Terminal · "+runtime?.hc_id, () => {
      const actor = state.actors.get(card.id);
      if (actor?.hc_id === runtime?.hc_id) openHcTerminal(actor.hc_id, card.name);
      else b.textContent = "Sessão indisponível";
    });
    b.setAttribute("aria-label", card.name+" · Terminal "+runtime?.hc_id);
    const chat = officeButton("Conversar", () => openRightSlider(card.id));
    chat.className = "desk-chat";
    chat.setAttribute("aria-label", "Conversar com "+card.name+(runtime?.hc_id ? " · "+runtime.hc_id : ""));
    const row = document.createElement("div");
    row.className = "desk-actions";
    const name = document.createElement("strong");
    name.textContent = card.name;
    row.append(name, chat);
    if (runtime?.hc_id) row.append(b);
    actions.append(row);
  }
}
addEventListener("void-places", () => {
  const initial = !offices.size;
  const removed = currentOffice && !VoidPlaces.current.has(currentOffice);
  offices = VoidPlaces.current;
  syncActorsDom();
  $("places").replaceChildren();
  officeNav.replaceChildren();
  const back = officeButton("Todas", () => frameOffice(null));
  back.dataset.office = "";
  officeNav.append(back);
  for (const p of offices.values()) renderOffice(p);
  renderLocalList();
  if (removed) {
    history.replaceState(null, "", location.pathname + location.search);
    frameOffice(null);
    return;
  }
  // On hot reload, return a connected tester to their own desks. Other cameras stay put.
  const target = location.hash.slice(1) || sessionStorage.getItem("matrix.office") ||
    [...offices].find(([,o]) => reopenHc && o.members.some(m => m.runtime?.hc_id === reopenHc))?.[0];
  if (initial && offices.has(target)) frameOffice(target);
  else if (initial) {
    frameRestoredPartner();
    if (!currentOffice) frameOffice(null);
  } else if (currentOffice) {
    actions.replaceChildren();
    renderActions(offices.get(currentOffice).members);
    for (const b of document.querySelectorAll("[data-office]")) b.setAttribute("aria-pressed",String(b.dataset.office === currentOffice));
  }
  else back.setAttribute("aria-pressed","true");
});
VoidPlaces.refresh();
new ResizeObserver(() => {
  fitFleet();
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
    placeSheet((innerWidth-sheet.offsetWidth)/2, innerHeight-sheet.offsetHeight-144);
  }
  state.termFit?.fit();
  if (currentOffice) fitFleet();
}
new MutationObserver(() => {
  $("btn-term-max").textContent = sheet.classList.contains("maximized") ? "Card" : "Full";
  fitSheet();
  if (sheet.hidden && currentOffice) fitFleet();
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
  fitFleet();
  fitSheet();
});

$("tools").addEventListener("click", event => {
  if (event.target.closest("button")) $("tools").hidePopover();
});
fitFleet();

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

// Placement is a local layout edit. Never send a walk, create sessions or
// rewrite the cards that supply shared stations.
let pendingPlace = null;
const builder = $("builder");
const ghost = new Image();
ghost.id = "build-preview";
ghost.alt = "";
ghost.hidden = true;
$("viewport").append(ghost);
$("viewport").addEventListener("pointermove", event => {
  if (!pendingPlace || event.pointerType === "touch") return;
  ghost.hidden = false;
  ghost.style.transform = "translate("+event.clientX+"px,"+event.clientY+"px) scale("+state.cam.zoom+")";
});
$("viewport").addEventListener("pointerleave", () => { ghost.hidden = true; });
for (const [type,label] of Object.entries(VoidPlaces.types)) $("place-type").add(new Option(label,type));
function renderLocalList() {
  $("custom-places").replaceChildren();
  for (const p of VoidPlaces.local()) {
    const remove = officeButton("Remover · "+p.title, () => {
      VoidPlaces.save(VoidPlaces.local().filter(b=>b.id!==p.id));
      renderLocalList();
    });
    remove.type = "button";
    $("custom-places").append(remove);
  }
}
function cancelPlacement() {
  pendingPlace = null;
  ghost.hidden = true;
  $("placing").hidden = true;
  $("viewport").classList.remove("building");
}
builder.onsubmit = e => {
  e.preventDefault();
  const title = $("place-name").value.trim();
  if (!title) return;
  pendingPlace = {id:"site-"+Date.now().toString(36),title,type:$("place-type").value};
  ghost.src = "/matrix/offices/"+pendingPlace.type+".png";
  builder.hidePopover();
  $("placing").hidden = false;
  $("viewport").classList.add("building");
};
function placeAt(x,y) {
  if (!pendingPlace) return false;
  if ([...offices.values()].some(p => Math.abs(p.x-x)<194 && Math.abs(p.y-y)<165)) {
    showRoomNotice("Escolha uma posição livre.");
    return true;
  }
  try {
    VoidPlaces.save([...VoidPlaces.local(),{...pendingPlace,x,y}]);
    $("place-name").value = "";
  } catch { showRoomNotice("Não foi possível salvar neste navegador."); }
  cancelPlacement();
  return true;
}
$("placing").onclick = cancelPlacement;
$("build-open").onclick = cancelPlacement;
addEventListener("keydown", e=>{if (e.key==="Escape") cancelPlacement();});
$("export-map").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([VoidPlaces.exportLayout()],{type:"application/json"}));
  a.download = "world.json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
