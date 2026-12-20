// This picker only selects a destination. Sending stays in the Matrix composer.
(() => {
  const dialog = $("quick-chat");
  const search = $("chat-search");
  const list = $("chat-options");
  const launch = $("chat-launch");
  const normalize = text => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let selected = -1;
  let matches = [];

  function highlight(index) {
    if (!matches.length) return;
    selected = (index + matches.length) % matches.length;
    for (let i = 0; i < matches.length; i++) {
      matches[i].row.setAttribute("aria-selected", String(i === selected));
    }
    const row = matches[selected].row;
    search.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({block:"nearest"});
  }

  function choose(id) {
    if (!state.actors.has(id)) { render(); return; }
    dialog.close();
    openRightSlider(id);
  }

  function render() {
    const query = normalize(search.value.trim().replace(/^@/, ""));
    const partner = getConversationPartnerId();
    const team = new Set(offices.get(currentOffice)?.members.map(m => m.card.id));
    const items = Array.from(state.actors.values()).filter(a => a.kind === "agent" &&
      normalize([presenceLabel(a), a.id, a.hc_id, a.office_zone].join(" ")).includes(query));
    const available = a => Boolean(a.hc_id);
    const score = a => Number(available(a) && !remoteSeat(a))*4 + Number(a.id === partner)*2 + Number(team.has(a.id));
    items.sort((a,b) => score(b)-score(a) || a.name.localeCompare(b.name));
    list.replaceChildren();
    search.removeAttribute("aria-activedescendant");
    matches = [];
    selected = -1;
    for (const a of items) {
      const row = document.createElement("div");
      row.id = "chat-option-" + list.childElementCount;
      row.setAttribute("role", "option");
      const name = document.createElement("strong");
      name.textContent = presenceLabel(a);
      const details = document.createElement("span");
      details.textContent = [a.id === partner ? "Atual" : a.office_zone,
        remoteSeat(a) ? "Matrix · leitura manual" : a.hc_id || "Sem sessão"].filter(Boolean).join(" · ");
      row.append(name, details);
      if (available(a)) {
        matches.push({row,id:a.id});
        row.addEventListener("click", () => choose(a.id));
      } else {
        row.setAttribute("aria-disabled","true");
      }
      list.append(row);
    }
    $("chat-empty").textContent = items.length ? "" : state.connection === "loading" ? "Carregando…" : "Nenhum agente encontrado";
    highlight(0);
  }

  function toggle() {
    if (dialog.open) { dialog.close(); return; }
    if (!$("pair-modal").hidden) return;
    $("squad-menu").hidden = true;
    search.value = "";
    dialog.showModal();
    search.focus();
    render();
  }

  launch.addEventListener("click", toggle);
  $("chat-cancel").addEventListener("click", () => dialog.close());
  search.addEventListener("input", render);
  search.addEventListener("keydown", e => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat && matches[selected]) choose(matches[selected].id);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      highlight(selected + (e.key === "ArrowDown" ? 1 : -1));
    }
  });
  window.addEventListener("keydown", e => {
    if (e.isComposing || e.defaultPrevented || e.metaKey || e.altKey || e.target.closest?.(".xterm, [contenteditable=true]")) return;
    const shortcut = e.ctrlKey && !e.shiftKey && e.code === "Space";
    const fromWorld = e.key === "@" && !e.ctrlKey && !e.target.closest?.("input,textarea,select") && !dialog.open;
    if (!shortcut && !fromWorld) return;
    e.preventDefault();
    if (!e.repeat) toggle();
  });
  new MutationObserver(() => { if (dialog.open) render(); })
    .observe($("actors-layer"), {childList:true});
})();
