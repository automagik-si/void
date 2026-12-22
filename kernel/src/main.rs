use std::env;
use void_kernel::federation::{EntryPolicy, GovernanceModel};
use void_kernel::fork::{ForkScenario, fork_futures};
use void_kernel::server::NodeConfig;

fn parse_bool(val: &str, default: bool) -> bool {
    match val.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => true,
        "0" | "false" | "no" | "off" => false,
        _ => default,
    }
}

/// Read the `serve` options. Anything unknown or malformed is an error: a mistyped `--practice` or
/// `--state-dir` must not quietly start a live or unsaved world.
fn parse_serve(args: &[String]) -> Result<(String, NodeConfig), String> {
    fn number<T: std::str::FromStr>(flag: &str, value: &str) -> Result<T, String> {
        value.parse().map_err(|_| format!("{flag} cannot be {value:?}"))
    }
    let mut host = "127.0.0.1".to_string();
    let mut port = "7788".to_string();
    let mut bind = None;
    let mut cfg = NodeConfig::default();
    let mut rest = args.iter();
    while let Some(flag) = rest.next() {
        if flag == "--practice" {
            cfg.practice = true;
            continue;
        }
        let known = [
            "--bind", "--host", "--port", "--state-dir", "--token-file", "--node-id", "--name", "--origin-x", "--origin-y", "--radius",
            "--steward", "--governance", "--quorum", "--entry-policy",
        ];
        if !known.contains(&flag.as_str()) {
            return Err(format!("unknown option {flag}"));
        }
        let value = rest
            .next()
            .filter(|v| !v.is_empty() && !v.starts_with("--"))
            .ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--bind" => bind = Some(value.clone()),
            "--host" => host = value.clone(),
            "--port" => port = value.clone(),
            "--state-dir" => cfg.state_dir = Some(value.into()),
            "--token-file" => {
                let token = std::fs::read_to_string(value).map_err(|e| format!("{flag} {value}: {e}"))?.trim().to_string();
                if token.is_empty() {
                    return Err(format!("{flag} {value} is empty"));
                }
                cfg.token = Some(token);
            }
            "--node-id" => cfg.node_id = value.clone(),
            "--name" => cfg.name = value.clone(),
            "--origin-x" => cfg.origin[0] = number(flag, value)?,
            "--origin-y" => cfg.origin[1] = number(flag, value)?,
            "--radius" => cfg.radius = number(flag, value)?,
            "--steward" => cfg.steward = value.clone(),
            "--governance" => {
                cfg.governance_model = match value.to_ascii_lowercase().as_str() {
                    "solo" => GovernanceModel::Solo,
                    "council" => GovernanceModel::Council,
                    "quorum" => GovernanceModel::Quorum,
                    _ => return Err(format!("{flag} cannot be {value:?}")),
                }
            }
            "--quorum" => cfg.quorum_votes = number::<usize>(flag, value)?.max(1),
            "--entry-policy" => {
                cfg.entry_policy = match value.to_ascii_lowercase().as_str() {
                    "open" => EntryPolicy::Open,
                    "invited" => EntryPolicy::Invited,
                    "trusted_peers_only" => EntryPolicy::TrustedPeersOnly,
                    _ => return Err(format!("{flag} cannot be {value:?}")),
                }
            }
            _ => unreachable!("listed above"),
        }
    }
    Ok((bind.unwrap_or(format!("{host}:{port}")), cfg))
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("verify");

    match cmd {
        "--version" | "-V" => {
            println!("void-kernel {}", env!("CARGO_PKG_VERSION"));
        }
        "serve" => {
            let (addr, mut cfg) = match parse_serve(&args[2..]) {
                Ok(parsed) => parsed,
                Err(why) => {
                    eprintln!("void-kernel serve: {why}");
                    std::process::exit(2);
                }
            };
            cfg.endpoint = format!("http://{addr}");
            if let Err(e) = void_kernel::server::run_server(&addr, cfg) {
                eprintln!("void-kernel server failed on {addr}: {e}");
                std::process::exit(1);
            }
        }
        "fork" => {
            let mut scenario = ForkScenario::default();
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--seed" if i + 1 < args.len() => {
                        scenario.root_seed = args[i + 1].parse().unwrap_or(scenario.root_seed);
                        i += 2;
                    }
                    "--stale" if i + 1 < args.len() => {
                        scenario.stale_signal = parse_bool(&args[i + 1], scenario.stale_signal);
                        i += 2;
                    }
                    "--tight" if i + 1 < args.len() => {
                        scenario.tight_deadline = parse_bool(&args[i + 1], scenario.tight_deadline);
                        i += 2;
                    }
                    "--reliability" if i + 1 < args.len() => {
                        scenario.lookup_reliability =
                            args[i + 1].parse().unwrap_or(scenario.lookup_reliability);
                        i += 2;
                    }
                    "--interrupt-permitted" if i + 1 < args.len() => {
                        scenario.interrupt_permitted =
                            parse_bool(&args[i + 1], scenario.interrupt_permitted);
                        i += 2;
                    }
                    "--actor" if i + 1 < args.len() => {
                        scenario.actor_id = args[i + 1].clone();
                        i += 2;
                    }
                    "--decision" if i + 1 < args.len() => {
                        scenario.decision = args[i + 1].clone();
                        i += 2;
                    }
                    "--dirty-files" if i + 1 < args.len() => {
                        scenario.dirty_files = args[i + 1].parse().unwrap_or(0);
                        i += 2;
                    }
                    "--active-editors" if i + 1 < args.len() => {
                        scenario.active_editors = args[i + 1].parse().unwrap_or(0);
                        i += 2;
                    }
                    "--ci-green" if i + 1 < args.len() => {
                        scenario.ci_green = parse_bool(&args[i + 1], true);
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let result = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
            println!("{}", serde_json::to_string(&result).unwrap());
        }
        "verify" => {
            let scenario = ForkScenario::default();
            let result = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "ok": result.order_invariant_verified && !result.live_effects_enabled,
                    "kernel": "void-kernel",
                    "version": env!("CARGO_PKG_VERSION"),
                    "order_invariant": result.order_invariant_verified,
                    "recommended_action": result.recommended_action,
                    "branches": result.branches.len(),
                }))
                .unwrap()
            );
        }
        other => {
            eprintln!("Usage: void-kernel [serve [--practice] [--bind HOST:PORT] [--state-dir DIR] [--token-file FILE] [--node-id ID] | verify | fork | --version]");
            eprintln!("Unknown command: {other}");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_serve;

    fn parse(line: &str) -> Result<(String, super::NodeConfig), String> {
        parse_serve(&line.split_whitespace().map(String::from).collect::<Vec<_>>())
    }

    #[test]
    fn serve_reads_the_space_options() {
        let (addr, cfg) = parse("--practice --bind 0.0.0.0:7788 --state-dir /void/state").unwrap();
        assert_eq!(addr, "0.0.0.0:7788");
        assert!(cfg.practice);
        assert_eq!(cfg.state_dir.unwrap().to_str(), Some("/void/state"));
        assert_eq!(parse("--host 127.0.0.1 --port 7888").unwrap().0, "127.0.0.1:7888");
    }

    #[test]
    fn serve_refuses_what_it_does_not_understand() {
        for line in ["--practise", "--state-dir", "--state-dir --practice", "extra", "--token-file /nonexistent/token", "--quorum many", "--governance king"] {
            assert!(parse(line).is_err(), "{line}");
        }
    }
}
