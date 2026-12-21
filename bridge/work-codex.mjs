// Local, read-only Codex adapter. Cache a bounded set of projected events only.
// The caller binds one root session to a seat and checks DM membership.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {Database} from "bun:sqlite";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE = 128 * 1024;
const MAX_READ = 8 * 1024 * 1024;
const MAX_CHILDREN = 8;
const cache = new Map();
const labelByTask = new Map(Object.entries({
  interaction:"Interface", ui:"Interface", ux:"Experiência", design:"Design", frontend:"Interface",
  transport:"Conexão", backend:"Serviço", telemetry:"Atividade", codex_events:"Monitor do Codex",
  hc_capabilities:"Controle de sessões", testing:"Validação", tests:"Validação", review:"Revisão", qa:"Validação",
  research:"Pesquisa", docs:"Documentação", security:"Segurança", integration:"Integração",
}));
const labelByRole = new Map(Object.entries({explorer:"Pesquisa", worker:"Implementação", reviewer:"Revisão"}));

// Opt-in only for the user's own matched Void turn. Accept plain progress
// sentences using a small vocabulary, never arbitrary text with redactions.
const vocabulary = new Set((`I I'm I've I'll we we're we've will am have just now next then our the this that it a an
on with to and for from in of at through after before across is are was working worked work ready finding
found fixed fixing checking checked check testing tested test tests passing passed verifying verified verify
starting started finished finishing complete completed updating updated update changes change reviewing reviewed
review delegated delegating delegation agent agents team task tasks results issue fix bug behavior problem
connection connected interface layout delivery message messages chat profile sign login flow browser mobile
desktop new existing current live implementation integrating integration code first last still running run
eu a o as os na no nas nos de do da das dos em um uma está estão agora já vou estou estamos com para e
verificando verifiquei correção problema corrigi corrigindo testando testei testes fluxo envio entrega conversa
interface tela equipe tarefas atividade revisão integração conexão perfil ajustes fiz pronto pronta`).toLowerCase().split(/\s+/));

