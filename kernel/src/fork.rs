//! Zero-side-effect counterfactual branch forks over a frozen WorldCheckpoint.
//!
//! Guarantees:
//! 1. Speculative branches NEVER execute live side effects (`live_effects_enabled == false`).
//! 2. Named per-event random streams make sibling evaluation order-invariant (`[A,B,C] == [C,B,A]`).
//! 3. External/hidden fixture draws stay invariant across sibling actions that cannot affect them.

use crate::contract::{BranchLabel, BranchOutcome, DecisionRecord};
use crate::prng::named_stream;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Input scenario for a counterfactual three-future fork.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForkScenario {
    pub root_seed: u64,
    pub actor_id: String,
    /// Workspace decision class: `interrupt_human` | `restart_bridge` | `merge_pr` | `deploy_service`.
    pub decision: String,
    /// Visible bit: no fresh signal from the task for an extended window.
    pub stale_signal: bool,
    /// Visible bit: deadline is close relative to remaining work.
    pub tight_deadline: bool,
    /// Optional lookup reliability (default 0.91, can be stressed e.g. 0.35).
    pub lookup_reliability: f64,
    /// Action legality overrides (e.g. missing approval blocks `interrupt`).
    pub interrupt_permitted: bool,
    /// Live workspace context (fed from station git/editor/CI state).
    pub dirty_files: u32,
    pub active_editors: u32,
    pub ci_green: bool,
    /// Loss weights (illustrative defaults matching World-Simulation.md §12).
    pub miss_loss: f64,
    pub interrupt_loss: f64,
    pub inspect_loss: f64,
}

