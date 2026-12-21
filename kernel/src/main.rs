use std::env;
use void_kernel::fork::{ForkScenario, fork_futures};

fn parse_bool(val: &str, default: bool) -> bool {
    match val.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => true,
        "0" | "false" | "no" | "off" => false,
        _ => default,
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("verify");

    match cmd {
        "--version" | "-V" => {
            println!("void-kernel {}", env!("CARGO_PKG_VERSION"));
        }
        "serve" => {
            let mut host = "127.0.0.1".to_string();
            let mut port = "7788".to_string();
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--host" if i + 1 < args.len() => {
                        host = args[i + 1].clone();
                        i += 2;
                    }
                    "--port" if i + 1 < args.len() => {
                        port = args[i + 1].clone();
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            let addr = format!("{host}:{port}");
            if let Err(e) = void_kernel::server::run_server(&addr) {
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
            eprintln!("Usage: void-kernel [verify | fork --seed N --stale BOOL --tight BOOL | --version]");
            eprintln!("Unknown command: {other}");
            std::process::exit(2);
        }
    }
}
