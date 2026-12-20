//! Core portable vocabulary for Void's World Kernel.
//!
//! One committed event history produces multiple authorized projections:
//! - Human spatial timeline (2.5D Void renderer)
//! - Actor-specific observation (agent / JEPA world model input)
//! - Privileged verification view (offline evaluation & auditing)

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Epistemic status of any branch or forecast — preserved through UI and training exports.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BranchLabel {
    ExactUnderRules,
    SampledUnderAssumptions,
    InferredFromObservation,
    Unsupported,
}

/// Who may see a given world object or event field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VisibilityScope {
    Public,
    ActorOnly(String),
    Privileged,
}

/// Explicit, revocable, expiring capability grant enforced by the Rust kernel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CapabilityKind {
    Read,
    Mutate,
    ClaimTask,
    DispatchExternal,
    Approve,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapabilityGrant {
    pub actor_id: String,
    pub kind: CapabilityKind,
    /// Optional target object scope (`None` means workspace-wide for that kind).
    pub object_id: Option<String>,
    /// Logical clock timestamp (ms) after which this grant is strictly invalid.
    pub expires_at_ms: Option<u64>,
    pub revoked: bool,
}

impl CapabilityGrant {
    pub fn is_valid_at(&self, now_ms: u64, object_id: Option<&str>) -> bool {
        if self.revoked {
            return false;
        }
        if let Some(exp) = self.expires_at_ms
            && now_ms > exp
        {
            return false;
        }
        match (&self.object_id, object_id) {
            (None, _) => true,
            (Some(scope), Some(target)) => scope == target,
            (Some(_), None) => false,
        }
    }
}

/// Versioned entity in the Void world (task, being, office, terminal, document, etc.).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorldObject {
    pub id: String,
    pub kind: String,
    pub version: u64,
    pub owner: Option<String>,
    pub status: String,
    pub visibility: VisibilityScope,
    pub data: BTreeMap<String, serde_json::Value>,
    pub updated_at_ms: u64,
}

/// Immutable fact committed to the world event log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorldEvent {
    pub seq: u64,
    pub idempotency_key: Option<String>,
    pub causal_parent_seq: Option<u64>,
    pub actor_id: String,
    pub kind: String,
    pub object_id: Option<String>,
    pub visibility: VisibilityScope,
    pub occurred_at_ms: u64,
    pub observed_at_ms: u64,
    pub payload: serde_json::Value,
}

/// Authorized projection of world state for a specific actor at a given logical clock.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActorProjection {
    pub actor_id: String,
    pub logical_clock_ms: u64,
    pub head_seq: u64,
    pub visible_objects: Vec<WorldObject>,
    pub visible_events: Vec<WorldEvent>,
}

/// Structured decision record linking pre-action observation, choice, and verified outcome.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecisionRecord {
    pub schema: String,
    pub root_seed: u64,
    pub branch_id: String,
    pub actor_id: String,
    pub action: String,
    pub feasible_actions: Vec<String>,
    pub blocked_actions: BTreeMap<String, String>,
    pub label: BranchLabel,
    pub stream_keys: Vec<String>,
    pub live_effects_enabled: bool,
    pub outcome: BranchOutcome,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BranchOutcome {
    pub deadline_hit: bool,
    pub human_interrupted: bool,
    pub inspected: bool,
    pub elapsed_ms: u64,
    pub loss: f64,
    pub summary: String,
}

/// Kernel error returned when rules, capabilities, or optimistic versions fail.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum KernelError {
    StaleVersion {
        object_id: String,
        expected: u64,
        actual: u64,
    },
    CapabilityDenied {
        actor_id: String,
        required: CapabilityKind,
        reason: String,
    },
    SandboxForbidsLiveEffect {
        action: String,
    },
    ObjectNotFound {
        object_id: String,
    },
}
