//! World-Node Federation, Spatial Borders/Portals, and Composable Governance.
//!
//! Architectural axiom:
//! - ONE `void-kernel` process = ONE sovereign World Node.
//! - Any number of World Nodes can link spatially (stitched contiguous borders or jump portals)
//!   to form an unbounded world without a central authority.
//! - Every World Node enforces its own live `GovernanceConstitution` (Solo -> Council -> Quorum),
//!   regulating entry, building, ontology definition, scripting, and peer treaties.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeIdentity {
    pub node_id: String,
    pub name: String,
    pub endpoint: String,
    pub origin: [f64; 2],
    pub radius: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GovernanceModel {
    Solo,
    Council,
    Quorum,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryPolicy {
    Open,
    Invited,
    TrustedPeersOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuildPolicy {
    StewardsOnly,
    Members,
    Open,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TreatyLevel {
    Observer,
    Collaborator,
    Federated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkKind {
    Adjacent,
    Portal,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GovernanceConstitution {
    pub model: GovernanceModel,
    pub stewards: BTreeSet<String>,
    pub quorum_votes: usize,
    pub entry_policy: EntryPolicy,
    pub build_policy: BuildPolicy,
    pub version: u64,
}

impl GovernanceConstitution {
    pub fn default_for(owner_steward: &str) -> Self {
        let mut stewards = BTreeSet::new();
        stewards.insert(owner_steward.to_string());
        Self {
            model: GovernanceModel::Solo,
            stewards,
            quorum_votes: 1,
            entry_policy: EntryPolicy::Open,
            build_policy: BuildPolicy::Members,
            version: 1,
        }
    }

    pub fn is_steward(&self, actor_id: &str) -> bool {
        self.stewards.contains(actor_id)
    }

    pub fn can_build(&self, actor_id: &str, visitor_treaty: Option<TreatyLevel>) -> Result<(), String> {
        if self.is_steward(actor_id) {
            return Ok(());
        }
        match self.build_policy {
            BuildPolicy::Open => Ok(()),
            BuildPolicy::Members => match visitor_treaty {
                Some(TreatyLevel::Collaborator | TreatyLevel::Federated) => Ok(()),
                Some(TreatyLevel::Observer) => Err("treaty_observer_cannot_build".to_string()),
                None => Ok(()), // local node member
            },
            BuildPolicy::StewardsOnly => Err("governance_stewards_only".to_string()),
        }
    }

    pub fn can_define_ontology(
        &self,
        actor_id: &str,
        visitor_treaty: Option<TreatyLevel>,
    ) -> Result<(), String> {
        if self.is_steward(actor_id) {
            return Ok(());
        }
        match self.build_policy {
            BuildPolicy::Open => Ok(()),
            BuildPolicy::Members => match visitor_treaty {
                Some(TreatyLevel::Federated) | None => Ok(()),
                Some(_) => Err("treaty_requires_federated_for_ontology".to_string()),
            },
            BuildPolicy::StewardsOnly => Err("governance_stewards_only".to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PeerLink {
    pub peer_id: String,
    pub name: String,
    pub endpoint: String,
    pub link_kind: LinkKind,
    pub direction: String,
    pub portal_pos: [f64; 2],
    pub remote_origin: [f64; 2],
    pub treaty: TreatyLevel,
    pub linked_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VisitorRecord {
    pub actor_id: String,
    pub display_name: String,
    pub from_node: String,
    pub treaty: TreatyLevel,
    pub arrived_at_ms: u64,
    pub pos: [f64; 2],
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GovernanceProposal {
    pub id: String,
    pub title: String,
    pub proposer: String,
    pub kind: String,
    pub payload: serde_json::Value,
    pub votes_for: BTreeSet<String>,
    pub votes_against: BTreeSet<String>,
    pub status: String, // open | enacted | rejected
    pub created_at_ms: u64,
    pub resolved_at_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeAppearance {
    pub lens: String,
    pub theme_name: String,
    pub tagline: String,
    pub tokens: BTreeMap<String, String>,
}

impl Default for NodeAppearance {
    fn default() -> Self {
        Self {
            lens: "sky".to_string(),
            theme_name: "empty".to_string(),
            tagline: String::new(),
            tokens: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BeingState {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub role: String,
    pub x: f64,
    pub y: f64,
    pub pose: String,
    pub status: String,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeMessage {
    pub id: String,
    pub channel: String,
    pub author_id: String,
    pub author_name: String,
    pub text: String,
    pub ts_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FederationState {
    pub identity: NodeIdentity,
    pub appearance: NodeAppearance,
    pub constitution: GovernanceConstitution,
    pub peers: BTreeMap<String, PeerLink>,
    pub visitors: BTreeMap<String, VisitorRecord>,
    pub beings: BTreeMap<String, BeingState>,
    pub messages: Vec<NodeMessage>,
    pub proposals: Vec<GovernanceProposal>,
}

impl FederationState {
    pub fn new(identity: NodeIdentity, owner_steward: &str) -> Self {
        Self {
            identity,
            appearance: NodeAppearance::default(),
            constitution: GovernanceConstitution::default_for(owner_steward),
            peers: BTreeMap::new(),
            visitors: BTreeMap::new(),
            beings: BTreeMap::new(),
            messages: Vec::new(),
            proposals: Vec::new(),
        }
    }

    pub fn update_appearance(
        &mut self,
        actor_id: &str,
        lens: Option<String>,
        theme_name: Option<String>,
        tagline: Option<String>,
        tokens: Option<BTreeMap<String, String>>,
    ) -> Result<NodeAppearance, String> {
        let visitor_treaty = self.visitors.get(actor_id).map(|v| v.treaty);
        self.constitution.can_build(actor_id, visitor_treaty)?;
        if let Some(l) = lens
            && !l.trim().is_empty()
        {
            self.appearance.lens = l.trim().to_string();
        }
        if let Some(t) = theme_name
            && !t.trim().is_empty()
        {
            self.appearance.theme_name = t.trim().to_string();
        }
        if let Some(tag) = tagline {
            self.appearance.tagline = tag;
        }
        if let Some(toks) = tokens {
            for (k, v) in toks {
                if k.starts_with("--") && k.len() <= 48 && v.len() <= 160 {
                    self.appearance.tokens.insert(k, v);
                }
            }
        }
        Ok(self.appearance.clone())
    }

    pub fn upsert_being(&mut self, being: BeingState) -> BeingState {
        self.beings.insert(being.id.clone(), being.clone());
        being
    }

    pub fn append_message(
        &mut self,
        channel: &str,
        author_id: &str,
        author_name: &str,
        text: &str,
        now_ms: u64,
    ) -> Result<NodeMessage, String> {
        let clean = text.trim();
        if clean.is_empty() {
            return Err("message_text_required".to_string());
        }
        let msg = NodeMessage {
            id: format!("msg-{}", self.messages.len() + 1),
            channel: if channel.trim().is_empty() {
                "general".to_string()
            } else {
                channel.trim().to_string()
            },
            author_id: author_id.to_string(),
            author_name: if author_name.trim().is_empty() {
                author_id.to_string()
            } else {
                author_name.trim().to_string()
            },
            text: clean.to_string(),
            ts_ms: now_ms,
        };
        self.keep_message(msg.clone());
        Ok(msg)
    }

    /// Add a message. Only the newest 200 stay.
    pub fn keep_message(&mut self, msg: NodeMessage) {
        self.messages.push(msg);
        if self.messages.len() > 200 {
            let drain = self.messages.len() - 200;
            self.messages.drain(0..drain);
        }
    }

    /// Put a proposal in the place of its earlier state, or at the end when it is new.
    pub fn keep_proposal(&mut self, prop: GovernanceProposal) {
        match self.proposals.iter_mut().find(|p| p.id == prop.id) {
            Some(old) => *old = prop,
            None => self.proposals.push(prop),
        }
    }

    /// Link a spatial neighbor (stitched contiguous border) or jump portal peer.
    pub fn link_peer(
        &mut self,
        actor_id: &str,
        mut peer: PeerLink,
        now_ms: u64,
    ) -> Result<PeerLink, String> {
        if !self.constitution.is_steward(actor_id) {
            return Err("peering_requires_steward_governance".to_string());
        }
        if peer.peer_id.trim().is_empty() || peer.endpoint.trim().is_empty() {
            return Err("peer_id_and_endpoint_required".to_string());
        }
        if peer.peer_id == self.identity.node_id {
            return Err("cannot_link_node_to_itself".to_string());
        }
        peer.linked_at_ms = now_ms;
        self.peers.insert(peer.peer_id.clone(), peer.clone());
        Ok(peer)
    }

    /// Enforce this World Node's entry constitution when an actor crosses a border or portal.
    pub fn admit_visitor(
        &mut self,
        actor_id: &str,
        display_name: &str,
        from_node: &str,
        invited: bool,
        pos: [f64; 2],
        now_ms: u64,
    ) -> Result<VisitorRecord, String> {
        let peer_treaty = self.peers.get(from_node).map(|p| p.treaty);
        let effective_treaty = if self.constitution.is_steward(actor_id) {
            TreatyLevel::Federated
        } else {
            match self.constitution.entry_policy {
                EntryPolicy::Open => peer_treaty.unwrap_or(TreatyLevel::Collaborator),
                EntryPolicy::Invited => {
                    if invited || peer_treaty.is_some() {
                        peer_treaty.unwrap_or(TreatyLevel::Collaborator)
                    } else {
                        return Err("entry_denied_invite_or_peer_required".to_string());
                    }
                }
                EntryPolicy::TrustedPeersOnly => match peer_treaty {
                    Some(t) => t,
                    None => return Err("entry_denied_untrusted_peer_node".to_string()),
                },
            }
        };

        let rec = VisitorRecord {
            actor_id: actor_id.to_string(),
            display_name: if display_name.is_empty() {
                actor_id.to_string()
            } else {
                display_name.to_string()
            },
            from_node: from_node.to_string(),
            treaty: effective_treaty,
            arrived_at_ms: now_ms,
            pos,
        };
        self.visitors.insert(actor_id.to_string(), rec.clone());
        Ok(rec)
    }

    pub fn depart_visitor(&mut self, actor_id: &str) -> bool {
        self.visitors.remove(actor_id).is_some()
    }

    /// Submit a governance proposal. If proposer is a steward and quorum_votes == 1, enacts atomically.
    pub fn propose(
        &mut self,
        proposer: &str,
        title: &str,
        kind: &str,
        payload: serde_json::Value,
        now_ms: u64,
    ) -> Result<GovernanceProposal, String> {
        if title.trim().is_empty() {
            return Err("proposal_title_required".to_string());
        }
        let id = format!("prop-{}", self.proposals.len() + 1);
        let mut votes_for = BTreeSet::new();
        if self.constitution.is_steward(proposer) {
            votes_for.insert(proposer.to_string());
        }
        let prop = GovernanceProposal {
            id: id.clone(),
            title: title.to_string(),
            proposer: proposer.to_string(),
            kind: kind.to_string(),
            payload,
            votes_for,
            votes_against: BTreeSet::new(),
            status: "open".to_string(),
            created_at_ms: now_ms,
            resolved_at_ms: None,
        };
        self.proposals.push(prop);
        self.try_resolve_proposal(&id, now_ms);
        Ok(self.proposals.iter().find(|p| p.id == id).unwrap().clone())
    }

    pub fn vote(
        &mut self,
        proposal_id: &str,
        voter: &str,
        approve: bool,
        now_ms: u64,
    ) -> Result<GovernanceProposal, String> {
        if !self.constitution.is_steward(voter) {
            return Err("voting_requires_steward_role".to_string());
        }
        let Some(p) = self.proposals.iter_mut().find(|p| p.id == proposal_id) else {
            return Err("proposal_not_found".to_string());
        };
        if p.status != "open" {
            return Err(format!("proposal_already_{}", p.status));
        }
        if approve {
            p.votes_against.remove(voter);
            p.votes_for.insert(voter.to_string());
        } else {
            p.votes_for.remove(voter);
            p.votes_against.insert(voter.to_string());
        }
        self.try_resolve_proposal(proposal_id, now_ms);
        Ok(self.proposals.iter().find(|p| p.id == proposal_id).unwrap().clone())
    }

    fn try_resolve_proposal(&mut self, proposal_id: &str, now_ms: u64) {
        let Some(idx) = self.proposals.iter().position(|p| p.id == proposal_id) else {
            return;
        };
        if self.proposals[idx].status != "open" {
            return;
        }
        let quorum = self.constitution.quorum_votes.max(1);
        if self.proposals[idx].votes_for.len() >= quorum {
            let kind = self.proposals[idx].kind.clone();
            let payload = self.proposals[idx].payload.clone();
            self.apply_enacted_change(&kind, &payload);
            self.proposals[idx].status = "enacted".to_string();
            self.proposals[idx].resolved_at_ms = Some(now_ms);
        } else if self.proposals[idx].votes_against.len() > self.constitution.stewards.len() / 2 {
            self.proposals[idx].status = "rejected".to_string();
            self.proposals[idx].resolved_at_ms = Some(now_ms);
        }
    }

    fn apply_enacted_change(&mut self, kind: &str, payload: &serde_json::Value) {
        match kind {
            "add_steward" => {
                if let Some(s) = payload.get("actor_id").and_then(|v| v.as_str())
                    && !s.trim().is_empty() {
                        self.constitution.stewards.insert(s.trim().to_string());
                        if self.constitution.stewards.len() > 1
                            && self.constitution.model == GovernanceModel::Solo
                        {
                            self.constitution.model = GovernanceModel::Council;
                        }
                        self.constitution.version += 1;
                    }
            }
            "remove_steward" => {
                if let Some(s) = payload.get("actor_id").and_then(|v| v.as_str())
                    && self.constitution.stewards.len() > 1 {
                        self.constitution.stewards.remove(s.trim());
                        self.constitution.version += 1;
                    }
            }
            "update_policy" => {
                if let Some(m) = payload.get("model").and_then(|v| v.as_str()) {
                    self.constitution.model = match m {
                        "solo" => GovernanceModel::Solo,
                        "council" => GovernanceModel::Council,
                        "quorum" => GovernanceModel::Quorum,
                        _ => self.constitution.model,
                    };
                }
                if let Some(q) = payload.get("quorum_votes").and_then(|v| v.as_u64()) {
                    self.constitution.quorum_votes = (q as usize).max(1);
                }
                if let Some(ep) = payload.get("entry_policy").and_then(|v| v.as_str()) {
                    self.constitution.entry_policy = match ep {
                        "open" => EntryPolicy::Open,
                        "invited" => EntryPolicy::Invited,
                        "trusted_peers_only" => EntryPolicy::TrustedPeersOnly,
                        _ => self.constitution.entry_policy,
                    };
                }
                if let Some(bp) = payload.get("build_policy").and_then(|v| v.as_str()) {
                    self.constitution.build_policy = match bp {
                        "stewards_only" => BuildPolicy::StewardsOnly,
                        "members" => BuildPolicy::Members,
                        "open" => BuildPolicy::Open,
                        _ => self.constitution.build_policy,
                    };
                }
                self.constitution.version += 1;
            }
            _ => {
                self.constitution.version += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_node(id: &str) -> FederationState {
        FederationState::new(
            NodeIdentity {
                node_id: id.to_string(),
                name: format!("Node {id}"),
                endpoint: "http://127.0.0.1:7788".to_string(),
                origin: [0.0, 0.0],
                radius: 540.0,
            },
            "owner",
        )
    }

    #[test]
    fn council_quorum_requires_two_steward_votes_to_enact() {
        let mut node = sample_node("alpha");
        // Solo owner adds a second steward and switches quorum to 2
        let p1 = node
            .propose("owner", "Add steward-2", "add_steward", serde_json::json!({ "actor_id": "steward-2" }), 100)
            .unwrap();
        assert_eq!(p1.status, "enacted");
        assert!(node.constitution.is_steward("steward-2"));
        assert_eq!(node.constitution.model, GovernanceModel::Council);

        let p2 = node
            .propose("owner", "Require 2 votes", "update_policy", serde_json::json!({ "quorum_votes": 2, "entry_policy": "trusted_peers_only" }), 200)
            .unwrap();
        assert_eq!(p2.status, "enacted");
        assert_eq!(node.constitution.quorum_votes, 2);
        assert_eq!(node.constitution.entry_policy, EntryPolicy::TrustedPeersOnly);

        // Now changing build_policy requires BOTH stewards
        let p3 = node
            .propose("owner", "Lock builds to stewards", "update_policy", serde_json::json!({ "build_policy": "stewards_only" }), 300)
            .unwrap();
        assert_eq!(p3.status, "open");
        assert_eq!(node.constitution.build_policy, BuildPolicy::Members);

        // Non-steward cannot vote
        assert!(node.vote(&p3.id, "random-guest", true, 310).is_err());

        // Second steward approves -> enacted!
        let p3_done = node.vote(&p3.id, "steward-2", true, 320).unwrap();
        assert_eq!(p3_done.status, "enacted");
        assert_eq!(node.constitution.build_policy, BuildPolicy::StewardsOnly);
    }

    #[test]
    fn trusted_peers_only_border_rejects_strangers_and_admits_linked_peer() {
        let mut node = sample_node("beta");
        node.constitution.entry_policy = EntryPolicy::TrustedPeersOnly;

        // Unlinked node rejected
        let deny = node.admit_visitor("traveler", "Traveler", "unknown-node", false, [10.0, 0.0], 500);
        assert_eq!(deny.unwrap_err(), "entry_denied_untrusted_peer_node");

        // Link peer alpha with Observer treaty
        node.link_peer(
            "owner",
            PeerLink {
                peer_id: "alpha".to_string(),
                name: "Origin Alpha".to_string(),
                endpoint: "http://127.0.0.1:7788".to_string(),
                link_kind: LinkKind::Adjacent,
                direction: "west".to_string(),
                portal_pos: [-540.0, 0.0],
                remote_origin: [0.0, 0.0],
                treaty: TreatyLevel::Observer,
                linked_at_ms: 0,
            },
            600,
        )
        .unwrap();

        // Now traveler from alpha is admitted as Observer, and Observer cannot build!
        let rec = node
            .admit_visitor("traveler", "Traveler", "alpha", false, [-500.0, 0.0], 610)
            .unwrap();
        assert_eq!(rec.treaty, TreatyLevel::Observer);
        assert!(node.constitution.can_build("traveler", Some(rec.treaty)).is_err());
    }

    #[test]
    fn per_space_appearance_and_messages_enforce_governance() {
        let mut node = sample_node("office");
        let mut toks = BTreeMap::new();
        toks.insert("--ground".to_string(), "#130a24".to_string());
        toks.insert("invalid_key".to_string(), "ignored".to_string());
        let app = node
            .update_appearance(
                "owner",
                Some("workspace".into()),
                Some("midnight-gospel".into()),
                Some("Universe Simulator".into()),
                Some(toks),
            )
            .unwrap();
        assert_eq!(app.lens, "workspace");
        assert_eq!(app.theme_name, "midnight-gospel");
        assert_eq!(app.tokens.get("--ground").map(String::as_str), Some("#130a24"));
        assert!(!app.tokens.contains_key("invalid_key"));

        let msg = node.append_message("war-room", "owner", "Captain", "Launch RFC", 999).unwrap();
        assert_eq!(msg.channel, "war-room");
        assert_eq!(node.messages.len(), 1);
    }
}
