// Common discovery for the desktop and XR. Cards define inhabited stations.
// world.json can also contain independent {id, title, type, x, y} buildings.
window.VoidPlaces = (() => {
  const colors = {studio:"#f59544",garden:"#20bcad",observatory:"#538aff",tower:"#a66dfc"};
  const types = {studio:"Estação de criação", garden:"Arquivo orbital", observatory:"Observatório", tower:"Estação de testes"};
  const key = "void.buildings.v1";
  const valid = b => b && Object.hasOwn(types,b.type) && typeof b.id === "string" &&
    /^[a-z0-9-]{1,64}$/.test(b.id) && typeof b.title === "string" && b.title.trim() &&
    b.title.length <= 60 && [b.x,b.y].every(n => Number.isFinite(n) && Math.abs(n)<1e7);
  function local() {
    try { return JSON.parse(localStorage.getItem(key) || "[]").filter(valid); }
    catch { return []; }
  }

  let manifest = {rooms:{}, buildings:[]};
  let cards = [], lastLayout;
  function publish() {
    const places = new Map();
    for (const m of cards) {
      const c = m.card;
      if (!c?.default_room || !(c.office_zone || c.matrix_office) || !Array.isArray(c.home_pos) ||
          !Number.isFinite(c.home_pos[0]) || !Number.isFinite(c.home_pos[1])) continue;
      const id = c.default_room, type = manifest.rooms?.[id];
      if (!places.has(id)) places.set(id, {id, title:c.office_zone || id, members:[],
        type:Object.hasOwn(types,type) ? type : "studio"});
      places.get(id).members.push(m);
    }
    for (const p of places.values()) {
      p.members.sort((a,b)=>a.card.home_pos[0]-b.card.home_pos[0] || a.card.home_pos[1]-b.card.home_pos[1]);
      const xs = p.members.map(m => m.card.home_pos[0]);
      p.x = (Math.min(...xs)+Math.max(...xs))/2;
      p.y = Math.min(...p.members.map(m => m.card.home_pos[1]))-166;
    }
    for (const b of [...manifest.buildings,...local()]) {
      if (valid(b) && !places.has(b.id)) places.set(b.id, {...b,members:[]});
    }
    const signature = JSON.stringify([...places.values()].map(p=>[p.id,p.type,p.x,p.y,p.title,
      p.members.map(m=>[m.card.id,m.card.home_pos,m.card.name,m.runtime?.hc_id])]));
    if (signature === lastLayout) return;
    lastLayout = signature;
    window.VoidPlaces.current = places;
    window.dispatchEvent(new Event("void-places"));
  }
  let revision = 0;
  async function refresh() {
    const request = ++revision;
    async function read(url) {
      const response = await fetch(url,{cache:"no-store"});
      if (!response.ok) throw new Error(url+" unavailable");
      return response.json();
    }
    const [data, layout] = await Promise.allSettled([read("/api/beings"),read("/matrix/offices/world.json")]);
    if (request !== revision) return;
    if (Array.isArray(data.value?.beings)) cards = data.value.beings;
    if (Array.isArray(layout.value?.buildings)) manifest = layout.value;
    publish();
  }
  function save(items) {
    localStorage.setItem(key,JSON.stringify(items.filter(valid)));
    publish();
  }
  function exportLayout() {
    const buildings = new Map([...local(),...manifest.buildings.filter(valid)].map(b=>[b.id,b]));
    return JSON.stringify({...manifest, buildings:[...buildings.values()]},null,2);
  }
  addEventListener("storage", e=>{if (e.key === key || !e.key) publish();});
  setInterval(()=>{ if (!document.hidden) refresh(); },15000);
  return {types, colors, current:new Map(), local, save, refresh, exportLayout};
})();
