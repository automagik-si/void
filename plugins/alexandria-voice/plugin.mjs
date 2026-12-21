/**
 * Void Plugin: Alexandria Voice (`plugins/alexandria-voice/plugin.mjs`)
 *
 * Modular, independently toggleable capabilities powered by Alexandria (`https://llm.automagik.si/v1`):
 * - `stt`   : Streaming voice typing (`alex-stt`, ~223ms, auto PT-BR/EN)
 * - `tts`   : Agent spoken voice (`alex-tts-voxcpm2`, native 48 kHz WAV)
 * - `voice` : Hands-free duplex voice conversation (`alex-stt` -> `alex-voice` -> `alex-tts-voxcpm2`)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = process.env.HOME || os.homedir() || "/tmp";
const DEFAULT_BASE_URL = (process.env.ALEXANDRIA_BASE_URL || process.env.ALEX_BASE_URL || "https://llm.automagik.si/v1").replace(/\/+$/, "");
const DEFAULT_STT_MODEL = process.env.VOID_STT_MODEL || "alex-stt";
const DEFAULT_TTS_MODEL = process.env.VOID_TTS_MODEL || "alex-tts-voxcpm2";
const DEFAULT_VOICE_MODEL = process.env.VOID_VOICE_MODEL || "alex-voice";
const audioClips = new Map(); // clipId -> { bytes, contentType, createdAt }

function readAlexandriaCredentials() {
  if (process.env.ALEXANDRIA_API_KEY || process.env.ALEX_API_KEY) {
    return {
      key: (process.env.ALEXANDRIA_API_KEY || process.env.ALEX_API_KEY).trim(),
      baseUrl: DEFAULT_BASE_URL,
      source: "env",
    };
  }
  const candidates = [
    path.join(HOME, ".alex", "credentials.json"),
    path.join(HOME, ".config", "alex", "credentials.json"),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      const key = String(raw.api_key || raw.key || raw.token || "").trim();
      if (key) {
        const ep = String(raw.endpoint || raw.base_url || DEFAULT_BASE_URL).replace(/\/+$/, "");
        return { key, baseUrl: ep, source: path.basename(path.dirname(p)) };
      }
    } catch {}
  }
  return { key: null, baseUrl: DEFAULT_BASE_URL, source: null };
}

function guessVoice(text, requested) {
  if (requested === "alex-ptbr" || requested === "alex-en") return requested;
  const s = String(text || "").toLowerCase();
  if (/[ãõçáéíóúâêô]|\b(você|voce|olá|ola|tudo|vamos|espaço|espaco|pronto|bora|aqui|agora|como|beleza|valeu)\b/.test(s)) {
    return "alex-ptbr";
  }
  return "alex-en";
}

function storeClip(bytes, contentType = "audio/wav") {
  const id = `vox_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
  audioClips.set(id, { bytes, contentType, createdAt: Date.now() });
  const cutoff = Date.now() - 5 * 60_000;
  for (const [k, v] of audioClips.entries()) {
    if (v.createdAt < cutoff || audioClips.size > 24) audioClips.delete(k);
  }
  return id;
}

export function getVoiceClip(id) {
  return audioClips.get(String(id || "")) || null;
}

export function getVoiceStatus() {
  const creds = readAlexandriaCredentials();
  return {
    configured: Boolean(creds.key),
    provider: "alexandria",
    stt_model: DEFAULT_STT_MODEL,
    tts_model: DEFAULT_TTS_MODEL,
    voice_model: DEFAULT_VOICE_MODEL,
    voices: ["alex-en", "alex-ptbr"],
  };
}

export async function transcribeAudioBuffer(audioBytes, { contentType = "audio/wav", language = null } = {}) {
  const creds = readAlexandriaCredentials();
  if (!creds.key) return { ok: false, status: 503, error: "alexandria_credentials_missing" };
  if (!audioBytes || audioBytes.byteLength < 64) return { ok: true, text: "", latency_ms: 0 };

  const ext = contentType.includes("webm") ? "webm" : contentType.includes("ogg") ? "ogg" : "wav";
  const form = new FormData();
  form.append("model", DEFAULT_STT_MODEL);
  if (language && typeof language === "string") form.append("language", language.trim().slice(0, 12));
  form.append("file", new Blob([audioBytes], { type: contentType }), `void-voice.${ext}`);

  const t0 = performance.now();
  try {
    const res = await fetch(`${creds.baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.key}` },
      body: form,
      signal: AbortSignal.timeout(12_000),
    });
    const latency_ms = Math.round(performance.now() - t0);
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, status: res.status, error: `alexandria_stt_${res.status}`, detail: detail.slice(0, 180), latency_ms };
    }
    const data = await res.json().catch(() => ({}));
    return {
      ok: true,
      text: String(data.text || "").trim(),
      language: data.language || "auto",
      duration: data.duration ?? null,
      model: DEFAULT_STT_MODEL,
      latency_ms,
    };
  } catch (err) {
    return { ok: false, status: 502, error: err?.message || "alexandria_stt_unreachable" };
  }
}

export async function synthesizeSpeech(text, { voice = null } = {}) {
  const creds = readAlexandriaCredentials();
  if (!creds.key) return { ok: false, status: 503, error: "alexandria_credentials_missing" };
  const clean = String(text || "").trim().slice(0, 600);
  if (!clean) return { ok: false, status: 400, error: "text_required" };
  const chosenVoice = guessVoice(clean, voice);
  const t0 = performance.now();
  try {
    const res = await fetch(`${creds.baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: DEFAULT_TTS_MODEL,
        input: clean,
        voice: chosenVoice,
        response_format: "wav",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const latency_ms = Math.round(performance.now() - t0);
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, status: res.status, error: `alexandria_tts_${res.status}`, detail: detail.slice(0, 180), latency_ms };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const contentType = res.headers.get("content-type") || "audio/wav";
    const clip_id = storeClip(bytes, contentType);
    return {
      ok: true,
      clip_id,
      url: `/api/voice/audio/${clip_id}`,
      voice: chosenVoice,
      model: DEFAULT_TTS_MODEL,
      bytes: bytes.byteLength,
      latency_ms,
    };
  } catch (err) {
    return { ok: false, status: 502, error: err?.message || "alexandria_tts_unreachable" };
  }
}

export async function voiceChatTurn(userText, { ownerName = "Captain", copilotName = "Copilot", history = [] } = {}) {
  const creds = readAlexandriaCredentials();
  if (!creds.key) return { ok: false, status: 503, error: "alexandria_credentials_missing" };
  const clean = String(userText || "").trim();
  if (!clean) return { ok: false, status: 400, error: "text_required" };

  const messages = [
    {
      role: "system",
      content: `You are ${copilotName}, ${ownerName}'s calm, warm Ship Copilot inside Void. Reply in 1–2 short spoken sentences matching ${ownerName}'s language (PT-BR or English). No markdown, no bullet lists, no code blocks, zero jargon — pure natural spoken voice.`,
    },
    ...history.slice(-6).map((m) => ({
      role: m.from === "human" ? "user" : "assistant",
      content: String(m.text || ""),
    })),
    { role: "user", content: clean },
  ];

  const t0 = performance.now();
  try {
    const res = await fetch(`${creds.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: DEFAULT_VOICE_MODEL,
        messages,
        max_tokens: 140,
        temperature: 0.7,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const latency_ms = Math.round(performance.now() - t0);
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, status: res.status, error: `alexandria_voice_${res.status}`, detail: detail.slice(0, 180), latency_ms };
    }
    const data = await res.json().catch(() => ({}));
    const reply = String(data.choices?.[0]?.message?.content || "").replace(/[*_`#]+/g, "").trim();
    return { ok: true, reply, model: DEFAULT_VOICE_MODEL, latency_ms };
  } catch (err) {
    return { ok: false, status: 502, error: err?.message || "alexandria_voice_unreachable" };
  }
}

export default {
  id: "alexandria-voice",
  name: "Alexandria Voice",
  description: "Streaming voice typing (alex-stt), spoken replies (alex-tts-voxcpm2), and hands-free voice conversation (alex-voice).",
  defaultEnabled: true,
  capabilities: { stt: true, tts: true, voice: true },
  capabilityLabels: {
    stt: "Voice Typing (alex-stt)",
    tts: "Agent Speech (alex-tts)",
    voice: "Hands-Free Voice (alex-voice)",
  },
  status: getVoiceStatus,
  transcribeAudioBuffer,
  synthesizeSpeech,
  voiceChatTurn,

  async handleHttp(req, url, { corsHeaders, interactive, human, loginRequired, isEnabled, broadcast, copilotManager, ownerName }) {
    if (!url.pathname.startsWith("/api/voice/")) return null;

    if (url.pathname === "/api/voice/status" && req.method === "GET") {
      return Response.json({
        ok: true,
        enabled: isEnabled(),
        capabilities: { stt: isEnabled("stt"), tts: isEnabled("tts"), voice: isEnabled("voice") },
        ...getVoiceStatus(),
      }, { headers: corsHeaders });
    }

    if (url.pathname === "/api/voice/transcribe" && req.method === "POST") {
      if (!isEnabled("stt")) {
        return Response.json({ ok: false, error: "plugin_disabled: alexandria-voice.stt" }, { status: 403, headers: corsHeaders });
      }
      if (interactive && !human) return loginRequired();
      const ct = req.headers.get("content-type") || "audio/wav";
      const lang = url.searchParams.get("language") || null;
      const buf = new Uint8Array(await req.arrayBuffer());
      const out = await transcribeAudioBuffer(buf, { contentType: ct, language: lang });
      return Response.json(out, { status: out.ok ? 200 : (out.status || 502), headers: corsHeaders });
    }

    if (url.pathname === "/api/voice/speak" && req.method === "POST") {
      if (!isEnabled("tts")) {
        return Response.json({ ok: false, error: "plugin_disabled: alexandria-voice.tts" }, { status: 403, headers: corsHeaders });
      }
      const body = await req.json().catch(() => ({}));
      const out = await synthesizeSpeech(body.text || "", { voice: body.voice || null });
      if (out.ok && body.broadcast !== false) {
        broadcast({
          type: "voice_audio",
          clip_id: out.clip_id,
          url: out.url,
          actor: body.actor || "Copilot",
          voice: out.voice,
          text: String(body.text || "").trim(),
          latency_ms: out.latency_ms,
        });
      }
      return Response.json(out, { status: out.ok ? 200 : (out.status || 502), headers: corsHeaders });
    }

    if (url.pathname === "/api/voice/converse" && req.method === "POST") {
      if (!isEnabled("voice") || !isEnabled("stt")) {
        return Response.json({ ok: false, error: "plugin_disabled: alexandria-voice.voice" }, { status: 403, headers: corsHeaders });
      }
      if (interactive && !human) return loginRequired();
      const ct = req.headers.get("content-type") || "audio/wav";
      const buf = new Uint8Array(await req.arrayBuffer());
      const stt = await transcribeAudioBuffer(buf, { contentType: ct });
      if (!stt.ok) return Response.json(stt, { status: stt.status || 502, headers: corsHeaders });
      if (!stt.text) return Response.json({ ok: true, empty: true, transcript: "" }, { headers: corsHeaders });

      const cur = copilotManager?.getState?.();
      const speakerName = human?.name || ownerName || "Captain";
      const copilotName = cur?.name || "Copilot";
      if (cur && copilotManager?.sendHumanMessage) {
        // Record spoken human turn in sky chat without triggering slow CLI shell relay
        const hm = {
          id: `hm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          from: "human",
          author: speakerName,
          text: stt.text,
          ts: new Date().toISOString(),
        };
        cur.messages = [...(cur.messages || []), hm].slice(-60);
        broadcast({ type: "copilot_message", message: hm, session: cur });
      }

      const llm = await voiceChatTurn(stt.text, {
        ownerName: speakerName,
        copilotName,
        history: cur?.messages || [],
      });
      if (!llm.ok || !llm.reply) {
        return Response.json({ ok: false, transcript: stt.text, error: llm.error || "empty_reply" }, { status: llm.status || 502, headers: corsHeaders });
      }

      if (cur && copilotManager?.recordCopilotSay) {
        copilotManager.recordCopilotSay(llm.reply);
      }

      let tts = null;
      if (isEnabled("tts")) {
        tts = await synthesizeSpeech(llm.reply);
        if (tts.ok) {
          broadcast({
            type: "voice_audio",
            clip_id: tts.clip_id,
            url: tts.url,
            actor: copilotName,
            voice: tts.voice,
            text: llm.reply,
            latency_ms: tts.latency_ms,
          });
        }
      }
      return Response.json({
        ok: true,
        transcript: stt.text,
        reply: llm.reply,
        voice: tts,
        timings: { stt_ms: stt.latency_ms, llm_ms: llm.latency_ms, tts_ms: tts?.latency_ms ?? 0 },
      }, { headers: corsHeaders });
    }

    if (url.pathname.startsWith("/api/voice/audio/") && req.method === "GET") {
      const clipId = url.pathname.slice("/api/voice/audio/".length);
      const clip = getVoiceClip(clipId);
      if (!clip) return new Response("Not Found", { status: 404, headers: corsHeaders });
      return new Response(clip.bytes, {
        headers: { ...corsHeaders, "Content-Type": clip.contentType, "Cache-Control": "private, max-age=300" },
      });
    }

    return null;
  },
};