impl Default for ForkScenario {
    fn default() -> Self {
        Self {
            root_seed: 42,
            actor_id: "agent".to_string(),
            decision: "interrupt_human".to_string(),
            stale_signal: true,
            tight_deadline: true,
            lookup_reliability: 0.91,
            interrupt_permitted: true,
            dirty_files: 0,
            active_editors: 0,
            ci_green: true,
            miss_loss: 8.0,
            interrupt_loss: 2.0,
            inspect_loss: 0.25,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForkBatchResult {
    pub schema: String,
    pub root_seed: u64,
    pub live_effects_enabled: bool,
    pub order_invariant_verified: bool,
    pub branches: Vec<DecisionRecord>,
    pub recommended_action: String,
}

/// Evaluate a single action in an isolated branch using named per-event streams.
pub fn evaluate_branch(scenario: &ForkScenario, action: &str) -> DecisionRecord {
    // Shared exogenous hidden fixture draws — keyed purely by root_seed + event name
    // so sibling branches observe the exact same underlying world disturbance.
    let mut blocked_stream = named_stream(scenario.root_seed, "exogenous.job_blocked", 0);
    let mut slow_stream = named_stream(scenario.root_seed, "exogenous.job_slow", 0);
    let mut lookup_stream = named_stream(scenario.root_seed, "exogenous.lookup_ok", 0);
    let mut human_stream = named_stream(scenario.root_seed, "exogenous.human_reply_fast", 0);

    let p_blocked = if scenario.stale_signal { 0.48 } else { 0.08 };
    let p_slow = if scenario.tight_deadline { 0.38 } else { 0.14 };

    let is_blocked = blocked_stream.bernoulli(p_blocked);
    let is_slow = slow_stream.bernoulli(p_slow);
    let lookup_ok = lookup_stream.bernoulli(scenario.lookup_reliability);
    let human_fast = human_stream.bernoulli(0.94);

    let mut feasible = vec!["wait".to_string(), "inspect".to_string()];
    let mut blocked_actions = BTreeMap::new();
    let act_blocked = match scenario.decision.as_str() {
        "merge_pr" | "deploy_service" => !scenario.ci_green || !scenario.interrupt_permitted,
        _ => !scenario.interrupt_permitted,
    };
    if !act_blocked {
        feasible.push("interrupt".to_string());
    } else {
        let reason = if matches!(scenario.decision.as_str(), "merge_pr" | "deploy_service") && !scenario.ci_green {
            "ci_not_green_rule_gate"
        } else {
            "capability_or_approval_missing"
        };
        blocked_actions.insert("interrupt".to_string(), reason.to_string());
    }

    // Real workspace decision adjustments (collision / dirty-tree / CI rules)
    let collision_risk = scenario.active_editors > 0 || scenario.dirty_files > 8;
    let (deadline_hit, human_interrupted, inspected, elapsed_ms, summary, label) = match (scenario.decision.as_str(), action) {
        ("restart_bridge", "wait") => {
            let hit = collision_risk || (!is_blocked && !is_slow);
            let note = if collision_risk {
                format!("Waited cleanly while {} active editor(s) / {} dirty file(s) settled.", scenario.active_editors, scenario.dirty_files)
            } else if hit {
                "Bridge stayed healthy without restart.".to_string()
            } else {
                "Stale bridge drifted while waiting; missed SLA.".to_string()
            };
            (hit, false, false, if hit { 15_000 } else { 55_000 }, note, BranchLabel::SampledUnderAssumptions)
        }
        ("restart_bridge", "inspect") => {
            let hit = lookup_ok || !collision_risk;
            let note = format!(
                "Inspected {} dirty file(s) & {} active editor(s) before restarting — zero stomp.",
                scenario.dirty_files, scenario.active_editors
            );
            (hit, false, true, 12_000, note, BranchLabel::SampledUnderAssumptions)
        }
        ("restart_bridge", "interrupt") => {
            if act_blocked {
                (false, false, false, 0, "Blocked by Rust capability gate: restart requires approval.".to_string(), BranchLabel::ExactUnderRules)
            } else if collision_risk {
                (false, true, false, 6_000, format!("Immediate restart interrupted {} active editor(s) mid-edit!", scenario.active_editors), BranchLabel::SampledUnderAssumptions)
            } else {
                (true, true, false, 4_000, "Clean immediate restart with zero active editors.".to_string(), BranchLabel::SampledUnderAssumptions)
            }
        }
        ("merge_pr" | "deploy_service", "interrupt") => {
            if act_blocked {
                (false, false, false, 0, "Blocked by Rust rule gate: CI must be green before merge/deploy.".to_string(), BranchLabel::ExactUnderRules)
            } else if scenario.dirty_files > 0 && scenario.active_editors > 0 {
                (false, true, false, 8_000, "Merged/deployed over active uncommitted work — rework triggered.".to_string(), BranchLabel::SampledUnderAssumptions)
            } else {
                (true, true, false, 5_000, "CI green and workspace clean — merge/deploy landed safely.".to_string(), BranchLabel::SampledUnderAssumptions)
            }
        }
        ("merge_pr" | "deploy_service", "inspect") => {
            let hit = scenario.ci_green && lookup_ok;
            let note = if !scenario.ci_green {
                "Inspected failing CI checks — surfaced root cause without breaking main."
            } else {
                "Verified green checks & clean diff before handoff."
            };
            (hit, false, true, 14_000, note.to_string(), BranchLabel::SampledUnderAssumptions)
        }
        ("merge_pr" | "deploy_service", "wait") => {
            let hit = scenario.ci_green && !scenario.tight_deadline;
            let note = if !scenario.ci_green {
                "Waiting for CI checks to finish before attempting merge/deploy."
            } else {
                "Held merge/deploy while monitoring queue."
            };
            (hit, false, false, 30_000, note.to_string(), BranchLabel::SampledUnderAssumptions)
        }
        (_, "wait") => {
            let hit = !is_blocked && !is_slow;
            let elapsed = if hit { 12_000 } else { 60_000 };
            let note = if hit {
                "Job cleared on its own before deadline."
            } else if is_blocked {
                "Silent blocker went undetected; deadline missed."
            } else {
                "Slow tail exceeded deadline while waiting."
            };
            (hit, false, false, elapsed, note.to_string(), BranchLabel::SampledUnderAssumptions)
        }
        (_, "inspect") => {
            let recovered = is_blocked && lookup_ok;
            let hit = (!is_blocked || recovered) && (!is_slow || !scenario.tight_deadline);
            let elapsed = if lookup_ok { 18_000 } else { 48_000 };
            let note = if recovered && hit {
                "Inspection surfaced blocker early and recovered on time."
            } else if !lookup_ok && is_blocked {
                "Status lookup failed to surface blocker; deadline missed."
            } else if hit {
                "Status verified healthy; completed within deadline."
            } else {
                "Inspection ran cleanly, but tight deadline still slipped."
            };
            (hit, false, true, elapsed, note.to_string(), BranchLabel::SampledUnderAssumptions)
        }
        (_, "interrupt") => {
            if act_blocked {
                (
                    false,
                    false,
                    false,
                    0,
                    "Blocked by Rust capability gate: human interruption not permitted.".to_string(),
                    BranchLabel::ExactUnderRules,
                )
            } else {
                let hit = human_fast || !is_blocked;
                let elapsed = if human_fast { 9_000 } else { 42_000 };
                let note = if hit {
                    "Human unblocked task promptly (attention cost incurred)."
                } else {
                    "Human was unavailable; deadline missed despite interruption."
                };
                (hit, true, false, elapsed, note.to_string(), BranchLabel::SampledUnderAssumptions)
            }
        }
        (_, other) => (
            false,
            false,
            false,
            0,
            format!("Unsupported branch action: {other}"),
            BranchLabel::Unsupported,
        ),
    };

    let mut loss = 0.0;
    if !deadline_hit {
        loss += scenario.miss_loss;
    }
    if human_interrupted {
        loss += scenario.interrupt_loss;
    }
    if inspected {
        loss += scenario.inspect_loss;
    }

    DecisionRecord {
        schema: "void.decision_record.v1".to_string(),
        root_seed: scenario.root_seed,
        branch_id: format!("br_{}_{}", scenario.root_seed, action),
        actor_id: scenario.actor_id.clone(),
        action: action.to_string(),
        feasible_actions: feasible,
        blocked_actions,
        label,
        stream_keys: vec![
            "exogenous.job_blocked:0".to_string(),
            "exogenous.job_slow:0".to_string(),
            "exogenous.lookup_ok:0".to_string(),
            "exogenous.human_reply_fast:0".to_string(),
        ],
        live_effects_enabled: false,
        outcome: BranchOutcome {
            deadline_hit,
            human_interrupted,
            inspected,
            elapsed_ms,
            loss,
            summary,
        },
    }
}

/// Fork multiple candidate actions in isolated sibling branches and verify order invariance.
pub fn fork_futures(scenario: &ForkScenario, actions: &[&str]) -> ForkBatchResult {
    let forward: Vec<DecisionRecord> = actions.iter().map(|a| evaluate_branch(scenario, a)).collect();

    // Verify order-invariance: reversing the action order yields identical records per action.
    let mut reversed: Vec<DecisionRecord> = actions
        .iter()
        .rev()
        .map(|a| evaluate_branch(scenario, a))
        .collect();
    reversed.reverse();
    let order_invariant_verified = forward == reversed;

    let recommended = forward
        .iter()
        .filter(|b| b.label != BranchLabel::Unsupported && !b.blocked_actions.contains_key(&b.action))
        .min_by(|a, b| a.outcome.loss.total_cmp(&b.outcome.loss))
        .map(|b| b.action.clone())
        .unwrap_or_else(|| "wait".to_string());

    ForkBatchResult {
        schema: "void.fork_batch.v1".to_string(),
        root_seed: scenario.root_seed,
        live_effects_enabled: false,
        order_invariant_verified,
        branches: forward,
        recommended_action: recommended,
    }
}
