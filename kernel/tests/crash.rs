//! The real program, killed while it writes.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;

fn start(port: u16, dir: &Path) -> Child {
    let mut kernel = Command::new(env!("CARGO_BIN_EXE_void-kernel"))
        .args([
            "serve",
            "--practice",
            "--port",
            &port.to_string(),
            "--state-dir",
        ])
        .arg(dir)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(kernel.stdout.take().unwrap()).lines();
    let ready = lines
        .by_ref()
        .map_while(Result::ok)
        .any(|line| line.contains("online on"));
    assert!(ready, "the kernel must open its world again");
    std::thread::spawn(move || lines.for_each(drop));
    kernel
}

/// The answer, or `None` when the kernel is gone before all of it arrived.
fn ask(port: u16, method: &str, path: &str, body: &str) -> Option<Value> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    serde_json::from_str(raw.split_once("\r\n\r\n")?.1).ok()
}

#[test]
fn a_kill_in_the_middle_of_writes_loses_nothing_that_was_answered() {
    let dir = std::env::temp_dir().join(format!("void-kernel-kill-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut kernel = start(port, &dir);
    ask(
        port,
        "POST",
        "/ontology/define",
        &json!({ "kind": "work", "registered_by": "maker" }).to_string(),
    )
    .unwrap();

    let mut head = 1;
    let mut versions = [0; 4];
    for round in 1..=6 {
        let (tell, told) = mpsc::channel();
        let writers: Vec<_> = (0..versions.len())
            .map(|who| {
                let tell = tell.clone();
                std::thread::spawn(move || {
                    let face = format!("{who}").repeat(300_000);
                    let body = json!({ "id": format!("w{who}"), "kind": "work", "actor_id": "a", "data": { "face": face } }).to_string();
                    while let Some(out) = ask(port, "POST", "/objects", &body) {
                        assert_eq!(out["ok"], true, "{out}");
                        let _ = tell.send((who, out["object"]["version"].as_u64().unwrap()));
                    }
                })
            })
            .collect();
        drop(tell);
        for (n, (who, version)) in told.iter().enumerate() {
            versions[who] = version;
            head += 1;
            if n == 5 + round {
                kernel.kill().unwrap(); // SIGKILL: no chance to finish anything
                kernel.wait().unwrap();
            }
        }
        writers.into_iter().for_each(|w| w.join().unwrap());

        kernel = start(port, &dir);
        // A change can be on disk without its answer having arrived, one for each writer at most.
        let mut unanswered = 0;
        for (who, version) in versions.iter_mut().enumerate() {
            let object =
                ask(port, "GET", &format!("/objects/w{who}"), "").unwrap()["object"].clone();
            let kept = object["version"].as_u64().unwrap_or(0);
            assert!(
                (*version..=*version + 1).contains(&kept),
                "w{who} was answered v{version} and is v{kept}"
            );
            unanswered += kept - *version;
            *version = kept;
        }
        head += unanswered;
        let news = ask(port, "GET", &format!("/events?since={}", head - 1), "").unwrap();
        assert_eq!(
            (&news["head_seq"], &news["events"][0]["seq"]),
            (&json!(head), &json!(head))
        );
    }
    kernel.kill().unwrap();
    kernel.wait().unwrap();
    std::fs::remove_dir_all(dir).unwrap();
}
