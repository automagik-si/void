// Loaded before both Matrix and the XR module. Dimensions are in design pixels.
window.VoidClay = (() => {
  const profiles = {
    codex: { color: "#438EFF", trim: "#2446B5", light: "#65E9FF" },
    claude: { color: "#D97757", trim: "#B9593B", light: "#FFC98F" },
    human: { color: "#24D7B2", trim: "#047980", light: "#95FFF3" },
    gold: { color: "#F5BD4C", trim: "#A15C33", light: "#FFF1B7" },
    violet: { color: "#AC8AFF", trim: "#6746C1", light: "#F0AEFC" },
    rose: { color: "#FC94BD", trim: "#BD477A", light: "#FFC5F0" },
  };
  const labels = {
    working: "Trabalhando", idle: "Livre", done: "Livre", blocked: "Precisa de você",
    closed: "Encerrada", error: "Erro", unknown: "Sem sinal", speaking: "Falando",
  };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const profile = actor => actor.kind === "human" ? "human" :
    ["codex", "claude"].includes(actor.pet) ? actor.pet :
    actor.pet === "antigravity" ? "violet" : actor.pet?.includes("owl") ? "gold" : "rose";

  // Visual purpose taxonomy — gives every ship an unmistakable 3D dorsal module,
  // class scale, and crisp 1-glyph role badge independent of which CLI/harness it runs on.
  const roles = {
    captain:     { key: "captain",     glyph: "✦", tag: "Captain",  scale: 1.14 },
    mentor:      { key: "mentor",      glyph: "♛", tag: "Mentor",   scale: 1.16 },
    design:      { key: "design",      glyph: "◇", tag: "Design",   scale: 1.05 },
    research:    { key: "research",    glyph: "◎", tag: "Research", scale: 1.05 },
    coordinator: { key: "coordinator", glyph: "◈", tag: "Daily",    scale: 1.04 },
    infra:       { key: "infra",       glyph: "⬡", tag: "Core",     scale: 1.08 },
    builder:     { key: "builder",     glyph: "⌘", tag: "Build",    scale: 0.98 },
  };
  function roleClass(actor) {
    if (!actor) return roles.builder;
    if (actor.kind === "human") return roles.captain;
    const text = [actor.role, actor.purpose, actor.team, actor.office_zone, actor.name, actor.pet].filter(Boolean).join(" ").toLowerCase();
    let base = roles.builder;
    if (/\b(mentor|architect|teacher|owl)\b/.test(text)) base = roles.mentor;
    else if (/\b(design|studio|visual|art)\b/.test(text)) base = roles.design;
    else if (/\b(daily|coord|coordeno|relay|manager|dispatch)\b/.test(text)) base = roles.coordinator;
    else if (/\b(research|jepa|sim|world\s*sim|counterfactual|lab)\b/.test(text)) base = roles.research;
    else if (/\b(infra|vault|arca|autonomous|escape\s*velocity|os|cloud)\b/.test(text)) base = roles.infra;
    if (actor.ephemeral_mcp) return { ...base, scale: Math.min(base.scale, 0.80) };
    return base;
  }

  function activity(actor, seats) {
    if (actor.receipt === "closed" || actor.phase === "encerrar") return "closed";
    if (actor.receipt === "blocked" || actor.ttl?.state === "blocked") return "blocked";
    if (!actor.hc_id || actor.kind === "human") return "";
    const seat = seats.get(actor.id);
    return seat?.hc_id === actor.hc_id ? seat.activity : "unknown";
  }

  function motion(id) {
    let seed = 0;
    for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    return { period: 6000 + seed % 4001, phase: (seed * 7919) % 6000, start: -Infinity };
  }

  function pose(motion, status, now, detail = true) {
    const elapsed = now - motion.start;
    const speaking = elapsed >= 0 && elapsed < 1200;
    const animated = detail && !reduced.matches;
    const blocked = status === "blocked";
    const working = status === "working";
    const idle = !status || status === "idle" || status === "done";
    const time = now + motion.phase;
    const nod = animated && speaking && elapsed < 600 ? 5 * Math.sin(Math.PI * elapsed / 600) ** 2 : 0;
    return {
      speaking,
      pitch: (blocked ? -10 : working ? 14 : 0) + nod,
      glance: animated && working && !speaking && time % 5000 < 700 ? 3 : 0,
      blink: animated && idle && !speaking && time % motion.period < 140,
      seam: blocked ? "#D9B45A" : speaking ? "#6AD2F8" : null,
    };
  }

  // A reconnect supplies history. Only a new message event can start a gesture.
  function messageTracker() {
    const seen = new Set();
    return message => {
      if (!message?.id || seen.has(message.id)) return false;
      seen.add(message.id);
      if (seen.size > 512) seen.delete(seen.values().next().value);
      return !message.assisted_by;
    };
  }

  const signals = {
    working:"#4782f4", idle:"#24ae91", done:"#24ae91", speaking:"#16bce0",
    blocked:"#e19418", error:"#de5267", unknown:"#948ea6", closed:"#928ca0",
  };
  function indicator(actor,status,speaking) {
    const priority = ["blocked","error","closed"].includes(status);
    const signal = speaking && !priority ? "speaking" : status;
    const percent = actor.task_progress?.percent;
    const progress = status !== "closed" && Number.isFinite(percent) && percent>=0 && percent<=100 ? percent : null;
    return {
      purpose:actor.purpose || actor.role || actor.team || "",
      color:signals[signal] || profiles[profile(actor)].color,
      label:labels[signal] || (actor.kind==="human" ? "" : actor.status || "Sem sinal"), progress,
    };
  }

  // Docking is inferred only for a live member at its assigned home. Slots are
  // visual offsets. Neither home coordinates nor simulator targets are mutated.
  function berth(actor,place) {
    if (!place || actor.kind==="human" || actor.receipt==="closed" || actor.phase==="encerrar") return null;
    const index = place.members.findIndex(m=>m.card.id===actor.id);
    if (index<0) return null;
    const home = place.members[index].card.home_pos;
    const d = Math.hypot((actor.target_x ?? actor.x)-home[0],(actor.target_y ?? actor.y)-home[1]);
    if (!(d<=24)) return null;
    const count = place.members.length;
    const dx = (index-(count-1)/2)*262;
    return {station:place, x:place.x+dx, y:place.y+182-Math.min(26,Math.abs(dx)*.10)};
  }

  // Nearby agents often spawn at one coordinate. Separate their flight paths
  // visually, without writing a new position to the shared room or moving the pilot.
  function formation(actors) {
    const homes = new Map();
    for (const p of window.VoidPlaces?.current.values() || []) {
      for (const m of p.members) homes.set(m.card.id,p);
    }
    const points = Array.from(actors, a => {
      const slot = berth(a,homes.get(a.id));
      return {id:a.id, fixed:a.kind === "human", dock:slot?.station,
        x:slot?.x ?? a.target_x ?? a.x ?? 0, y:slot?.y ?? a.target_y ?? a.y ?? 0};
    });
    // Leave space below each assigned berth for the ship name and mission.
    // A nearby visitor must not cover either, or inherit the station link.
    for (const guest of points) {
      if (guest.fixed || guest.dock) continue;
      for (const p of points) {
        if (p.dock && Math.abs(guest.x-p.x)<200 && guest.y>=p.y) {
          guest.y = Math.max(guest.y,p.y+250);
        }
      }
    }
    for (let pass=0; pass<5; pass++) {
      for (let i=0; i<points.length; i++) {
        const a = points[i];
        for (let j=i+1; j<points.length; j++) {
          const b = points[j];
          const stretch = a.dock || b.dock ? .83 : 1.2;
          const dx = a.x-b.x, dy = (a.y-b.y)*stretch;
          const d = Math.hypot(dx,dy);
          const anchorA = a.fixed || (a.dock && !b.fixed);
          const anchorB = b.fixed || (b.dock && !a.fixed);
          if (d >= 195 || (anchorA && anchorB)) continue;
          const push = (195-d) / (anchorA || anchorB ? 1 : 2);
          const x = d ? dx/d * push : push;
          const y = d ? dy/d * push/stretch : 0;
          if (!anchorA) { a.x += x; a.y += y; }
          if (!anchorB) { b.x -= x; b.y -= y; }
        }
      }
    }
    return new Map(points.map(p=>[p.id,p]));
  }

  return { profiles, profile, roles, roleClass, formation, berth, indicator, activity, labels, motion, pose, messageTracker, reduced, expiry: 8000 };
})();
