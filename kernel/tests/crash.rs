//! The real program, killed while it writes.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, mpsc};

/// What the worlds started here ask for, by their port.
static SECRETS: Mutex<Vec<(u16, String)>> = Mutex::new(Vec::new());

/// Stopped with SIGKILL, also when a check fails: no chance to finish anything.
struct Kernel(Child);
impl Drop for Kernel {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(port: u16, dir: &Path, mode: &[&str]) -> Kernel {
    let mut kernel = Command::new(env!("CARGO_BIN_EXE_void-kernel"))
        .args(["serve", "--port", &port.to_string(), "--state-dir"])
        .arg(dir)
        .args(mode)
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
    let secret = std::fs::read_to_string(dir.join("void-kernel.token")).unwrap();
    let mut all = SECRETS.lock().unwrap();
    all.retain(|(at, _)| *at != port);
    all.push((port, secret));
    Kernel(kernel)
}

/// The answer, or `None` when the kernel is gone before all of it arrived.
fn ask(port: u16, method: &str, path: &str, body: &str) -> Option<Value> {
    let secret = SECRETS.lock().unwrap().iter().find(|(at, _)| *at == port)?.1.clone();
    let raw = say(port, method, path, &format!("Authorization: Bearer {secret}\r\n"), body)?;
    serde_json::from_str(raw.split_once("\r\n\r\n")?.1).ok()
}

/// The whole answer, as it came.
fn say(port: u16, method: &str, path: &str, headers: &str, body: &str) -> Option<String> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\n{headers}Content-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    Some(raw)
}

#[test]
fn nobody_gets_anything_without_the_secret() {
    let dir = std::env::temp_dir().join(format!("void-kernel-closed-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let kernel = start(port, &dir, &["--name", "Quiet place"]);
    let note = json!({ "id": "n", "kind": "note", "actor_id": "owner", "data": {} }).to_string();
    ask(port, "POST", "/objects", &note).unwrap();
    let whole = ask(port, "GET", "/world", "").unwrap();
    for headers in ["", "Origin: https://elsewhere.example\r\n", "Authorization: Bearer nothing\r\n"] {
        for (method, path) in [
            ("GET", "/node"), ("GET", "/world"), ("GET", "/events"), ("GET", "/history?kind=note"), ("GET", "/ontology"), ("GET", "/objects/n"),
            ("GET", "/beings"), ("GET", "/messages"), ("GET", "/governance"), ("GET", "/peers"), ("GET", "/nowhere"), ("OPTIONS", "/objects"),
            ("POST", "/objects"), ("POST", "/objects/remove"), ("POST", "/ontology/define"), ("POST", "/claim"), ("POST", "/fork"), ("POST", "/history/forget"),
            ("POST", "/node/appearance"), ("POST", "/beings"), ("POST", "/beings/leave"), ("POST", "/messages"),
            ("POST", "/governance/propose"), ("POST", "/governance/vote"), ("POST", "/peers/link"), ("POST", "/border/cross"), ("POST", "/border/depart"),
        ] {
            let raw = say(port, method, path, headers, &note).unwrap();
            assert!(raw.starts_with("HTTP/1.1 401 "), "{method} {path} {headers}: {raw}");
            assert!(!raw.to_lowercase().contains("access-control"), "{raw}");
        }
    }
    // Whoever waits for it hears that it is there, and nothing of what is in it.
    let health = say(port, "GET", "/health", "", "").unwrap();
    assert!(health.starts_with("HTTP/1.1 200 ") && !health.contains("Quiet place") && !health.contains("objects"), "{health}");
    assert_eq!(ask(port, "GET", "/health", "").unwrap()["node_name"], "Quiet place");
    assert_eq!(ask(port, "GET", "/world", "").unwrap()["objects"], whole["objects"]);
    assert_eq!(ask(port, "GET", "/world", "").unwrap()["events_count"], whole["events_count"]);
    drop(kernel);
    std::fs::remove_dir_all(dir).unwrap();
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
    let mut kernel = start(port, &dir, &["--practice"]);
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
                kernel.0.kill().unwrap();
            }
        }
        writers.into_iter().for_each(|w| w.join().unwrap());

        drop(kernel);
        kernel = start(port, &dir, &["--practice"]);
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
    drop(kernel);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_kill_while_it_forgets_loses_nothing_of_the_world() {
    let dir = std::env::temp_dir().join(format!("void-kernel-forget-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut kernel = start(port, &dir, &[]);
    let kind = json!({ "kind": "work", "registered_by": "maker" }).to_string();
    ask(port, "POST", "/ontology/define", &kind).unwrap();
    let write = |id: &str, size: usize| {
        let body = json!({ "id": id, "kind": "work", "actor_id": "a", "data": { "face": "x".repeat(size) } });
        ask(port, "POST", "/objects", &body.to_string())
    };
    write("still", 10).unwrap();

    let next = dir.join("void-kernel-log.next");
    let (mut version, mut first, mut halfway) = (0, 1, 0);
    for round in 0..14 {
        for _ in 0..8 {
            version = write("w", 100_000).unwrap()["object"]["version"].as_u64().unwrap();
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        let forgetting = std::thread::spawn(move || {
            ask(port, "POST", "/history/forget", &json!({ "before": now, "actor_id": "a" }).to_string())
        });
        if round % 2 == 0 {
            std::thread::sleep(std::time::Duration::from_micros(500 << round));
        } else {
            while !forgetting.is_finished() && !next.exists() {} // it writes the shorter log
            std::thread::sleep(std::time::Duration::from_micros(round * 100));
        }
        drop(kernel);
        halfway += next.exists() as u32;
        let answer = forgetting.join().unwrap();

        kernel = start(port, &dir, &[]);
        let object = |id: &str| ask(port, "GET", &format!("/objects/{id}"), "").unwrap()["object"].clone();
        assert_eq!((&object("w")["version"], &object("still")["version"]), (&json!(version), &json!(1)));
        let news = ask(port, "GET", "/events", "").unwrap();
        let begins = news["first_seq"].as_u64().unwrap();
        let seqs: Vec<_> = news["events"].as_array().unwrap().iter().map(|e| e["seq"].as_u64().unwrap()).collect();
        assert_eq!(news["head_seq"], version + 2, "a number is never used again");
        assert_eq!(seqs, (begins..version + 3).collect::<Vec<_>>(), "no hole in what is left");
        assert!(begins >= first, "what is gone stays gone");
        if let Some(answer) = answer {
            assert_eq!(answer["first_seq"], begins, "{answer}");
        }
        first = begins;
    }
    assert!(first > 1 && halfway > 0, "first {first}, killed halfway {halfway} times");
    drop(kernel);
    std::fs::remove_dir_all(dir).unwrap();
}