function safeUpdate(text) {
  if (typeof text !== "string" || text.length > 155 || !/^[\p{L} ',.‘’]+$/u.test(text)) return null;
  const words = text.toLowerCase().replaceAll("’","'").split(/[ ,\.]+/).filter(Boolean);
  return words.length >= 3 && words.every(w => vocabulary.has(w)) ? text : null;
}

function add(turn, at, kind, text) {
  const previous = turn.events.at(-1);
  if (previous?.text === text && at - previous.at < 7000) {
    previous.at = at;
  } else {
    turn.events.push({id:"e"+(++turn.serial), at, kind, text});
    if (turn.events.length > 24) {
      const tool = turn.events.findIndex(e=>e.kind==="tool");
      turn.events.splice(tool < 0 ? 0 : tool, 1);
    }
  }
  turn.updatedAt = at;
}

function userMessage(turn, text, at) {
  if (typeof text !== "string") return;
  const id = /^\[Void · room:[^\s·]+ · thread:[^\s·]+ · id:(m_[\w-]+) · from:[^\]\n]+\]:/.exec(text.slice(0,512))?.[1];
  if (id) {
    if (turn.messageId !== id) {
      turn.messageId = id;
      turn.matchedAt = at;
      turn.events = [];
      add(turn,at,"started","Pedido recebido pelo Codex");
    }
  } else if (turn.messageId && !text.startsWith("<send_user_message_question_reply>")) {
    turn.messageId = null;
  }
}

function itemEvent(turn, item, at) {
  if (!item) return;
  switch (item.type) {
    case "UserMessage": return userMessage(turn,item.content?.[0]?.text,at);
    case "SubAgentActivity":
      if (item.kind === "started") add(turn,at,"delegate","Tarefa delegada");
      if (item.kind === "completed") add(turn,at,"delegate","Resultado recebido da equipe");
      if (item.kind === "interacted") add(turn,at,"delegate","Coordenação da equipe");
      return;
    case "CommandExecution": {
      if (item.status === "failed") return add(turn,at,"error","Ferramenta retornou erro");
      const types = new Set((item.parsed_cmd || []).map(c=>c.type));
      if (types.has("search")) return add(turn,at,"tool","Pesquisa no projeto");
      if (types.has("read") || types.has("list_files")) return add(turn,at,"tool","Leitura do projeto");
      if (/\b(?:test|tests|check|lint|pytest|vitest|tsc)\b/.test(item.command || "")) {
        return add(turn,at,"tool","Verificação do projeto");
      }
      return add(turn,at,"tool","Execução de ferramenta");
    }
    case "FileChange":
      if (item.status === "failed") return add(turn,at,"error","Falha ao aplicar alterações");
      return add(turn,at,"tool",item.status === "completed" ? "Alterações aplicadas" : "Edição de arquivos");
    case "ImageView": return add(turn,at,"tool","Inspeção visual");
    case "Extension":
      if (item.kind === "web.search") return add(turn,at,"tool","Pesquisa na web");
      if (item.kind === "image_gen.generation") return add(turn,at,"tool","Geração de imagem");
  }
}

function consume(cursor, record, child) {
  const at = Date.parse(record?.timestamp);
  const p = record?.payload;
  if (!p || !Number.isFinite(at)) return;
  const event = record.type === "event_msg";
  if (event && p.type === "task_started") {
    // Forked rollouts can contain a timestamp-shifted copy of the parent.
    // Only a distinct, child-attributed turn counts after a fork.
    const rootId = p.root_turn_id || p.turn_id;
    cursor.turn = null;
    if (!p.turn_id || (child && (at < child.created_at_ms || rootId === p.turn_id))) return;
    cursor.turn = {rootId, id:p.turn_id, startedAt:at, updatedAt:at, serial:0, status:"working", events:[]};
    add(cursor.turn, at,"started",child ? "Tarefa iniciada" : "Trabalho iniciado");
    return;
  }
  const t = cursor.turn;
  if (!t || at < t.startedAt || !["working","blocked"].includes(t.status)) return;
  if (event) {
    if (p.turn_id && p.turn_id !== t.id) return;
    switch (p.type) {
      case "user_message": return userMessage(t,p.message,at);
      case "item_completed": return itemEvent(t,p.item,at);
      case "task_complete": t.status = "done"; return add(t,at,"done","Trabalho concluído");
      case "turn_aborted": t.status = "stopped"; return add(t,at,"stopped","Trabalho interrompido");
      case "error": t.status = "error"; return add(t,at,"error","Falha na execução");
    }
  } else if (record.type === "response_item") {
    if (p.type === "message" && p.role === "user") return userMessage(t,p.content?.[0]?.text,at);
    if (p.type === "message" && p.role === "assistant" && p.phase === "commentary" && !child) {
      const update = t.messageId && cursor.commentary ? safeUpdate(p.content?.[0]?.text) : null;
      if (update) add(t,at,"update",update);
      else t.updatedAt = at;
    }
    if (p.type === "function_call" && p.name === "request_user_input_async") {
      t.status = "blocked";
      t.question = p.call_id;
      add(t,at,"blocked","Pergunta enviada");
    }
    if (p.type === "function_call_output" && t.question && p.call_id === t.question) {
      t.status = "working";
      t.question = null;
    }
  }
}

function readTurn(home, row, child, commentary) {
  const file = fs.realpathSync(row.rollout_path);
  if (!file.startsWith(home + path.sep + "sessions" + path.sep) ||
      !path.basename(file).endsWith(row.id+".jsonl") || !fs.statSync(file).isFile()) return null;
  const fd = fs.openSync(file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const {size,ino,mtimeMs} = fs.fstatSync(fd);
    const key = file+"|"+commentary;
    let cursor = cache.get(key);
    if (!cursor || cursor.ino !== ino || size < cursor.size || size-cursor.offset > MAX_READ ||
        (cursor.size === size && cursor.mtimeMs !== mtimeMs)) {
      // Find the newest turn in bounded pages, skipping inherited history.
      let start = size;
      const parts = [];
      while (start > 0 && size-start < MAX_READ) {
        const bytes = Math.min(PAGE,start);
        start -= bytes;
        const page = Buffer.alloc(bytes);
        if (fs.readSync(fd,page,0,bytes,start) !== bytes) return null;
        parts.unshift(page);
        if (page.includes('"type":"task_started"') && page.indexOf('"type":"task_started"') > 512) break;
      }
      cursor = {ino,offset:start,turn:null,commentary};
      consumeLines(cursor, Buffer.concat(parts), child ? row : null, start>0);
    } else if (size > cursor.offset) {
      const bytes = Buffer.alloc(size-cursor.offset);
      if (fs.readSync(fd,bytes,0,bytes.length,cursor.offset) !== bytes.length) return null;
      consumeLines(cursor,bytes,child ? row : null,false);
    }
    cursor.size = size;
    cursor.mtimeMs = mtimeMs;
    cache.delete(key);
    cache.set(key,cursor);
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    return cursor.turn;
  } finally {
    fs.closeSync(fd);
  }
}

function consumeLines(cursor, bytes, child, partial) {
  let start = 0, end;
  while ((end = bytes.indexOf(10,start)) !== -1) {
    if (!(partial && !start) && end-start <= 256*1024) {
      try { consume(cursor,JSON.parse(bytes.toString("utf8",start,end)),child); }
      catch { /* Ignore incomplete/unsupported records. */ }
    }
    start = end+1;
  }
  cursor.offset += start;
}

function project(turn, now, start) {
  const status = turn.status === "working" && now-turn.updatedAt > 300000 ? "offline" : turn.status;
  return {status,startedAt:start,updatedAt:turn.updatedAt,events:turn.events.filter(e=>e.at>=start).map(e=>({...e}))};
}

// Prefer named handoffs over anonymous tool traffic. Include the most recent
// concrete step per worker so the parent view progresses between handoffs.
function timeline(result) {
  const counts = new Map();
  let events = result.events;
  if (result.children.length) events = events.filter(e=>e.kind !== "delegate");
  const endings = {done:"concluiu a tarefa",blocked:"aguarda uma resposta",stopped:"interrompeu a tarefa",error:"encontrou uma falha"};
  for (const child of result.children) {
    const n = (counts.get(child.label) || 0)+1;
    counts.set(child.label,n);
    if (n > 1) child.label += " "+n;
    const {id,label,startedAt,updatedAt,status} = child;
    events.push({id:id+"-start",at:startedAt,kind:"delegate",text:label+" recebeu uma tarefa"});
    const step = child.events.findLast(e=>e.kind === "tool" && e.text !== "Execução de ferramenta");
    if (step && status === "working") events.push({...step,id:id+"-"+step.id,text:label+" · "+step.text});
    if (endings[status]) events.push({id:id+"-"+status,at:updatedAt,kind:status,text:label+" "+endings[status]});
    child.events = child.events.slice(-12);
  }
  events.sort((a,b)=>a.at-b.at);
  const milestones = events.filter(e=>e.id.startsWith("codex-") ||
    !["tool","error"].includes(e.kind) || e.text==="Falha na execução");
  const recent = events.filter(e=>!milestones.includes(e) && (!result.children.length || e.text !== "Execução de ferramenta"));
  const keep = milestones.slice(-10);
  result.events = [...keep,...recent.slice(-(12-keep.length))].sort((a,b)=>a.at-b.at);
}

export function readCodexWork({sessionId,since=0,messageId,now=Date.now(),codexHome=process.env.CODEX_HOME || path.join(os.homedir(),".codex"),includeCommentary=false}={}) {
  if (typeof sessionId !== "string" || !UUID.test(sessionId) || !Number.isFinite(now) || !Number.isFinite(since) || since<0 || since>now ||
      (messageId != null && !/^m_[\w-]+$/.test(messageId))) return null;
  let db;
  try {
    const home = fs.realpathSync(codexHome);
    const file = path.join(home,"state_5.sqlite");
    if (fs.realpathSync(file)!==file) return null;
    db = new Database(file,{readonly:true});
    db.exec("PRAGMA busy_timeout=25");
    const root = db.query(`SELECT id,rollout_path FROM threads WHERE id=? AND
      NOT EXISTS (SELECT 1 FROM thread_spawn_edges WHERE child_thread_id=threads.id)`).get(sessionId);
    if (!root) return null;
    const turn = readTurn(home,root,false,Boolean(messageId && includeCommentary));
    if (!turn || (messageId && turn.messageId!==messageId)) return null;
    const start = messageId ? turn.matchedAt : turn.startedAt;
    if (start < since || start > now) return null;
    const result = {...project(turn,now,start),children:[]};
    // A previously delegated worker can be called back for a new task. Its
    // newest turn must still reference this exact root turn and time window.
    const rows = db.query(`SELECT t.id,t.agent_role,t.agent_path,t.created_at_ms,t.rollout_path
      FROM thread_spawn_edges e JOIN threads t ON t.id=e.child_thread_id
      WHERE e.parent_thread_id=? AND t.created_at_ms<=?
      ORDER BY t.updated_at_ms DESC LIMIT ?`).all(sessionId,now,MAX_CHILDREN);
    for (const row of rows.reverse()) {
      if (!UUID.test(row.id)) continue;
      try {
        const child = readTurn(home,row,true,false);
        if (!child || child.rootId !== turn.id || child.startedAt<start || child.startedAt>now) continue;
        const label = labelByTask.get(row.agent_path?.split("/").pop()) || labelByRole.get(row.agent_role) || "Agente";
        const id = "codex-"+createHash("sha256").update(row.id).digest("hex").slice(0,12);
        result.children.push({id,label,source:"codex",...project(child,now,child.startedAt)});
        result.updatedAt = Math.max(result.updatedAt,child.updatedAt);
      } catch { /* A just-spawned child may not have a rollout yet. */ }
    }
    if (turn.status === "working" && now-result.updatedAt <= 300000) result.status = "working";
    result.children.sort((a,b)=>a.startedAt-b.startedAt || a.id.localeCompare(b.id));
    timeline(result);
    return result;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
