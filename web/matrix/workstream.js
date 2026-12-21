// A read-only view of one conversation. Only the existing composer can send.
window.VoidWorkstream = (() => {
  const el = id => document.getElementById(id);
  const panel = el("workstream"), feed = el("conv-feed"), input = el("composer-input");
  const toggle = el("work-toggle"), crew = el("work-crew"), log = el("work-log");
  const history = el("work-events"), ask = el("work-ask");
  const labels = {
    working:"Trabalhando", idle:"Livre", done:"Concluído", blocked:"Precisa de você",
    stopped:"Interrompido", error:"Erro", offline:"Sem conexão", stale:"Sinal desatualizado",
  };
  const clock = new Intl.DateTimeFormat("pt-BR",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const stamp = ms => Number.isFinite(ms) && ms > 0 && ms <= 8.64e15;
  const same = (a,b) => a.actorId===b.actorId && a.room===b.room && a.thread===b.thread;
  const write = (node,text) => { if (node.textContent !== text) node.textContent = text; };
  const empty = {open:false,actorId:null,room:null,thread:null};
  let scope = empty, snapshot, activity, timer, selected, expanded = false;
  let lastEvents = "", lastCrew = "";

  function duration(ms) {
    const s = Math.max(0, Math.floor(ms/1000)), m = Math.floor(s/60);
    if (m >= 60) return Math.floor(m/60)+" h "+m%60+" min";
    if (m) return m+" min "+s%60+" s";
    return s+" s";
  }

  function elapsed(task,now) {
    const stop = task.status === "working" ? now : task.updatedAt;
    return stamp(task.startedAt) && stamp(stop) && stop >= task.startedAt ?
      duration(stop-task.startedAt) : "";
  }

  function child() {
    return snapshot?.children?.find(c => c.id===selected);
  }

  // Sort by urgency without disturbing the source order among peers.
  const rank = agent => ({blocked:0,error:1,working:2})[agent.status] ?? 3;
  function updateEdges() {
    crew.toggleAttribute("data-before",crew.scrollLeft > 1);
    crew.toggleAttribute("data-after",crew.scrollWidth - crew.clientWidth - crew.scrollLeft > 1);
  }
  function revealAgent(button) {
    if (button) button.scrollIntoView({block:"nearest",inline:"nearest"});
    updateEdges();
  }
  crew.addEventListener("scroll",updateEdges,{passive:true});
  new ResizeObserver(() => revealAgent(crew.querySelector('[aria-pressed="true"]'))).observe(crew);
  crew.addEventListener("wheel",e=>{
    if (e.ctrlKey || e.shiftKey || e.deltaX || !e.deltaY) return;
    const before = crew.scrollLeft;
    crew.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 18 : 1);
    if (crew.scrollLeft !== before) e.preventDefault();
  },{passive:false});

  function paintCrew(children, signal) {
    crew.hidden = !children.length;
    const key = JSON.stringify([selected,signal,children.map(c=>[c.id,c.label,c.status,c.source])]);
    if (lastCrew === key) return;
    lastCrew = key;
    const focus = crew.contains(document.activeElement) ? document.activeElement : null;
    const buttons = new Map(Array.from(crew.children, b => [b.dataset.id,b]));
    for (const [id,b] of buttons) if (!children.some(c => c.id===id)) b.remove();
    [...children].sort((a,b)=>rank(a)-rank(b)).forEach((c,i) => {
      const b = buttons.get(c.id) || document.createElement("button");
      if (!b.firstChild) {
        b.type = "button";
        b.dataset.id = c.id;
        b.innerHTML = '<img alt=""><span><strong></strong><small></small></span>';
      }
      const status = signal || c.status;
      const ship = c.source === "codex" ? "codex" : "violet";
      const src = "/matrix/ships/"+ship+".png";
      if (b.firstChild.getAttribute("src") !== src) b.firstChild.src = src;
      b.dataset.status = status;
      b.setAttribute("aria-pressed", String(selected===c.id));
      b.setAttribute("aria-controls",log.id);
      write(b.querySelector("strong"),c.label);
      write(b.querySelector("small"),status==="working" ? "Em curso" : labels[status] || "Sem sinal");
      b.title = "Ver atividade de "+c.label;
      if (crew.children[i] !== b) crew.insertBefore(b,crew.children[i] || null);
    });
    if (focus?.isConnected && document.activeElement !== focus) focus.focus({preventScroll:true});
    const chosen = crew.querySelector('[aria-pressed="true"]');
    if (!expanded || (!chosen && !focus?.isConnected)) crew.scrollLeft = 0;
    revealAgent(chosen || (expanded && focus?.isConnected && focus));
  }

  function paintEvents(task) {
    const events = task.events || [];
    const key = JSON.stringify([selected,events]);
    if (lastEvents === key) return;
    lastEvents = key;
    // Newest first. Keep the same entry in view when the reader has scrolled back.
    const anchor = history.scrollTop > 4 && Array.from(history.children)
      .find(row => row.offsetTop >= history.scrollTop);
    const offset = anchor && anchor.offsetTop - history.scrollTop;
    const rows = events.slice().reverse().map(event => {
      const li = document.createElement("li");
      li.dataset.kind = event.kind;
      li.dataset.id = event.id;
      const time = document.createElement("time");
      if (stamp(event.at)) {
        time.dateTime = new Date(event.at).toISOString();
        time.textContent = clock.format(event.at);
      }
      const text = document.createElement("span");
      text.textContent = event.text;
      li.append(time,text);
      return li;
    });
    history.replaceChildren(...rows);
    const target = anchor && rows.find(row => row.dataset.id === anchor.dataset.id);
    history.scrollTop = target ? target.offsetTop-offset : 0;
  }

  function stale() {
    return snapshot && Date.now()-snapshot.observedAt > 12000;
  }

  // A timeout is a delivery receipt. Only an exact DM match may add context to it.
  function receipts() {
    const active = !stale() && snapshot?.status==="working" && snapshot.messageId;
    for (const node of feed.querySelectorAll('.msg-receipt:is([data-delivery="delivered"],[data-delivery="timeout"])')) {
      const matched = active === node.dataset.message;
      node.toggleAttribute("data-working",matched);
      write(node,matched ? "Em andamento · veja a atividade abaixo" : node.dataset.original);
    }
  }

  function paint() {
    const now = Date.now();
    const signal = snapshot?.status === "offline" ? "offline" :
      stale() ? "stale" : "";
    const status = signal || snapshot?.status || activity;
    const children = snapshot?.children || [];
    const events = snapshot?.events || [];
    const active = children.filter(c => c.status==="working").length;
    const latest = events.at(-1);
    const updated = snapshot?.updatedAt ?? latest?.at;
    const inspectable = !!(children.length || events.length);
    const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 36;
    receipts();
    panel.hidden = !scope.open || !(status || inspectable);
    if (panel.hidden) return;
    panel.dataset.status = status;
    const title = !signal && status==="working" && active ?
      "Coordenando "+active+(active===1 ? " agente" : " agentes") :
      snapshot ? labels[status] : window.VoidClay.labels[activity];
    write(el("work-title"),title || "Sem sinal");
    const runtime = snapshot && !signal ? elapsed(snapshot,now) : "";
    const recency = stamp(updated) ? (now-updated < 5000 ? "agora" : "há "+duration(now-updated)) : "";
    const context = el("work-context");
    context.hidden = !inspectable;
    write(context,[snapshot?.messageId ? "Nesta conversa" : "Atividade da nave",
      recency && "atualização "+recency].filter(Boolean).join(" · "));
    write(el("work-time"),runtime || (!inspectable && recency) || "");
    const summary = el("work-latest");
    const note = signal ? "" : latest?.text;
    write(summary,note || "");
    summary.hidden = !note || expanded;
    toggle.disabled = !inspectable;
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.title = inspectable ? (expanded ? "Recolher atividade" : "Ver atividade") : "";
    paintCrew(children,signal);
    log.hidden = !expanded;
    if (expanded) {
      const agent = child(), task = agent || snapshot;
      const age = stamp(task.updatedAt) ? "Atualização às "+clock.format(task.updatedAt) : "";
      el("work-agent").title = agent ? [agent.label,age].filter(Boolean).join(" · ") : "";
      write(el("work-agent"),agent ?
        [agent.label,agent.source === "codex" ? "Codex" : "hc",!signal && elapsed(agent,now)].filter(Boolean).join(" · ") :
        age || "Atividade recente");
      ask.hidden = !agent;
      ask.title = agent ? "Preparar uma pergunta sobre "+agent.label+" nesta conversa" : "";
      history.hidden = !task.events?.length;
      paintEvents(task);
    }
    if (follow) feed.scrollTop = feed.scrollHeight;
  }

  function inspect(open,id = null) {
    selected = id;
    expanded = open;
    history.scrollTop = 0;
    paint();
  }

  function sync(next) {
    const target = next.open ? {open:true,actorId:next.actorId,room:next.room,thread:next.thread} : empty;
    activity = next.activity;
    if (same(scope,target) && scope.open===target.open) {
      if (scope.open && !snapshot) paint();
      return;
    }
    scope = target;
    snapshot = null;
    clearInterval(timer);
    crew.replaceChildren();
    history.replaceChildren();
    write(el("work-latest"),"");
    write(el("work-agent"),"");
    lastCrew = lastEvents = "";
    inspect(false);
    if (scope.open) timer = setInterval(()=>{ if (!document.hidden && snapshot) paint(); },1000);
    window.dispatchEvent(new CustomEvent("void-work-scope",{detail:{...scope}}));
  }

  function receive(data) {
    if (!scope.open || !data || !same(scope,data) || !stamp(data.observedAt) ||
        data.observedAt < snapshot?.observedAt) return;
    if (data.status == null) {
      snapshot = null;
      inspect(false);
      return;
    }
    snapshot = data;
    if (selected && !child()) selected = null;
    if (!snapshot.events?.length && !snapshot.children?.length) expanded = false;
    paint();
  }

  toggle.addEventListener("click",()=>inspect(!expanded));
  crew.addEventListener("click",e=>{
    const b = e.target.closest("button");
    if (!b) return;
    inspect(true,selected===b.dataset.id ? null : b.dataset.id);
  });
  crew.addEventListener("keydown",e=>{
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = e.key === "ArrowRight" ? e.target.nextElementSibling : e.target.previousElementSibling;
    next?.focus();
  });
  panel.addEventListener("keydown",e=>{
    if (e.key==="Escape" && expanded) {
      e.preventDefault();
      inspect(false);
      toggle.focus({preventScroll:true});
    }
    if (e.key.startsWith("Arrow")) e.stopPropagation();
  });
  ask.addEventListener("click",()=>{
    const agent = child();
    if (!scope.open || !agent || input.readOnly || el("composer-dock").hasAttribute("data-rec")) return;
    const question = "Pode me atualizar sobre o trabalho de "+agent.label+"?";
    if (!input.value.endsWith(question)) {
      const end = input.value.length;
      input.setRangeText((end ? "\n\n" : "")+question,end,end,"end");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
    input.focus({preventScroll:true});
    input.scrollTop = input.scrollHeight;
  });
  new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0].blockSize;
    const pop = el("conv-popover");
    const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 36;
    pop.style.setProperty("--work-composer",height+"px");
    if (scope.open && follow) feed.scrollTop = feed.scrollHeight;
  }).observe(el("composer-dock"));
  document.addEventListener("visibilitychange",()=>{ if (scope.open && !document.hidden) paint(); });
  return {sync,receive,receipts,get scope(){return {...scope};}};
})();
