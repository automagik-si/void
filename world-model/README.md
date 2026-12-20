# Void World Model (`world-model/`)

The **Foresight** layer of Void's three-layer architecture:

1. **Rust World Kernel (`kernel/`) — Truth & Law:** commits reality, enforces revocable/expiring capabilities, runs isolated counterfactual forks.
2. **World Model (`world-model/`) — Foresight:** reads the *exact same* authorized `DecisionRecord` event projections as the human interface, and estimates what happens next under each permitted action (`wait`, `inspect`, `interrupt`).
3. **2.5D Void Interface (`web/`) — Projection:** makes live state, agent presence, and predicted futures legible to humans and agents.

## Core Invariants

- **Failure-inclusive training:** Never fit exclusively on successful runs — failed attempts teach recovery and prevent overconfident policies.
- **No future leakage:** Forecasts condition *only* on fields visible at decision time (`observed_at_ms <= decision_time`).
- **Rule supremacy:** A high model score can **never** override a Rust kernel capability gate (`blocked_actions`) or count as human approval.
- **Ablation discipline:** Any neural JEPA predictor (`JepaForesightAdapter`) must beat the calibrated direct baseline (`EmpiricalDirectPredictor`) on held-out Brier score and paired fork loss on identical evidence before replacing it.
