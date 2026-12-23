//! Void Standalone Rust World Kernel (`void-kernel`).
//!
//! Responsibilities:
//! - Order accepted state transitions in a versioned event log
//! - Enforce revocable, expiring capability grants (a model score can NEVER override a rule)
//! - Detect optimistic concurrency conflicts (`StaleVersion`)
//! - Project actor-specific views without leaking hidden/privileged state
//! - Guarantee idempotent external intent recording
//! - Snapshot checkpoints and run zero-side-effect counterfactual forks

pub mod contract;
pub mod federation;
pub mod fork;
pub mod history;
pub mod ontology;
pub mod prng;
pub mod secret;
pub mod server;
pub mod store;

use contract::{
    ActorProjection, CapabilityGrant, CapabilityKind, KernelError, VisibilityScope, WorldEvent,
    WorldObject,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorldKernel {
    pub logical_clock_ms: u64,
    pub live_effects_enabled: bool,
    pub objects: BTreeMap<String, WorldObject>,
    /// The newest events. A world kept on disk has its older ones, usually all, only in its log.
    pub events: Vec<WorldEvent>,
    /// How many events came before `events`.
    #[serde(default)]
    pub events_before: u64,
    pub capabilities: Vec<CapabilityGrant>,
    pub seen_idempotency_keys: BTreeSet<String>,
}

impl Default for WorldKernel {
    fn default() -> Self {
        Self::new(true)
    }
}

impl WorldKernel {
    pub fn new(live_effects_enabled: bool) -> Self {
        Self {
            logical_clock_ms: 0,
            live_effects_enabled,
            objects: BTreeMap::new(),
            events: Vec::new(),
            events_before: 0,
            capabilities: Vec::new(),
            seen_idempotency_keys: BTreeSet::new(),
        }
    }

    /// The number of the newest event, and so of all events there have been.
    pub fn head_seq(&self) -> u64 {
        self.events_before + self.events.len() as u64
    }

    /// Create an isolated, zero-side-effect sandbox clone of the current world state.
    pub fn snapshot_sandbox(&self) -> Self {
        let mut clone = self.clone();
        clone.live_effects_enabled = false;
        clone
    }

    pub fn advance_clock(&mut self, delta_ms: u64) {
        self.logical_clock_ms = self.logical_clock_ms.saturating_add(delta_ms);
    }

    pub fn grant_capability(&mut self, grant: CapabilityGrant) {
        self.capabilities.push(grant);
    }

    pub fn check_capability(
        &self,
        actor_id: &str,
        kind: CapabilityKind,
        object_id: Option<&str>,
    ) -> Result<(), KernelError> {
        let allowed = self.capabilities.iter().any(|g| {
            g.actor_id == actor_id
                && g.kind == kind
                && g.is_valid_at(self.logical_clock_ms, object_id)
        });
        if allowed {
            Ok(())
        } else {
            Err(KernelError::CapabilityDenied {
                actor_id: actor_id.to_string(),
                required: kind,
                reason: format!(
                    "missing, revoked, or expired grant at logical_clock_ms={}",
                    self.logical_clock_ms
                ),
            })
        }
    }

    /// Insert or seed a world object directly (kernel bootstrap / fixture setup).
    pub fn seed_object(&mut self, obj: WorldObject) {
        self.objects.insert(obj.id.clone(), obj);
    }

    /// Append a committed change to the event log: what changed, and who changed it. The payload must
    /// tell all of the change: `store.rs` replays it from there, and needs to know every `kind`.
    pub fn record_event(
        &mut self,
        actor_id: &str,
        kind: &str,
        object_id: Option<&str>,
        visibility: VisibilityScope,
        payload: serde_json::Value,
    ) {
        let seq = self.head_seq() + 1;
        self.events.push(WorldEvent {
            seq,
            idempotency_key: None,
            causal_parent_seq: seq.checked_sub(1).filter(|&s| s > 0),
            actor_id: actor_id.to_string(),
            kind: kind.to_string(),
            object_id: object_id.map(String::from),
            visibility,
            occurred_at_ms: self.logical_clock_ms,
            observed_at_ms: self.logical_clock_ms,
            payload,
        });
    }

    /// Optimistic version-checked claim of a task/object by an actor.
    pub fn claim_object(
        &mut self,
        actor_id: &str,
        object_id: &str,
        expected_version: u64,
        idempotency_key: Option<String>,
    ) -> Result<WorldObject, KernelError> {
        self.check_capability(actor_id, CapabilityKind::ClaimTask, Some(object_id))?;

        if let Some(ref key) = idempotency_key
            && self.seen_idempotency_keys.contains(key)
        {
            return self
                .objects
                .get(object_id)
                .cloned()
                .ok_or_else(|| KernelError::ObjectNotFound {
                    object_id: object_id.to_string(),
                });
        }

        let obj = self
            .objects
            .get_mut(object_id)
            .ok_or_else(|| KernelError::ObjectNotFound {
                object_id: object_id.to_string(),
            })?;

        if obj.version != expected_version {
            return Err(KernelError::StaleVersion {
                object_id: object_id.to_string(),
                expected: expected_version,
                actual: obj.version,
            });
        }

        obj.version += 1;
        obj.owner = Some(actor_id.to_string());
        obj.status = "claimed".to_string();
        obj.updated_at_ms = self.logical_clock_ms;
        let updated = obj.clone();

        if let Some(ref key) = idempotency_key {
            self.seen_idempotency_keys.insert(key.clone());
        }

        let seq = self.head_seq() + 1;
        self.events.push(WorldEvent {
            seq,
            idempotency_key,
            causal_parent_seq: seq.checked_sub(1).filter(|&s| s > 0),
            actor_id: actor_id.to_string(),
            kind: "object.claimed".to_string(),
            object_id: Some(object_id.to_string()),
            visibility: updated.visibility.clone(),
            occurred_at_ms: self.logical_clock_ms,
            observed_at_ms: self.logical_clock_ms,
            payload: serde_json::json!({
                "version": updated.version,
                "owner": updated.owner,
            }),
        });

        Ok(updated)
    }

    /// Record an external side-effect intent — strictly forbidden in sandbox branches!
    pub fn dispatch_external_intent(
        &mut self,
        actor_id: &str,
        action: &str,
        idempotency_key: &str,
        payload: serde_json::Value,
    ) -> Result<WorldEvent, KernelError> {
        if !self.live_effects_enabled {
            return Err(KernelError::SandboxForbidsLiveEffect {
                action: action.to_string(),
            });
        }
        self.check_capability(actor_id, CapabilityKind::DispatchExternal, None)?;

        if self.seen_idempotency_keys.contains(idempotency_key)
            && let Some(existing) = self
                .events
                .iter()
                .find(|e| e.idempotency_key.as_deref() == Some(idempotency_key))
            {
                return Ok(existing.clone());
            }

        self.seen_idempotency_keys
            .insert(idempotency_key.to_string());
        let seq = self.head_seq() + 1;
        let ev = WorldEvent {
            seq,
            idempotency_key: Some(idempotency_key.to_string()),
            causal_parent_seq: seq.checked_sub(1).filter(|&s| s > 0),
            actor_id: actor_id.to_string(),
            kind: format!("external.{action}"),
            object_id: None,
            visibility: VisibilityScope::Public,
            occurred_at_ms: self.logical_clock_ms,
            observed_at_ms: self.logical_clock_ms,
            payload,
        };
        self.events.push(ev.clone());
        Ok(ev)
    }

    /// Mutate a hidden/privileged fact (used in negative-control tests and oracle updates).
    pub fn set_privileged_fact(&mut self, object_id: &str, key: &str, value: serde_json::Value) {
        let entry = self
            .objects
            .entry(object_id.to_string())
            .or_insert_with(|| WorldObject {
                id: object_id.to_string(),
                kind: "hidden_state".to_string(),
                version: 1,
                owner: None,
                status: "active".to_string(),
                visibility: VisibilityScope::Privileged,
                data: BTreeMap::new(),
                updated_at_ms: self.logical_clock_ms,
            });
        entry.visibility = VisibilityScope::Privileged;
        entry.version += 1;
        entry.data.insert(key.to_string(), value);
        entry.updated_at_ms = self.logical_clock_ms;
    }

    /// Project only the objects and events an actor is authorized to observe at `logical_clock_ms`.
    pub fn project_for_actor(&self, actor_id: &str) -> ActorProjection {
        let can_see = |scope: &VisibilityScope| -> bool {
            match scope {
                VisibilityScope::Public => true,
                VisibilityScope::ActorOnly(owner) => owner == actor_id,
                VisibilityScope::Privileged => false,
            }
        };

        let visible_objects = self
            .objects
            .values()
            .filter(|o| can_see(&o.visibility))
            .cloned()
            .collect();

        let visible_events = self
            .events
            .iter()
            .filter(|e| can_see(&e.visibility) && e.observed_at_ms <= self.logical_clock_ms)
            .cloned()
            .collect();

        ActorProjection {
            actor_id: actor_id.to_string(),
            logical_clock_ms: self.logical_clock_ms,
            head_seq: self.head_seq(),
            visible_objects,
            visible_events,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fork::{ForkScenario, evaluate_branch, fork_futures};

    fn sample_world() -> WorldKernel {
        let mut world = WorldKernel::new(true);
        world.logical_clock_ms = 1_000;
        world.seed_object(WorldObject {
            id: "job-17".to_string(),
            kind: "task".to_string(),
            version: 17,
            owner: None,
            status: "open".to_string(),
            visibility: VisibilityScope::Public,
            data: BTreeMap::new(),
            updated_at_ms: 900,
        });
        world.grant_capability(CapabilityGrant {
            actor_id: "agent-a".to_string(),
            kind: CapabilityKind::ClaimTask,
            object_id: Some("job-17".to_string()),
            expires_at_ms: Some(5_000),
            revoked: false,
        });
        world.grant_capability(CapabilityGrant {
            actor_id: "agent-b".to_string(),
            kind: CapabilityKind::ClaimTask,
            object_id: Some("job-17".to_string()),
            expires_at_ms: Some(5_000),
            revoked: false,
        });
        world.grant_capability(CapabilityGrant {
            actor_id: "agent-a".to_string(),
            kind: CapabilityKind::DispatchExternal,
            object_id: None,
            expires_at_ms: Some(5_000),
            revoked: false,
        });
        world
    }

    #[test]
    fn optimistic_concurrency_resolves_two_claimants_cleanly() {
        let mut world = sample_world();
        let win = world
            .claim_object("agent-a", "job-17", 17, Some("claim-1".into()))
            .expect("agent-a should win v17 -> v18");
        assert_eq!(win.version, 18);
        assert_eq!(win.owner.as_deref(), Some("agent-a"));

        let lose = world
            .claim_object("agent-b", "job-17", 17, Some("claim-2".into()))
            .expect_err("agent-b must fail stale version check");
        assert_eq!(
            lose,
            KernelError::StaleVersion {
                object_id: "job-17".to_string(),
                expected: 17,
                actual: 18,
            }
        );
    }

    #[test]
    fn negative_control_hidden_fact_does_not_leak_into_actor_view() {
        let mut world = sample_world();
        let before = world.project_for_actor("agent-a");
        world.set_privileged_fact("oracle-hidden", "true_blocker", serde_json::json!(true));
        let after = world.project_for_actor("agent-a");
        assert_eq!(before, after, "hidden privileged state must never alter actor projection");
    }

    #[test]
    fn negative_control_expired_capability_is_strictly_rejected() {
        let mut world = sample_world();
        world.advance_clock(10_000); // now 11_000 > expires_at_ms 5_000
        let err = world
            .claim_object("agent-a", "job-17", 17, None)
            .expect_err("expired capability must be rejected");
        assert!(matches!(err, KernelError::CapabilityDenied { .. }));
    }

    #[test]
    fn sandbox_branch_strictly_forbids_live_external_effects() {
        let world = sample_world();
        let mut sandbox = world.snapshot_sandbox();
        let err = sandbox
            .dispatch_external_intent("agent-a", "send_email", "key-1", serde_json::json!({}))
            .expect_err("sandbox branch must forbid external side effects");
        assert_eq!(
            err,
            KernelError::SandboxForbidsLiveEffect {
                action: "send_email".to_string(),
            }
        );
    }

    #[test]
    fn idempotent_external_dispatch_never_duplicates() {
        let mut world = sample_world();
        let first = world
            .dispatch_external_intent("agent-a", "notify", "idem-42", serde_json::json!({"ok": 1}))
            .unwrap();
        let second = world
            .dispatch_external_intent("agent-a", "notify", "idem-42", serde_json::json!({"ok": 1}))
            .unwrap();
        assert_eq!(first.seq, second.seq);
        assert_eq!(world.events.len(), 1);
    }

    #[test]
    fn counterfactual_fork_is_deterministic_and_order_invariant() {
        let scenario = ForkScenario {
            root_seed: 20261220,
            stale_signal: true,
            tight_deadline: true,
            ..ForkScenario::default()
        };
        let batch_abc = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
        let batch_cba = fork_futures(&scenario, &["interrupt", "inspect", "wait"]);

        assert!(batch_abc.order_invariant_verified);
        assert!(!batch_abc.live_effects_enabled);
        assert_eq!(batch_abc.recommended_action, batch_cba.recommended_action);

        // Same action evaluated twice from the same checkpoint is bit-identical.
        let r1 = evaluate_branch(&scenario, "inspect");
        let r2 = evaluate_branch(&scenario, "inspect");
        assert_eq!(r1, r2);
    }

    #[test]
    fn blocked_interrupt_respects_rule_gate_in_fork() {
        let scenario = ForkScenario {
            root_seed: 99,
            interrupt_permitted: false,
            ..ForkScenario::default()
        };
        let batch = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
        let intr = batch.branches.iter().find(|b| b.action == "interrupt").unwrap();
        assert_eq!(intr.label, contract::BranchLabel::ExactUnderRules);
        assert!(!intr.outcome.human_interrupted);
        assert_ne!(batch.recommended_action, "interrupt");
    }

    #[test]
    fn merge_pr_strictly_blocks_when_ci_not_green() {
        let scenario = ForkScenario {
            root_seed: 77,
            decision: "merge_pr".to_string(),
            ci_green: false,
            ..ForkScenario::default()
        };
        let batch = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
        assert!(batch.order_invariant_verified);
        let merge = batch.branches.iter().find(|b| b.action == "interrupt").unwrap();
        assert_eq!(merge.label, contract::BranchLabel::ExactUnderRules);
        assert_eq!(
            merge.blocked_actions.get("interrupt").map(|s| s.as_str()),
            Some("ci_not_green_rule_gate")
        );
        assert_ne!(batch.recommended_action, "interrupt");
    }

    #[test]
    fn restart_bridge_avoids_stomping_active_editors() {
        let scenario = ForkScenario {
            root_seed: 123,
            decision: "restart_bridge".to_string(),
            active_editors: 2,
            dirty_files: 6,
            ..ForkScenario::default()
        };
        let batch = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
        assert!(batch.order_invariant_verified);
        assert_ne!(batch.recommended_action, "interrupt");
    }
}
