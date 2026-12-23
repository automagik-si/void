// ../alex/apps/web/src/lib/voiceEcho.ts
function speakerGuard() {
  const hop = 400, limit = 12000;
  const ref = new Float32Array(limit + hop);
  const energy = new Float64Array(ref.length + 1);
  let tail = 0, locked = -1, coupling = 0;
  const slopes = new Float32Array(ref.length);
  const trend = new Float32Array(limit + 1);
  const slopeEnergy = new Float64Array(ref.length + 1);
  const residual = new Float32Array(hop);
  function reflections(mic, input) {
    let power = 0;
    for (let i = 1;i < hop; i += 8)
      power += (mic[i] - mic[i - 1]) ** 2;
    if (!power)
      return 0;
    for (let i = 1;i < ref.length; i++) {
      slopes[i] = ref[i] - ref[i - 1];
      slopeEnergy[i + 1] = slopeEnergy[i] + slopes[i] ** 2;
    }
    const taps = [];
    for (let lag = 0;lag <= limit; lag++) {
      const k = limit - lag;
      const energy = slopeEnergy[k + hop] - slopeEnergy[k + 1];
      let dot = 0;
      if (energy > hop * 4) {
        for (let i = 1;i < hop; i += 8)
          dot += (mic[i] - mic[i - 1]) * slopes[k + i];
        dot /= Math.sqrt(power * energy / 8);
      }
      trend[lag] = trend[lag] * 0.91 + Math.max(-1, Math.min(1, dot)) * 0.09;
      const weight = Math.abs(trend[lag]);
      if (weight < 0.105 || taps.length === 8 && weight <= taps[7].weight)
        continue;
      const near = taps.findIndex((t) => lag - t.lag < 6);
      if (near >= 0) {
        if (taps[near].weight >= weight)
          continue;
        taps.splice(near, 1);
      }
      taps.push({ lag, weight });
      taps.sort((a, b) => b.weight - a.weight);
      if (taps.length > 8)
        taps.pop();
    }
    if (!taps.length)
      return 0;
    residual.set(mic);
    let remaining = input;
    for (let pass = 0;pass < 20; pass++) {
      let bestGain = 0, bestAt = 0, explained = 0;
      for (const t of taps) {
        for (let offset = -2;offset <= 2; offset++) {
          const k = limit - t.lag + offset;
          if (k < 0 || k > limit)
            continue;
          const power = energy[k + hop] - energy[k];
          if (power < hop * 4)
            continue;
          let dot = 0;
          for (let i = 0;i < hop; i++)
            dot += residual[i] * ref[k + i];
          const gain = dot / power;
          if (Math.abs(gain) > 2 || gain * dot <= explained)
            continue;
          bestGain = gain;
          bestAt = k;
          explained = gain * dot;
        }
      }
      if (!explained || explained < remaining * 0.04)
        break;
      for (let i = 0;i < hop; i++)
        residual[i] -= bestGain * ref[bestAt + i];
      remaining = Math.max(0, remaining - explained);
    }
    return 1 - remaining / input;
  }
  return (mic, rendered) => {
    if (mic.length !== hop || rendered.length !== hop)
      throw Error("Unaligned echo frame");
    if (rendered.some((x) => x !== 0))
      tail = limit + hop;
    if (!tail)
      return null;
    ref.copyWithin(0, hop);
    ref.set(rendered, limit);
    tail -= hop;
    if (!tail) {
      locked = -1;
      coupling = 0;
      trend.fill(0);
    }
    let input = 0;
    for (let i = 0;i < hop; i++)
      input += mic[i] * mic[i];
    if (input < hop * 4)
      return null;
    for (let i = 0;i < ref.length; i++)
      energy[i + 1] = energy[i] + ref[i] * ref[i];
    function best(from, to, stride) {
      let score = 0, lag = -1, scale = 0;
      for (let d = from;d <= to; d++) {
        const k = limit - d;
        const power = energy[k + hop] - energy[k];
        if (power < hop * 4)
          continue;
        let dot = 0;
        for (let i = 0;i < hop; i += stride)
          dot += mic[i] * ref[k + i];
        const value = dot * dot / power;
        if (value > score) {
          score = value;
          lag = d;
          scale = dot / power;
        }
      }
      return { lag, scale, rho: Math.sqrt(score / input) };
    }
    let match = locked < 0 ? null : best(Math.max(0, locked - 3), Math.min(limit, locked + 3), 1);
    if (!match || match.rho < 0.76) {
      const coarse = best(0, limit, 8);
      if (coarse.lag < 0)
        return null;
      const candidate = best(Math.max(0, coarse.lag - 4), Math.min(limit, coarse.lag + 4), 1);
      if (!match || candidate.rho > match.rho)
        match = candidate;
    }
    if (locked < 0 && match.lag !== 0) {
      const direct = best(0, 0, 1);
      if (direct.rho > match.rho)
        match = direct;
    }
    const { rho, lag, scale } = match;
    const echoFraction = reflections(mic, input);
    const aligned = locked >= 0 && Math.abs(lag - locked) <= 3;
    const strong = rho >= 0.78 && Math.abs(scale) <= 3;
    if (strong) {
      coupling = aligned ? 0.8 * coupling + 0.2 * scale : scale;
      locked = lag;
    }
    const direct = strong && echoFraction < rho * rho;
    const fitted = !direct && echoFraction > 0.25;
    const partial = !direct && !fitted && aligned && rho > 0.32 && scale * coupling > 0;
    const removed = direct || fitted || partial;
    const gain = direct ? scale : Math.sign(scale) * Math.min(Math.abs(scale), Math.abs(coupling) * 1.2);
    let left = 0;
    if (removed)
      for (let i = 0;i < hop; i++) {
        const sample = fitted ? residual[i] : mic[i] - gain * ref[limit - lag + i];
        mic[i] = Math.abs(sample) < 1 ? 0 : Math.max(-32768, Math.min(32767, Math.round(sample)));
        left += mic[i] * mic[i];
      }
    const suppressed = removed && left < input * 0.22;
    return {
      lag24: lag,
      echoFraction: Math.round(echoFraction * 1000) / 1000,
      correlation: Math.round(rho * 1000) / 1000,
      suppressed,
      removed
    };
  };
}
var tokens = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
function matchesPlayback(words, reference) {
  if (!words.length || !reference.length)
    return false;
  if (words.length === 1 && /^(para|pare|espera|pera|nao|cancela)$/.test(words[0]))
    return reference.length === 1 && words[0] === reference[0];
  const counts = new Uint16Array(words.length + 1);
  for (const token of reference) {
    let previous = 0;
    for (let i = 1;i <= words.length; i++) {
      const before = counts[i];
      counts[i] = words[i - 1] === token ? previous + 1 : Math.max(before, counts[i - 1]);
      previous = before;
    }
  }
  const common = counts[words.length];
  if (common === words.length)
    return true;
  const novel = words.filter((w) => !reference.includes(w));
  if (novel.some((w) => /^(nao|pera|pare|para|espera|mas|cancela|corrigindo|troca|\d+)$/.test(w)))
    return false;
  return common >= 3 && common >= words.length * 0.75 && novel.length <= 2;
}
function hopDbfs(pcm) {
  if (!pcm.length)
    return -96;
  let sum = 0;
  for (let i = 0;i < pcm.length; i++) {
    const x = pcm[i] / 32768;
    sum += x * x;
  }
  const rms = Math.sqrt(sum / pcm.length);
  return rms <= 0.00001 ? -96 : Math.max(-96, 20 * Math.log10(rms));
}
function doubleTalkDetector(opts) {
  const minSpeechDb = opts?.minSpeechDb ?? -46;
  const echoMarginDb = opts?.echoMarginDb ?? 7;
  const confirmHops = opts?.confirmHops ?? 3;
  const tailMs = opts?.tailMs ?? 200;
  const dbToPower = (db) => Math.pow(10, db / 10);
  const powerToDb = (p) => p <= 0.000000001 ? -90 : 10 * Math.log10(p);
  let residualEchoFloorDb = -62;
  let stationaryNoisePower = 0;
  let echoCouplingRatio = 0;
  let lowRefPower = 0;
  let lowResPower = 0;
  let echoFloorSeeded = false;
  let lastRenderMs = -1e9;
  let streak = 0;
  let bargeInLatched = false;
  return {
    reset() {
      residualEchoFloorDb = -62;
      stationaryNoisePower = 0;
      echoCouplingRatio = 0;
      lowRefPower = 0;
      lowResPower = 0;
      echoFloorSeeded = false;
      lastRenderMs = -1e9;
      streak = 0;
      bargeInLatched = false;
    },
    step(input) {
      const residualDb = hopDbfs(input.residual);
      const refDb = hopDbfs(input.rendered);
      const resPower = dbToPower(residualDb);
      const refPower = refDb > -65 ? dbToPower(refDb) : 0;
      if (refDb > -65) {
        lastRenderMs = input.nowMs;
      } else if (input.nowMs - lastRenderMs >= tailMs) {
        residualEchoFloorDb = -62;
        echoCouplingRatio = 0;
        lowRefPower = 0;
        lowResPower = 0;
        echoFloorSeeded = false;
      }
      if (!input.playbackActive) {
        streak = 0;
        bargeInLatched = false;
        echoFloorSeeded = false;
        echoCouplingRatio = 0;
        lowRefPower = 0;
        lowResPower = 0;
        if (residualDb < -46) {
          stationaryNoisePower = stationaryNoisePower === 0 ? resPower : stationaryNoisePower * 0.85 + resPower * 0.15;
        }
        const vadTriggerSource = residualDb >= -46 ? "near_end" : "silence";
        return {
          suppressed: false,
          bargeIn: false,
          vadTriggerSource,
          residualDb,
          echoEstimateDb: residualEchoFloorDb
        };
      }
      const rho = input.estimate?.correlation ?? 0;
      if (!echoFloorSeeded && !!input.estimate?.suppressed && rho >= 0.92 && refPower > 0) {
        residualEchoFloorDb = Math.max(-72, Math.min(-24, residualDb));
        lowRefPower = refPower;
        lowResPower = resPower;
        const excessPower = Math.max(0, resPower - stationaryNoisePower);
        echoCouplingRatio = Math.max(0.0000001, Math.min(0.25, excessPower / refPower));
        echoFloorSeeded = true;
        streak = 0;
        return {
          suppressed: true,
          bargeIn: false,
          vadTriggerSource: "self_echo",
          residualDb,
          echoEstimateDb: residualEchoFloorDb
        };
      }
      const coupledPower = stationaryNoisePower + echoCouplingRatio * refPower;
      const coupledFloorDb = refPower > 0 && echoFloorSeeded ? Math.max(-72, Math.min(-20, powerToDb(coupledPower))) : -72;
      const effectiveFloorDb = Math.max(residualEchoFloorDb, coupledFloorDb);
      const thresholdDb = Math.max(minSpeechDb, effectiveFloorDb + echoMarginDb);
      const clearlyNearEnd = residualDb >= thresholdDb;
      const stronglyCorrelated = !!input.estimate?.suppressed || rho >= 0.72;
      if (stronglyCorrelated && !clearlyNearEnd) {
        if (residualDb > -88 && !!input.estimate?.suppressed && rho >= 0.92) {
          const closeToFloor = residualDb <= effectiveFloorDb + 2.5;
          if (residualDb <= residualEchoFloorDb || closeToFloor) {
            const alpha = residualDb > residualEchoFloorDb ? 0.25 : 0.03;
            residualEchoFloorDb = Math.max(-72, Math.min(-24, residualEchoFloorDb * (1 - alpha) + residualDb * alpha));
          }
          if (refPower > 0) {
            if (lowRefPower === 0 || refPower <= lowRefPower * 1.15) {
              lowRefPower = lowRefPower === 0 ? refPower : lowRefPower * 0.7 + refPower * 0.3;
              lowResPower = lowResPower === 0 ? resPower : lowResPower * 0.7 + resPower * 0.3;
            }
            if (lowRefPower > 0 && refPower > lowRefPower * 2) {
              const slopeRatio = Math.max(0.0000001, Math.min(0.25, Math.max(0, resPower - lowResPower) / (refPower - lowRefPower)));
              const residualStayedFlat = resPower <= lowResPower * 1.25;
              if (residualStayedFlat) {
                const inferredNoise = Math.max(0, resPower - slopeRatio * refPower);
                stationaryNoisePower = stationaryNoisePower === 0 ? inferredNoise : stationaryNoisePower * 0.4 + inferredNoise * 0.6;
                echoCouplingRatio = Math.max(0.0000001, Math.min(0.25, echoCouplingRatio * 0.25 + slopeRatio * 0.75));
              } else if (slopeRatio <= echoCouplingRatio || closeToFloor) {
                const sAlpha = slopeRatio > echoCouplingRatio ? 0.35 : 0.22;
                echoCouplingRatio = Math.max(0.0000001, Math.min(0.25, echoCouplingRatio * (1 - sAlpha) + slopeRatio * sAlpha));
              }
            } else {
              const excessPower = Math.max(0, resPower - stationaryNoisePower);
              const curRatio = Math.max(0.0000001, Math.min(0.25, excessPower / refPower));
              if (curRatio <= echoCouplingRatio || closeToFloor) {
                const cAlpha = curRatio > echoCouplingRatio ? 0.25 : 0.03;
                echoCouplingRatio = Math.max(0.0000001, Math.min(0.25, echoCouplingRatio * (1 - cAlpha) + curRatio * cAlpha));
              }
            }
          }
          echoFloorSeeded = true;
        }
        streak = 0;
        return {
          suppressed: true,
          bargeIn: false,
          vadTriggerSource: "self_echo",
          residualDb,
          echoEstimateDb: effectiveFloorDb
        };
      }
      if (clearlyNearEnd) {
        streak++;
        if (!bargeInLatched && streak >= confirmHops) {
          bargeInLatched = true;
          return {
            suppressed: false,
            bargeIn: true,
            vadTriggerSource: "near_end",
            residualDb,
            echoEstimateDb: residualEchoFloorDb
          };
        }
        return {
          suppressed: !bargeInLatched,
          bargeIn: false,
          vadTriggerSource: "near_end",
          residualDb,
          echoEstimateDb: residualEchoFloorDb
        };
      }
      if (residualDb > -88 && residualDb < minSpeechDb) {
        residualEchoFloorDb = Math.max(-72, residualEchoFloorDb * 0.9 + residualDb * 0.1);
      }
      streak = 0;
      const isEcho = refDb > -65 || !!input.estimate?.removed;
      return {
        suppressed: true,
        bargeIn: false,
        vadTriggerSource: isEcho ? "self_echo" : "silence",
        residualDb,
        echoEstimateDb: residualEchoFloorDb
      };
    }
  };
}
function feedbackFence() {
  const cues = [];
  return {
    schedule(cue) {
      cues.push(cue);
      if (cues.length > 32)
        cues.shift();
    },
    onset(time) {
      const near = cues.some((c) => c.start <= time && c.end > c.start && c.end + 1.2 >= time);
      const overlap = cues.some((c) => c.start <= time && c.end > c.start && c.end + 0.25 > time);
      return { time, near, overlap };
    },
    assess(onset, until, text, _final, _lastVoice = onset.time, bargeInConfirmed = false) {
      const speech = tokens(text);
      if (!speech.length)
        return "empty";
      if (bargeInConfirmed)
        return "caller";
      if (speech.length === 1 && /^(para|pare|cancela|espera|pera)$/.test(speech[0])) {
        const same = cues.some((c) => c.start <= onset.time && c.end + 1.2 >= onset.time && tokens(c.text).join(" ") === speech[0]);
        return same ? "playback" : "caller";
      }
      if (onset.near && (onset.overlap || speech.length > 1)) {
        const rendered = cues.filter((c) => c.start <= until && c.end > c.start && c.end + 1.2 >= onset.time);
        const same = (key) => matchesPlayback(speech, tokens(rendered.map((c) => c[key] || c.text).join(" ")));
        if (same("text") || same("recognized"))
          return "playback";
      }
      return "caller";
    }
  };
}

