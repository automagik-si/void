/**
 * Void Voice Typing — Alexandria Streaming Transcription Proxy (`alex-stt`)
 *
 * Uses the user's Automagik ID / Alexandria credentials on the local host to transcribe
 * live 16kHz PCM16 WAV (or WebM) audio chunks via `https://llm.automagik.si/v1/audio/transcriptions`
 * (`model: "alex-stt"`, ~230ms latency, automatic multilingual detection) without ever exposing
 * API keys to the browser.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = process.env.HOME || os.homedir() || "/tmp";
const DEFAULT_BASE_URL = (process.env.ALEXANDRIA_BASE_URL || process.env.ALEX_BASE_URL || "https://llm.automagik.si/v1").replace(/\/+$/, "");
const DEFAULT_MODEL = process.env.VOID_STT_MODEL || "alex-stt";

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

export function getVoiceStatus() {
  const creds = readAlexandriaCredentials();
  return {
    ok: true,
    configured: Boolean(creds.key),
    provider: "alexandria",
    model: DEFAULT_MODEL,
    endpoint: `${creds.baseUrl}/audio/transcriptions`,
  };
}

export async function transcribeAudioBuffer(audioBytes, { contentType = "audio/wav", language = null } = {}) {
  const creds = readAlexandriaCredentials();
  if (!creds.key) {
    return { ok: false, status: 503, error: "alexandria_credentials_missing" };
  }
  if (!audioBytes || audioBytes.byteLength < 64) {
    return { ok: true, text: "", latency_ms: 0 };
  }

  const ext = contentType.includes("webm") ? "webm" : contentType.includes("ogg") ? "ogg" : "wav";
  const form = new FormData();
  form.append("model", DEFAULT_MODEL);
  if (language && typeof language === "string") {
    form.append("language", language.trim().slice(0, 12));
  }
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
      model: DEFAULT_MODEL,
      latency_ms,
    };
  } catch (err) {
    return { ok: false, status: 502, error: err?.message || "alexandria_stt_unreachable" };
  }
}
