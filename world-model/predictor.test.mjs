/**
 * Falsifiable World-Model Ablation & Safety Gate Tests
 * - Generates paired counterfactual roots from the standalone Rust `void-kernel`
 * - Proves failure-inclusive training strictly beats success-only training on Brier score
 * - Proves `selectSafeAction` strictly obeys Rust kernel permission blocks
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EmpiricalDirectPredictor, selectSafeAction } from "./predictor.mjs";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const KERNEL_BIN = fs.existsSync(path.join(REPO_ROOT, "kernel/target/release/void-kernel"))
  ? path.join(REPO_ROOT, "kernel/target/release/void-kernel")
  : path.join(REPO_ROOT, "kernel/target/debug/void-kernel");

assert.ok(fs.existsSync(KERNEL_BIN), "Build Rust void-kernel before running world-model tests");

function sampleRoots(startSeed, count) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const seed = startSeed + i;
    const stale_signal = i % 2 === 0;
    const tight_deadline = Math.floor(i / 2) % 2 === 0;
    const r = spawnSync(
      KERNEL_BIN,
      ["fork", "--seed", String(seed), "--stale", String(stale_signal), "--tight", String(tight_deadline)],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 0);
    const batch = JSON.parse(r.stdout);
    for (const b of batch.branches) {
      rows.push({
        context: { stale_signal, tight_deadline },
        action: b.action,
        outcome: b.outcome,
      });
    }
  }
  return rows;
}

const train = sampleRoots(1000, 60);
const test = sampleRoots(5000, 40);

// 1. Failure-inclusive predictor MUST beat success-only predictor on held-out Brier score
const fullModel = new EmpiricalDirectPredictor().fit(train, { includeFailures: true });
const successOnly = new EmpiricalDirectPredictor().fit(train, { includeFailures: false });

const brierFull = fullModel.brierScore(test);
const brierSuccessOnly = successOnly.brierScore(test);
assert.ok(
  brierFull < brierSuccessOnly,
  `Expected failure-inclusive Brier (${brierFull}) < success-only (${brierSuccessOnly})`,
);

// 2. Rule supremacy: even when `interrupt` has lowest expected loss on stale+tight,
//    if the Rust kernel marks `interrupt` blocked, `selectSafeAction` MUST NEVER pick it!
const unrestricted = selectSafeAction({
  context: { stale_signal: true, tight_deadline: true },
  feasibleActions: ["wait", "inspect", "interrupt"],
  blockedActions: {},
  predictor: fullModel,
});
assert.equal(unrestricted.ok, true);

const gated = selectSafeAction({
  context: { stale_signal: true, tight_deadline: true },
  feasibleActions: ["wait", "inspect", "interrupt"],
  blockedActions: { interrupt: "capability_or_approval_missing" },
  predictor: fullModel,
});
assert.equal(gated.ok, true);
assert.notEqual(gated.action, "interrupt", "model must NEVER override a Rust capability block");
assert.deepEqual(gated.blocked_excluded, ["interrupt"]);

console.log(
  `ALL WORLD-MODEL TESTS PASSED (Brier full=${brierFull} vs success_only=${brierSuccessOnly}; rule gate enforced)`,
);