// ../alex/apps/web/src/lib/liveVoice.ts
var rate = 24000;

class AudioSequence {
  next = 0;
  total = 0;
  accept(seq, samples) {
    if (seq !== this.next || !Number.isInteger(samples) || samples < 1 || samples > 2400) {
      throw new Error("Audio gap");
    }
    this.total += samples;
    this.next++;
  }
  finish(samples) {
    if (!this.total || samples !== this.total)
      throw new Error("Incomplete playback");
  }
}
function reading(text) {
  const cue = text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
  if (!cue || Array.from(cue).length > 1200)
    return false;
  if (cue.startsWith("[") && cue.endsWith("]"))
    return false;
  if (cue.split(`
`).filter((line) => line.includes(" | ")).length >= 2)
    return false;
  return !/[`{}]|https?:\/\/|^\s*\||\[[^\]]+\]\(/m.test(cue);
}
function rms(pcm) {
  let power = 0;
  for (const sample of pcm)
    power += sample * sample;
  return Math.min(1, Math.sqrt(power / pcm.length) / 8192);
}

class LiveVoice {
  hooks;
  offline;
  session = crypto.randomUUID();
  ws;
  ctx;
  mic;
  work;
  bus;
  sources = new Set;
  guard = speakerGuard();
  doubleTalk = doubleTalkDetector();
  fence = feedbackFence();
  bargeInSample = null;
  studioStarted = false;
  pending = [];
  active;
  v2Cues = new Map;
  v2Queue = [];
  mode;
  replyId;
  completed = [];
  device = {};
  spans = [];
  get hasPending() {
    return !!this.active;
  }
  get completedPrefix() {
    return this.completed.join("").trim();
  }
  beginReply(id) {
    this.replyId = id;
    this.completed = [];
  }
  timer = 0;
  cueId = 0;
  epoch = 0;
  nextAt = 0;
  playbackTailUntil = 0;
  closed = false;
  muted = false;
  pendingInstructions = null;
  offset = 0;
  origin = 0;
  lastEnd = 0;
  captures = [];
  review = false;
  captured = 0;
  local;
  level = 0;
  echo = true;
  constructor(hooks, offline = false, options) {
    this.hooks = hooks;
    this.offline = offline;
    this.mode = options?.mode ?? "studio.audio.v1";
    if (offline) {
      this.local = true;
      hooks.ready(true);
      return;
    }
    const url = new URL("/v1/live", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      const session = {
        mode: this.mode,
        sample_rate: rate,
        input_sample_rate: rate
      };
      if (this.mode === "studio.voice.v2") {
        if (options?.instructions?.trim())
          session.instructions = options.instructions.trim();
        if (options?.history?.length)
          session.history = options.history.slice(-16);
      }
      this.send({ type: "session.update", session });
    };
    this.ws.onmessage = ({ data }) => {
      if (this.closed)
        return;
      try {
        this.receive(JSON.parse(data));
      } catch {
        this.fail("The sound broke off. Press the button to start again.");
      }
    };
    this.ws.onclose = this.ws.onerror = () => this.fail(this.local === undefined ? "Talking does not start right now. The microphone still writes what you say." : "The connection broke off. Press the button to start again.");
    this.timeout(25000);
  }
  updateInstructions(instructions) {
    if (this.offline || this.closed || this.mode !== "studio.voice.v2")
      return;
    const trimmed = instructions?.trim();
    if (!trimmed)
      return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.studioStarted) {
      this.pendingInstructions = trimmed;
      return;
    }
    this.pendingInstructions = null;
    this.send({ type: "session.instructions", instructions: trimmed });
  }
  sendUtterance(text, candidateId) {
    if (this.offline || this.closed || this.mode !== "studio.voice.v2")
      return;
    const trimmed = text.trim();
    if (!trimmed)
      return;
    const epoch = this.epoch;
    this.clear();
    const payload = { type: "voice.utterance", text: trimmed, epoch };
    if (candidateId) {
      payload.candidate_id = candidateId;
      payload.utterance_id = candidateId;
    } else {
      payload.utterance_id = crypto.randomUUID();
    }
    this.send(payload);
    this.hooks.event("Fala enviada", this.captured);
  }
  timeout(ms) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.fail("The voice does not answer. Try again in a moment."), ms);
  }
  send(value) {
    if (this.closed || !this.ws)
      return;
    if (this.ws.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > 128000) {
      this.fail("Your connection is too slow for talking right now. The microphone still writes what you say.");
      return;
    }
    this.ws.send(JSON.stringify(value));
  }
  async start(allowRemote, review) {
    if (this.closed || this.ctx || this.local === undefined || !this.local && !allowRemote)
      return;
    try {
      this.review = review;
      const ctx = this.ctx = new AudioContext({ sampleRate: rate, latencyHint: "interactive" });
      await ctx.resume();
      if (ctx.state !== "running" || ctx.sampleRate !== rate)
        throw new Error;
      await ctx.audioWorklet.addModule("/voice-capture.js");
      if (this.closed)
        return;
      const useBrowserAec = !review;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: useBrowserAec,
          noiseSuppression: useBrowserAec,
          autoGainControl: useBrowserAec
        }
      });
      if (this.closed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.mic = stream;
      const track = stream.getAudioTracks()[0];
      const settings = track.getSettings();
      this.device = {
        echoCancellation: settings.echoCancellation ?? null,
        autoGainControl: settings.autoGainControl ?? null,
        noiseSuppression: settings.noiseSuppression ?? null
      };
      track.onended = () => this.fail("Another app or a call took the microphone. Press the button to go on.");
      ctx.onstatechange = () => {
        if (ctx.state !== "running")
          this.fail("Another app or a call took the sound. Press the button to go on.");
      };
      const tap = this.work = new AudioWorkletNode(ctx, "alex-voice-capture", {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [1]
      });
      tap.onprocessorerror = () => this.fail("The microphone stopped. Press the button to start again.");
      const bus = this.bus = ctx.createGain();
      bus.connect(ctx.destination);
      bus.connect(tap, 0, 1);
      ctx.createMediaStreamSource(stream).connect(tap, 0, 0);
      tap.port.onmessage = (e) => this.hop(e.data);
      if (this.offline) {
        this.receive({ type: "studio.started" });
        return;
      }
      this.send({ type: "studio.start", allow_remote: allowRemote });
      this.timeout(15000);
    } catch (error) {
      this.fail(null, error);
    }
  }
  hop({ mic, ref, end }) {
    if (this.closed || this.muted)
      return;
    if (mic.length !== 400 || ref.length !== 400) {
      if (this.review)
        this.fail("The sound had a gap. Press the button to start again.");
      return;
    }
    if (this.lastEnd && end !== this.lastEnd + 400) {
      if (this.review) {
        this.fail("The sound had a gap. Press the button to start again.");
        return;
      }
      this.guard = speakerGuard();
      this.doubleTalk.reset();
      this.bargeInSample = null;
      this.lastEnd = end;
      if (!this.offline) {
        this.offset = 0;
        this.origin = (end - 400) / rate;
        this.send({ type: "input_audio.resync" });
      } else {
        this.origin = (end - 400) / rate - this.captured / rate;
      }
      this.hooks.event("Ressincronizado", this.captured);
    } else {
      if (!this.lastEnd) {
        this.origin = (end - 400) / rate - (this.offline ? this.captured : this.offset) / rate;
      }
      this.lastEnd = end;
    }
    const residual = mic.slice();
    const estimate = this.guard(residual, ref);
    const routed = this.echo ? residual : mic;
    this.level = rms(this.sources.size ? ref : routed);
    if (this.review) {
      this.captures.push({ mic, routed, played: ref, echo: this.echo });
      if (this.captures.length > 60 * 30)
        this.captures.shift();
      while (this.spans.length && this.spans[0].end <= this.captured + 400 - 30 * rate)
        this.spans.shift();
    }
    const now = this.ctx?.currentTime ?? 0;
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const playbackActive = this.sources.size > 0 || this.mode === "studio.voice.v2" && !this.review && now < this.playbackTailUntil;
    let suppressed = !!estimate?.suppressed;
    let vadTriggerSource = suppressed ? "self_echo" : "near_end";
    if (this.mode === "studio.voice.v2" && !this.review) {
      const dt = this.doubleTalk.step({
        residual: routed,
        rendered: ref,
        estimate,
        playbackActive,
        nowMs
      });
      suppressed = dt.suppressed;
      vadTriggerSource = dt.vadTriggerSource;
      if (dt.bargeIn) {
        const detectedMs = nowMs;
        this.bargeInSample = this.offset;
        this.clear();
        const stoppedMs = typeof performance !== "undefined" ? performance.now() : Date.now();
        const canNotifyServer = this.offline || !this.ws || this.studioStarted && this.ws.readyState === WebSocket.OPEN;
        if (canNotifyServer) {
          this.epoch++;
          if (!this.offline) {
            this.send({
              type: "response.cancel",
              reset_input: false,
              cancel_brain: false,
              barge_in: true,
              barge_in_detected_ms: Math.round(detectedMs),
              local_audio_stopped_ms: Math.round(stoppedMs),
              vad_trigger_source: "near_end"
            });
          }
        }
        this.hooks.playback(null);
        this.hooks.event("Interrupção por voz", this.captured);
        this.hooks.tap?.({
          type: "voice.tap.barge_in_local",
          epoch: this.epoch,
          barge_in_detected_ms: Math.round(detectedMs),
          local_audio_stopped_ms: Math.round(stoppedMs),
          vad_trigger_source: "near_end"
        });
      }
    }
    this.captured += 400;
    if (!this.offline)
      this.send({
        type: "input_audio.append",
        offset: this.offset,
        overlap: playbackActive,
        suppressed,
        vad_trigger_source: vadTriggerSource,
        audio: btoa(String.fromCharCode(...new Uint8Array(routed.buffer)))
      });
    this.offset += 400;
    if (this.offset % rate === 0)
      this.hooks.event(estimate?.removed && this.echo ? "Eco subtraído" : "Microfone", this.captured);
  }
  receive(event) {
    if (typeof event.type === "string" && event.type.startsWith("voice.tap.")) {
      this.hooks.tap?.(event);
      return;
    }
    if (event.type === "studio.ready" && event.sample_rate === rate && typeof event.local === "boolean") {
      window.clearTimeout(this.timer);
      this.local = event.local;
      this.hooks.ready(event.local);
    } else if (event.type === "studio.started") {
      this.studioStarted = true;
      if (this.pendingInstructions && !this.offline && this.ws && this.ws.readyState === WebSocket.OPEN) {
        const nextInst = this.pendingInstructions;
        this.pendingInstructions = null;
        this.send({ type: "session.instructions", instructions: nextInst });
      }
      if (this.mic) {
        window.clearTimeout(this.timer);
        this.work.connect(this.ctx.destination);
        this.hooks.started(this.mic.getAudioTracks()[0].getSettings());
      }
    } else if (event.type === "output_audio.cleared") {
      if (typeof event.epoch === "number" && event.epoch > this.epoch) {
        this.epoch = event.epoch;
        this.clear();
        this.hooks.playback(null);
      }
      return;
    } else if (event.type === "brain.started") {
      this.hooks.brainStarted?.(String(event.job_id ?? ""), String(event.prompt ?? ""));
    } else if (event.type === "brain.tool") {
      const status = event.status === "done" ? "done" : event.status === "error" ? "error" : "running";
      this.hooks.brainTool?.(String(event.job_id ?? ""), String(event.name ?? ""), status);
    } else if (event.type === "brain.delta") {
      this.hooks.brainDelta?.(String(event.job_id ?? ""), String(event.delta ?? ""));
    } else if (event.type === "brain.done") {
      this.hooks.brainDone?.(String(event.job_id ?? ""), String(event.status ?? "completed"), String(event.content ?? ""), typeof event.error === "string" ? event.error : null);
    } else if (event.epoch !== undefined && event.epoch !== this.epoch) {
      return;
    } else if (event.type === "voice.mouth.reply" || event.type === "voice.mouth.ack") {
      const text = typeof event.text === "string" ? event.text.trim() : "";
      if (text) {
        this.hooks.mouthReply?.(text, {
          expression: typeof event.expression === "string" ? event.expression : null,
          jobId: typeof event.job_id === "string" ? event.job_id : null,
          ack: event.type === "voice.mouth.ack"
        });
      }
    } else if (event.type === "voice.mouth.silence") {
      this.hooks.mouthSilence?.();
    } else if (event.type === "turn.start" && this.mode === "studio.voice.v2") {
      const id = Number(event.turn_id);
      const text = typeof event.text === "string" ? event.text : "";
      if (!Number.isInteger(id) || id <= 0)
        return;
      const cue = { id, text, seq: new AudioSequence, done: false, pendingSources: 0 };
      this.v2Cues.set(id, cue);
      this.v2Queue.push(cue);
      if (!this.active) {
        this.active = cue;
      }
      clearTimeout(this.timer);
    } else if (event.type === "error") {
      if (this.mode === "studio.voice.v2" && (event.code === "asr_failed" || event.code === "mouth_failed" || event.code === "tts_failed")) {
        this.clear();
        this.hooks.playback(null);
        this.hooks.turnFailed?.(event.code);
        return;
      }
      this.fail(event.code === "audio_unconfigured" ? "Talking is not set up in this Void." : "The voice stopped. Press the button to start again.");
    } else if (event.type === "input_transcript.added" && !this.muted) {
      if (typeof event.text !== "string" || !event.text.trim())
        return;
      if (event.overlap && /^(uhum|aham|hum|hmm+)[.!… ]*$/i.test(event.text.trim())) {
        this.hooks.event("Acompanhamento", this.captured);
        return;
      }
      const onset = this.fence.onset(this.origin + Number(event.s_start) / rate + 0.25);
      const until = this.origin + Number(event.s_end) / rate;
      const sStart = Number(event.s_start);
      const sEnd = Number(event.s_end);
      const bargeInConfirmed = this.bargeInSample !== null && Number.isFinite(sStart) && Number.isFinite(sEnd) && sStart <= this.bargeInSample && this.bargeInSample < sEnd;
      const verdict = this.fence.assess(onset, until, event.text, true, until - 0.56, bargeInConfirmed);
      if (bargeInConfirmed)
        this.bargeInSample = null;
      if (verdict !== "caller") {
        this.hooks.event("Retorno ignorado", this.captured);
        return;
      }
      this.hooks.event("Transcrição", this.captured);
      if (this.mode === "studio.voice.v2") {
        const candidateId = typeof event.candidate_id === "string" ? event.candidate_id : undefined;
        if (this.active || this.sources.size > 0) {
          this.clear();
          this.hooks.playback(null);
        }
        this.hooks.words(event.text);
        this.sendUtterance(event.text, candidateId);
      } else {
        this.hooks.words(event.text);
      }
    } else if (event.type === "output_audio.delta" || event.type === "turn.done") {
      const cueId = Number(event.turn_id);
      const active = this.mode === "studio.voice.v2" ? this.v2Cues.get(cueId) : this.active;
      if (!active || cueId !== active.id || event.epoch !== this.epoch)
        return;
      if (event.type === "turn.done") {
        active.seq.finish(Number(event.samples));
        active.done = true;
        clearTimeout(this.timer);
        if (this.mode === "studio.voice.v2") {
          this.completed.push(active.text);
          if (!active.pendingSources) {
            this.finishV2Cue(active);
          }
        } else if (!this.sources.size) {
          this.advance();
        }
      } else {
        if (event.sample_rate !== rate || typeof event.audio !== "string" || active.done)
          throw new Error;
        const bytes = Uint8Array.from(atob(event.audio), (c) => c.charCodeAt(0));
        const pcm = new Int16Array(bytes.buffer);
        const seqNum = Number(event.seq);
        active.seq.accept(seqNum, pcm.length);
        this.schedule(active, pcm, seqNum === 0);
      }
    }
  }
  schedule(active, pcm, isFirstChunk = false) {
    const ctx = this.ctx;
    if (ctx.state !== "running")
      throw new Error("Audio suspended");
    const buffer = ctx.createBuffer(1, pcm.length, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0;i < pcm.length; i++)
      data[i] = pcm[i] / 32768;
    if (this.mode === "studio.voice.v2" && isFirstChunk && pcm.length >= 64) {
      const fade = Math.min(144, Math.floor(pcm.length / 4));
      for (let i = 0;i < fade; i++) {
        data[i] *= 0.5 * (1 - Math.cos(Math.PI * i / fade));
      }
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.bus);
    const leadIn = this.mode === "studio.voice.v2" && !this.sources.size ? 0.045 : 0.016;
    const start = Math.max(this.nextAt, ctx.currentTime + leadIn);
    this.nextAt = start + buffer.duration;
    if (this.mode === "studio.voice.v2" && !this.review) {
      this.playbackTailUntil = Math.max(this.playbackTailUntil, this.nextAt + 0.3);
    }
    if (!active.cue) {
      active.cue = { text: active.text, start, end: this.nextAt };
      this.fence.schedule(active.cue);
      if (this.mode !== "studio.voice.v2" || this.active === active) {
        this.hooks.playback(active.text);
      }
      this.hooks.event("Saída agendada", this.captured);
    }
    active.cue.end = this.nextAt;
    if (this.review && this.replyId && this.lastEnd) {
      const from = this.captured + Math.round(start * rate) - this.lastEnd;
      const prior = this.spans.at(-1);
      if (prior && prior.cue === active && prior.end === from)
        prior.end += pcm.length;
      else
        this.spans.push({
          turn: this.replyId,
          cue: active,
          epoch: this.epoch,
          start: from,
          end: from + pcm.length,
          complete: false
        });
    }
    if (this.mode === "studio.voice.v2") {
      active.pendingSources = (active.pendingSources ?? 0) + 1;
    }
    this.sources.add(source);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
      if (this.mode === "studio.voice.v2") {
        active.pendingSources = Math.max(0, (active.pendingSources ?? 1) - 1);
        if (active.done && active.pendingSources === 0) {
          this.finishV2Cue(active);
        }
      } else if (this.active === active && active.done && !this.sources.size) {
        this.advance();
      }
    };
    source.start(start);
  }
  finishV2Cue(cue) {
    this.v2Cues.delete(cue.id);
    const idx = this.v2Queue.indexOf(cue);
    if (idx !== -1)
      this.v2Queue.splice(idx, 1);
    if (this.active === cue) {
      const next = this.v2Queue[0];
      this.active = next;
      this.hooks.playback(next?.cue ? next.text : null);
    }
  }
  checkEcho() {
    if (!this.offline || this.muted || this.active || this.closed || !this.captures.length)
      return;
    const recent = this.captures.slice(-5 * 60);
    const pcm = new Int16Array(recent.length * 400);
    recent.forEach((hop, i) => pcm.set(hop.mic, i * 400));
    this.beginReply("check-" + (this.cueId + 1));
    const active = { text: "Sua gravação", id: ++this.cueId, seq: new AudioSequence, done: true };
    this.active = active;
    try {
      this.schedule(active, pcm);
    } catch {
      this.fail("The sound broke off. Press the button to start again.");
    }
  }
  say(text) {
    if (this.offline || !reading(text) || this.closed || this.muted)
      return;
    this.pending.push(text);
    if (!this.active)
      this.advance();
  }
  advance() {
    if (this.active?.done) {
      this.completed.push(this.active.text);
      for (const span of this.spans)
        if (span.cue === this.active)
          span.complete = true;
    }
    const text = this.pending.shift();
    if (!text) {
      this.active = undefined;
      this.hooks.playback(null);
      return;
    }
    this.active = { text, id: ++this.cueId, seq: new AudioSequence, done: false };
    this.timeout(30000);
    this.send({ type: "studio.speak", turn_id: this.cueId, epoch: this.epoch, text });
  }
  clear() {
    clearTimeout(this.timer);
    if (this.active?.cue && this.ctx)
      this.active.cue.end = Math.min(this.active.cue.end, this.ctx.currentTime);
    if (this.ctx && this.lastEnd) {
      const stop = this.captured + Math.floor(this.ctx.currentTime * rate) - this.lastEnd;
      for (const span of this.spans)
        if (span.cue === this.active)
          span.end = Math.min(span.end, stop);
    }
    this.active = undefined;
    this.v2Cues.clear();
    this.v2Queue = [];
    this.pending = [];
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
    this.nextAt = this.playbackTailUntil = this.level = 0;
  }
  cancel(reset = false, cancelBrain = false, jobId) {
    if (!this.active && !this.sources.size && !this.playbackTailUntil && !reset && !cancelBrain)
      return;
    if (cancelBrain) {
      if (!jobId)
        return;
      if (!this.offline && (!this.ws || this.studioStarted && this.ws.readyState === WebSocket.OPEN)) {
        this.send({
          type: "response.cancel",
          reset_input: reset,
          cancel_brain: true,
          job_id: jobId
        });
      }
      this.hooks.event("Parada solicitada", this.captured);
      return;
    }
    this.clear();
    if (reset) {
      this.offset = this.lastEnd = 0;
      this.bargeInSample = null;
    }
    const canNotifyServer = this.offline || !this.ws || this.studioStarted && this.ws.readyState === WebSocket.OPEN;
    if (canNotifyServer) {
      this.epoch++;
      if (!this.offline) {
        this.send({
          type: "response.cancel",
          reset_input: reset,
          cancel_brain: false
        });
      }
    }
    this.hooks.playback(null);
    this.hooks.event("Interrupção", this.captured);
  }
  mute(muted) {
    this.muted = muted;
    this.lastEnd = 0;
    this.doubleTalk.reset();
    this.mic?.getTracks().forEach((track) => {
      track.enabled = !muted;
    });
    const tsMs = Date.now();
    this.hooks.tap?.({ type: "voice.tap.mute_state", muted, ts_ms: tsMs });
    if (muted) {
      this.cancel(true, false);
      this.spans = [];
      this.captures = [];
    } else if (!this.offline && this.mode === "studio.voice.v2" && (!this.ws || this.studioStarted && this.ws.readyState === WebSocket.OPEN)) {
      this.offset = 0;
      this.send({ type: "input_audio.resync" });
    }
    if (!this.offline && this.mode === "studio.voice.v2" && this.ws?.readyState === WebSocket.OPEN) {
      this.send({ type: "voice.mute_state", muted, ts_ms: tsMs });
    }
  }
  canReplay(turn) {
    const start = this.captured - this.captures.length * 400;
    return this.review && this.spans.some((s) => s.turn === turn && s.end > start && s.start < this.captured);
  }
  window() {
    if (!this.captures.length)
      return null;
    const size = this.captures.length * 400;
    const track = (key) => {
      const samples = new Int16Array(size);
      this.captures.forEach((hop, i) => samples.set(hop[key], i * 400));
      return samples;
    };
    const start = this.captured - size;
    const filters = [];
    this.captures.forEach((hop, i) => {
      if (hop.echo !== filters.at(-1)?.echo)
        filters.push({ sample: start + i * 400, echo: hop.echo });
    });
    const cues = this.spans.map((span) => ({
      turn_id: span.turn,
      cue_id: span.cue.id,
      epoch: span.epoch,
      from_s: Math.max(start, span.start),
      to_s: Math.min(this.captured, span.end),
      status: span.complete && span.start >= start && span.end <= this.captured ? "complete" : "partial"
    })).filter((c) => c.to_s > c.from_s);
    return {
      session: this.session,
      mode: this.offline ? "local_check" : "live",
      take: crypto.randomUUID(),
      device: this.device,
      filters,
      cues,
      start,
      end: this.captured,
      mic: track("mic"),
      routed: track("routed"),
      played: track("played")
    };
  }
  fail(message, cause) {
    if (this.closed)
      return;
    this.hooks.failure(message, cause);
    this.close();
  }
  close() {
    if (this.closed)
      return;
    this.closed = true;
    this.clear();
    this.doubleTalk.reset();
    this.work?.disconnect();
    this.work?.port.close();
    this.mic?.getTracks().forEach((track) => track.stop());
    this.ctx?.close();
    if (this.ws) {
      const ws = this.ws;
      this.ws = undefined;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.CONNECTING) {
        ws.onopen = () => {
          try {
            ws.close();
          } catch {}
        };
      } else {
        ws.onopen = null;
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.close();
          } catch {}
        }
      }
    }
    this.spans = [];
    this.captures = [];
  }
}
export {
  AudioSequence,
  LiveVoice,
  reading
};
