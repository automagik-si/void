/**
 * Void World Simulator — TypeScript Runtime SDK (`sdk/void.d.ts`)
 *
 * Every Void Space is a sovereign Rust `void-kernel` World Node.
 * Use TypeScript inside `void_script` (MCP or `POST /api/world/scripts` when signed in) to build
 * spaces, dynamic ontology types, war rooms, mission controls, themes, lenses,
 * autonomous behaviors, and multi-node governance at runtime — zero redeploys.
 */

export type LensKind = "sky" | "workspace" | "mission_control" | (string & {});

export type GovernanceModel = "solo" | "council" | "quorum";
export type EntryPolicy = "open" | "invited" | "trusted_peers_only";
export type BuildPolicy = "stewards_only" | "members" | "open";
export type TreatyLevel = "observer" | "collaborator" | "federated";

export interface NodeIdentity {
  node_id: string;
  name: string;
  endpoint: string;
  origin: [number, number];
  radius: number;
}

export interface NodeAppearance {
  lens: LensKind;
  theme_name: string;
  tagline: string;
  /** CSS custom property overrides scoped to this World Node (keys must start with `--`). */
  tokens: Record<string, string>;
}

export interface GovernanceConstitution {
  model: GovernanceModel;
  stewards: string[];
  quorum_votes: number;
  entry_policy: EntryPolicy;
  build_policy: BuildPolicy;
  version: number;
}

export interface OntologyTypeSpec {
  kind: string;
  label?: string;
  schema?: Record<string, unknown>;
  actions?: string[];
}

export interface WorldObjectSpec {
  id: string;
  kind: string;
  owner?: string;
  status?: string;
  data?: Record<string, unknown>;
}

export interface PeerLinkSpec {
  peer_id: string;
  name?: string;
  endpoint: string;
  link_kind?: "adjacent" | "portal";
  direction?: "east" | "west" | "north" | "south" | "portal";
  portal_x?: number;
  portal_y?: number;
  remote_x?: number;
  remote_y?: number;
  treaty?: TreatyLevel;
}

export interface GovernanceProposalSpec {
  title: string;
  kind: "update_policy" | "add_steward" | "remove_steward" | "link_peer" | "custom";
  payload?: Record<string, unknown>;
}

export interface VoidWorldSDK {
  readonly me: string;
  /** Read current world snapshot (`"world" | "actors" | "stations" | "artifacts" | "locks"`). */
  sense(scope?: string): Record<string, unknown>;
  /** Read the local Rust World Node manifest (identity, appearance, constitution, peers, objects, messages). */
  node(): Record<string, unknown>;
  /** Dynamically reshape this World Node's visual lens, theme name, tagline, or CSS token palette. */
  setAppearance(patch: Partial<NodeAppearance>): Record<string, unknown>;
  /** Define or evolve a dynamic Ontology Type in Rust `void-kernel` (zero hardcoding). */
  defineType(spec: OntologyTypeSpec): Record<string, unknown>;
  /** Create or update any World Object (war room, mission control panel, building, task, widget). */
  upsertObject(spec: WorldObjectSpec): Record<string, unknown>;
  /** Post a message to a canonical channel inside this World Node (visible in both Sky & Workspace/Slack lenses). */
  postMessage(spec: { channel?: string; text: string }): Record<string, unknown>;
  /** Submit a governance proposal on this World Node (auto-enacts if quorum=1 and proposer is steward). */
  propose(spec: GovernanceProposalSpec): Record<string, unknown>;
  /** Vote yes/no on an open governance proposal. */
  vote(proposalId: string, approve?: boolean): Record<string, unknown>;
  /** Peer-link another sovereign World Node as an adjacent sky territory or jump portal. */
  linkPeer(spec: PeerLinkSpec): Record<string, unknown>;
  /** Fly your ship to coordinates (x, y). */
  fly(x: number, y: number, opts?: { pose?: string; status?: string; teleport?: boolean }): Record<string, unknown>;
  /** Follow another actor at an offset. */
  follow(targetActor: string, opts?: { dx?: number; dy?: number; pose?: string; status?: string }): Record<string, unknown>;
  /** Dock at a named space/station. */
  dock(stationId: string, opts?: { pose?: string; status?: string }): Record<string, unknown>;
  /** Speak into the room or a DM thread. */
  talk(text: string, opts?: { room?: string; thread?: string; to?: string }): Record<string, unknown>;
  /** Drop a spatial artifact beacon in the sky. */
  dropArtifact(spec: { kind?: string; title: string; summary?: string; status?: string; url?: string }): Record<string, unknown>;
  /** Run a zero-side-effect counterfactual decision fork in Rust `void-kernel`. */
  fork(opts?: { decision?: string; seed?: number; dirty_files?: number; active_editors?: number; ci_green?: boolean }): Record<string, unknown>;
  /** Register a bounded reactive tick loop (`interval_ms >= 350`). */
  on(event: "tick", handler: (ctx: { tick: number; elapsed_ms: number }) => void, opts?: { interval_ms?: number }): void;
  /** Emit a structured log line into the script trace. */
  log(...args: unknown[]): void;
}

declare global {
  const world: VoidWorldSDK;
}
