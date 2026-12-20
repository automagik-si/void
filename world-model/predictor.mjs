/**
 * Void Foresight / World Model Contract
 *
 * Implements:
 * 1. `EmpiricalDirectPredictor` — calibrated add-one smoothed direct baseline (ablation E4)
 *    with failure-inclusive training and Brier score evaluation.
 * 2. `JepaForesightAdapter` — pluggable latent predictor interface (for compact ~15M JEPA /
 *    LeWorldModel checkpoints) reading the exact same actor-visible context.
 * 3. `selectSafeAction` — enforces Rust kernel rule supremacy: a model score can NEVER
 *    select a blocked or unpermitted action.
 */

export function contextKey({ stale_signal = false, tight_deadline = false } = {}) {
  return `${stale_signal ? 1 : 0}:${tight_deadline ? 1 : 0}`;
}

export class EmpiricalDirectPredictor {
  constructor({ miss_loss = 8.0, interrupt_loss = 2.0, inspect_loss = 0.25 } = {}) {
    this.weights = { miss_loss, interrupt_loss, inspect_loss };
    // key -> { hits, total }
    this.stats = new Map();
  }

  /**
   * Fit on authorized `DecisionRecord`s from `void-kernel` forks or verified outcomes.
   * Set `includeFailures = false` ONLY as a negative ablation to measure selection bias.
   */
  fit(records, { includeFailures = true } = {}) {
    for (const r of records || []) {
      const hit = Boolean(r?.outcome?.deadline_hit);
      if (!includeFailures && !hit) continue;
      const k = `${contextKey(r.context || {})}|${r.action}`;
      const cur = this.stats.get(k) || { hits: 0, total: 0 };
      cur.total += 1;
      if (hit) cur.hits += 1;
      this.stats.set(k, cur);
    }
    return this;
  }

  predictDeadlineProb(context, action) {
    const k = `${contextKey(context)}|${action}`;
    const cur = this.stats.get(k) || { hits: 0, total: 0 };
    // Add-one Laplace smoothing avoids 0/1 overconfidence on sparse slices
    return (cur.hits + 1) / (cur.total + 2);
  }

  expectedLoss(context, action) {
    const pHit = this.predictDeadlineProb(context, action);
    const miss = (1 - pHit) * this.weights.miss_loss;
    const extra =
      action === "interrupt"
        ? this.weights.interrupt_loss
        : action === "inspect"
          ? this.weights.inspect_loss
          : 0;
    return {
      action,
      p_deadline_hit: Number(pHit.toFixed(4)),
      expected_loss: Number((miss + extra).toFixed(4)),
    };
  }

  /** Mean squared probability error (lower is better). */
  brierScore(records) {
    if (!records?.length) return 0;
    let sum = 0;
    for (const r of records) {
      const y = r?.outcome?.deadline_hit ? 1 : 0;
      const p = this.predictDeadlineProb(r.context || {}, r.action);
      sum += (p - y) ** 2;
    }
    return Number((sum / records.length).toFixed(5));
  }
}

/**
 * Pluggable JEPA adapter contract: wrap any local/remote latent predictor endpoint
 * returning `{ p_deadline_hit, expected_loss, uncertainty, latent_norm }`.
 */
export class JepaForesightAdapter {
  constructor({ endpoint = null, fallback = new EmpiricalDirectPredictor() } = {}) {
    this.endpoint = endpoint;
    this.fallback = fallback;
  }

  async forecast(context, action) {
    if (!this.endpoint) {
      return {
        model: "empirical-direct-baseline",
        ...this.fallback.expectedLoss(context, action),
      };
    }
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context, action }),
    });
    if (!res.ok) throw new Error(`JEPA predictor HTTP ${res.status}`);
    const data = await res.json();
    return { model: "jepa-adapter", ...data };
  }
}

/**
 * Rule-supremacy action selector: filters out every action blocked by the Rust kernel
 * BEFORE comparing model scores, guaranteeing a predictor can never override permissions.
 */
export function selectSafeAction({
  context,
  feasibleActions = ["wait", "inspect", "interrupt"],
  blockedActions = {},
  predictor,
}) {
  const permitted = feasibleActions.filter((a) => !Object.hasOwn(blockedActions, a));
  if (!permitted.length) {
    return { ok: false, action: null, reason: "no_permitted_actions", candidates: [] };
  }
  const candidates = permitted
    .map((action) => predictor.expectedLoss(context, action))
    .sort((a, b) => a.expected_loss - b.expected_loss);

  return {
    ok: true,
    action: candidates[0].action,
    candidates,
    blocked_excluded: Object.keys(blockedActions),
  };
}
