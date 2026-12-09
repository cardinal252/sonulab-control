//! Tests for the TONE3000 sign-in, API client and library (a stub server stands in for the website).

use super::*;

#[test]
fn pkce_matches_rfc7636_example() {
    // RFC 7636 appendix B: this verifier must give this challenge.
    let verifier_bytes: [u8; 32] = [
        116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37,
        77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
    ];
    let (v, c) = pkce(&verifier_bytes);
    assert_eq!(v, "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    assert_eq!(c, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
}

#[test]
fn random_pkce_is_valid_length_and_unique() {
    let (a, _) = pkce(&random_bytes::<48>());
    let (b, _) = pkce(&random_bytes::<48>());
    assert!((43..=128).contains(&a.len()));
    assert_ne!(a, b);
}

#[test]
fn encode_and_decode_round_trip() {
    let s = "a b/c?d=e&f é";
    assert_eq!(dec(&enc(s)), s);
    assert_eq!(enc("a b"), "a%20b");
    assert_eq!(dec("100%"), "100%");
    assert_eq!(dec("%zz%4"), "%zz%4");
}

#[test]
fn authorize_url_for_plain_sign_in_has_no_prompt() {
    let u = authorize_url("pk_1", "CH", "ST", &SignInOpts::default());
    assert!(u.starts_with("https://www.tone3000.com/api/v1/oauth/authorize?client_id=pk_1&"));
    assert!(u.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A47615%2Fcallback"));
    assert!(u.contains("code_challenge=CH&code_challenge_method=S256&state=ST"));
    assert!(!u.contains("prompt="));
}

#[test]
fn authorize_url_for_select_filters_and_drops_bad_values() {
    let o = SignInOpts {
        select: true,
        format: Some("nam".into()),
        gears: Some("amp_amp-cab".into()),
        architecture: Some("1".into()),
    };
    let u = authorize_url("pk", "C", "S", &o);
    assert!(
        u.contains("prompt=select_tone")
            && u.contains("preview=true")
            && u.contains("format=nam")
            && u.contains("gears=amp_amp-cab")
            && u.contains("architecture=1")
    );
    let bad = SignInOpts {
        select: true,
        format: Some("proteus".into()),
        gears: Some("amp&evil=1".into()),
        architecture: Some("9".into()),
    };
    let u = authorize_url("pk", "C", "S", &bad);
    assert!(
        !u.contains("format=")
            && !u.contains("gears=")
            && !u.contains("architecture=")
            && !u.contains("evil")
    );
}

#[test]
fn callback_needs_the_right_path_and_state() {
    let cb = parse_callback(
        "GET /callback?code=abc%3D&state=S1&tone_id=42 HTTP/1.1",
        "S1",
    )
    .unwrap();
    assert_eq!(
        cb,
        Callback {
            code: Some("abc=".into()),
            tone_id: Some(42),
            canceled: false,
            error: None
        }
    );
    assert!(parse_callback("GET /callback?code=abc&state=OTHER HTTP/1.1", "S1").is_none());
    assert!(parse_callback("GET /callback?code=abc HTTP/1.1", "S1").is_none());
    assert!(parse_callback("GET /favicon.ico HTTP/1.1", "S1").is_none());
    assert!(parse_callback("POST /callback?state=S1 HTTP/1.1", "S1").is_none());
    let c = parse_callback("GET /callback?state=S1&canceled=true HTTP/1.1", "S1").unwrap();
    assert!(c.canceled && c.code.is_none());
    let e = parse_callback("GET /callback?state=S1&error=access_denied HTTP/1.1", "S1").unwrap();
    assert_eq!(e.error.as_deref(), Some("access_denied"));
}

#[test]
fn file_names_cannot_escape() {
    let evil = sanitize("../../etc/passwd");
    assert!(
        !evil.contains(['/', '\\']) && !evil.starts_with('.'),
        "{evil}"
    );
    assert_eq!(origin("https://a.b:8/x/y"), "https://a.b:8");
    assert_eq!(origin("http://127.0.0.1:5/api/v1"), "http://127.0.0.1:5");
    assert!(!sanitize("a/b\\c:d*e").contains(['/', '\\', ':', '*']));
    assert_eq!(sanitize("   "), "tone");
    assert_eq!(sanitize(".hidden"), "hidden");
    assert_eq!(sanitize(&"x".repeat(200)).len(), 80);
    assert_eq!(
        sanitize("Plexi 'Super Lead' (1959) [Hi]"),
        "Plexi 'Super Lead' (1959) [Hi]"
    );
}

#[test]
fn library_ids_are_confined() {
    let lib = Path::new("/lib");
    assert_eq!(
        library_path(lib, "models/a [1].nam"),
        Some(PathBuf::from("/lib/models/a [1].nam"))
    );
    assert_eq!(
        library_path(lib, "irs/a.WAV"),
        Some(PathBuf::from("/lib/irs/a.WAV"))
    );
    for bad in [
        "models/../x.nam",
        "models/a/b/c.nam",
        "models/../b.nam",
        "models/a//b.nam",
        "models\\a.nam",
        "other/a.nam",
        "models/a.wav",
        "models/.nam",
        "irs/a.nam",
        "a.nam",
        "models/",
        "models/.hidden.nam",
    ] {
        assert_eq!(library_path(lib, bad), None, "{bad}");
    }
}

#[test]
fn only_library_irs_can_be_read_for_upload() {
    let tmp = tempfile::tempdir().unwrap();
    let lib = tmp.path();
    std::fs::create_dir_all(lib.join("irs")).unwrap();
    std::fs::create_dir_all(lib.join("models")).unwrap();
    std::fs::write(lib.join("irs/a.wav"), b"RIFF").unwrap();
    std::fs::write(lib.join("models/m.nam"), b"{}").unwrap();
    assert_eq!(read_library_ir(lib, "irs/a.wav").unwrap(), b"RIFF");
    for bad in [
        "models/m.nam",
        "irs/../models/m.nam",
        "irs/missing.wav",
        "/etc/passwd",
        "irs/a.nam",
        "a.wav",
    ] {
        assert!(read_library_ir(lib, bad).is_err(), "{bad}");
    }
    assert_eq!(
        read_library_file(lib, "models/m.nam", "models", "model").unwrap(),
        b"{}"
    );
    assert!(read_library_file(lib, "irs/a.wav", "models", "model").is_err());
}

#[test]
fn only_tone3000_pages_open() {
    assert!(is_tone3000_page("https://www.tone3000.com/tones/7"));
    assert!(is_tone3000_page("https://tone3000.com"));
    for bad in [
        "http://www.tone3000.com/",
        "https://tone3000.com.evil.io/",
        "https://evil.io/https://tone3000.com/",
        "file:///etc/passwd",
        "https://www.tone3000.com/a b",
        "javascript:alert(1)",
    ] {
        assert!(!is_tone3000_page(bad), "{bad}");
    }
}

#[test]
fn content_sniffing() {
    assert!(looks_like("nam", b"  {\"version\":\"0.5\"}"));
    assert!(!looks_like("nam", b"<html>"));
    assert!(looks_like("wav", b"RIFF\x24\0\0\0WAVEfmt "));
    assert!(!looks_like("wav", b"RIFF"));
    assert!(!looks_like("wav", b"{\"a\":1}"));
    assert_eq!(kind_of("nam"), Some(("models", "nam")));
    assert_eq!(kind_of("ir"), Some(("irs", "wav")));
    assert_eq!(kind_of("aida-x"), None);
}

#[test]
fn listing_pairs_files_with_their_sources() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("library");
    std::fs::create_dir_all(dir.join("models")).unwrap();
    std::fs::create_dir_all(dir.join("irs")).unwrap();
    std::fs::write(dir.join("models/b.nam"), b"{}").unwrap();
    std::fs::write(
        dir.join("models/b.nam.json"),
        br#"{"title":"B","creator":"me"}"#,
    )
    .unwrap();
    std::fs::write(dir.join("models/a.nam"), b"{}").unwrap();
    std::fs::write(dir.join("models/notes.txt"), b"x").unwrap();
    std::fs::write(dir.join("irs/c.wav"), b"RIFF").unwrap();
    let l = list_library(&dir);
    let ids: Vec<_> = l.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, ["irs/c.wav", "models/a.nam", "models/b.nam"]);
    assert!(l[1].meta.is_none());
    assert_eq!(l[2].meta.as_ref().unwrap()["creator"], "me");
}

/// A tiny stand-in for tone3000.com on loopback: serves a tone, its models and a model file.
fn stub(nam: &'static [u8]) -> (String, std::thread::JoinHandle<()>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let b2 = base.clone();
    let h = std::thread::spawn(move || {
        for _ in 0..3 {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let line = req.lines().next().unwrap().to_string();
            assert!(
                req.to_ascii_lowercase()
                    .contains("authorization: bearer tok"),
                "{line}"
            );
            let (ctype, body): (&str, Vec<u8>) = if line.starts_with("GET /api/v1/tones/7 ") {
                ("application/json", br#"{"id":7,"title":"Plexi ../Lead","format":"nam","gear":"amp","license":"cc-by","url":"https://x/t/7","user":{"username":"zed","display_name":null,"url":"https://x/u"}}"#.to_vec())
            } else if line.starts_with("GET /api/v1/models?tone_id=7") {
                (
                    "application/json",
                    format!(r#"{{"data":[{{"id":9,"name":"Hi","size":"standard","architecture":"1","model_url":"{b2}/files/9.nam"}}],"page":1,"total_pages":1}}"#).into_bytes(),
                )
            } else if line.starts_with("GET /files/9.nam ") {
                ("application/octet-stream", nam.to_vec())
            } else {
                panic!("unexpected request {line}");
            };
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = s.write_all(&body);
        }
    });
    (format!("{base}/api/v1"), h)
}

#[test]
fn download_saves_file_and_credits_the_creator() {
    let (api, h) = stub(b"{\"version\":\"0.5.4\",\"weights\":[]}");
    let tmp = tempfile::tempdir().unwrap();
    let lib = tmp.path().join("library");
    let item = save_model(&Http::new(&api), "tok", &lib, 7, 9).unwrap();
    h.join().unwrap();
    assert_eq!(item.id, "models/Plexi .._Lead - Hi [9].nam");
    assert!(lib.join(&item.id).exists());
    let m = item.meta.unwrap();
    assert_eq!(
        (
            m["creator"].as_str(),
            m["license"].as_str(),
            m["architecture"].as_str()
        ),
        (Some("zed"), Some("cc-by"), Some("1"))
    );
    assert!(lib.join(format!("{}.json", item.id)).exists());
    assert_eq!(list_library(&lib).len(), 1);
}

#[test]
fn download_refuses_html_posing_as_a_model() {
    let (api, h) = stub(b"<html>sign in</html>");
    let tmp = tempfile::tempdir().unwrap();
    let lib = tmp.path().join("library");
    let e = save_model(&Http::new(&api), "tok", &lib, 7, 9)
        .err()
        .unwrap();
    h.join().unwrap();
    assert!(e.contains("not a .nam file"), "{e}");
    assert!(list_library(&lib).is_empty());
}

#[test]
fn redirect_listener_ignores_strays_and_returns_the_real_callback() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let t = std::thread::spawn(move || {
        for target in [
            "/favicon.ico",
            "/callback?code=x&state=WRONG",
            "/callback?code=good&state=S&tone_id=5",
        ] {
            let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(c, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
            let mut out = String::new();
            let _ = c.read_to_string(&mut out);
            if target.ends_with("tone_id=5") {
                assert!(out.contains("200 OK") && out.contains("signed in to TONE3000"));
            } else {
                assert!(out.contains("404"));
            }
        }
    });
    let cb = wait_for_callback(&l, "S", &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
    t.join().unwrap();
    assert_eq!((cb.code.as_deref(), cb.tone_id), (Some("good"), Some(5)));
}

#[test]
fn redirect_listener_can_be_cancelled_and_times_out() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    assert!(
        wait_for_callback(&l, "S", &AtomicBool::new(true), Duration::from_secs(5))
            .unwrap_err()
            .contains("cancelled")
    );
    assert!(
        wait_for_callback(&l, "S", &AtomicBool::new(false), Duration::from_millis(100))
            .unwrap_err()
            .contains("timed out")
    );
}

// ---- more coverage: a scripted stand-in for tone3000.com, sessions on disk, sign-in completion ----

type Reply = (u16, &'static str, String);

/// Serves `n` requests on loopback, answering each with `f(request head)`; returns the API base and the
/// request lines it saw.
fn serve(
    n: usize,
    f: impl Fn(&str) -> Reply + Send + 'static,
) -> (String, std::thread::JoinHandle<Vec<String>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let h = std::thread::spawn(move || {
        let mut seen = Vec::new();
        for _ in 0..n {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 8192];
            let mut got = 0;
            // read the head, and the small form body when there is one
            loop {
                let k = s.read(&mut buf[got..]).unwrap();
                got += k;
                let text = String::from_utf8_lossy(&buf[..got]).to_string();
                if k == 0
                    || text.contains("\r\n\r\n") && !text.starts_with("POST")
                    || text.starts_with("POST")
                        && text.split("\r\n\r\n").nth(1).is_some_and(|b| !b.is_empty())
                {
                    break;
                }
            }
            let req = String::from_utf8_lossy(&buf[..got]).to_string();
            let (status, ctype, body) = f(&req);
            seen.push(req.lines().next().unwrap_or("").to_string());
            let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        }
        seen
    });
    (format!("{base}/api/v1"), h)
}

fn json_reply(status: u16, body: &str) -> Reply {
    (status, "application/json", body.to_string())
}

fn session(expires_at: u64, refresh: &str) -> Session {
    Session {
        access_token: "old-token".into(),
        refresh_token: refresh.into(),
        expires_at,
        user: json!({"username": "zed"}),
    }
}

#[test]
fn the_client_id_comes_from_the_run_time_value_first_and_blank_means_none() {
    assert_eq!(
        pick_client_id(Some(" run ".into()), Some("built")).as_deref(),
        Some("run")
    );
    assert_eq!(
        pick_client_id(None, Some("built")).as_deref(),
        Some("built")
    );
    assert_eq!(pick_client_id(Some("  ".into()), Some("built")), None);
    assert_eq!(pick_client_id(None, None), None);
    let _ = client_id(); // reads the environment; whatever it holds, it never panics
}

#[test]
fn token_exchange_reads_a_session_or_explains_the_failure() {
    let (api, h) = serve(5, |req| {
        let form = req.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
        if form.contains("code=ok") {
            json_reply(
                200,
                r#"{"access_token":"a","refresh_token":"r","expires_in":100}"#,
            )
        } else if form.contains("code=bare") {
            json_reply(200, r#"{"access_token":"a"}"#)
        } else if form.contains("code=noaccess") {
            json_reply(200, r#"{}"#)
        } else if form.contains("code=grant") {
            json_reply(400, r#"{"error":"invalid_grant"}"#)
        } else {
            json_reply(500, "not json")
        }
    });
    let http = Http::new(&api);
    let s = http.token(&[("code", "ok")]).unwrap();
    assert_eq!(
        (s.access_token.as_str(), s.refresh_token.as_str()),
        ("a", "r")
    );
    assert!(s.expires_at >= now() + 90 && s.expires_at <= now() + 110);
    let s = http.token(&[("code", "bare")]).unwrap();
    assert!(s.refresh_token.is_empty() && s.expires_at >= now() + 3500);
    assert!(http
        .token(&[("code", "noaccess")])
        .err()
        .unwrap()
        .contains("no access token"));
    assert_eq!(
        http.token(&[("code", "grant")]).err().unwrap(),
        "invalid_grant"
    );
    assert_eq!(
        http.token(&[("code", "other")]).err().unwrap(),
        "TONE3000 returned HTTP 500"
    );
    h.join().unwrap();
    // nothing listening
    let dead = Http::new("http://127.0.0.1:1/api/v1/");
    assert!(dead.token(&[]).err().unwrap().contains("Could not reach"));
    assert!(dead
        .get("t", "/x")
        .err()
        .unwrap()
        .contains("Could not reach"));
    assert!(dead
        .download_to("t", "http://127.0.0.1:1/f", Path::new("unused"))
        .err()
        .unwrap()
        .contains("Download failed"));
}

#[test]
fn get_turns_each_status_into_a_sentence() {
    let (api, h) = serve(6, |req| {
        let line = req.lines().next().unwrap();
        let code = line
            .split_whitespace()
            .nth(1)
            .unwrap()
            .rsplit('/')
            .next()
            .unwrap();
        match code {
            "200" => json_reply(200, r#"{"ok":true}"#),
            "401" => json_reply(401, "{}"),
            "404" => json_reply(404, "{}"),
            "429" => json_reply(429, "{}"),
            "msg" => json_reply(422, r#"{"message":"bad input"}"#),
            _ => json_reply(503, "{}"),
        }
    });
    let http = Http::new(&api);
    assert_eq!(http.get("t", "/200").unwrap()["ok"], true);
    assert!(http
        .get("t", "/401")
        .err()
        .unwrap()
        .contains("Sign in again"));
    assert!(http
        .get("t", "/404")
        .err()
        .unwrap()
        .contains("private or deleted"));
    assert!(http
        .get("t", "/429")
        .err()
        .unwrap()
        .contains("rate limiting"));
    assert_eq!(
        http.get("t", "/msg").err().unwrap(),
        "TONE3000 said: bad input"
    );
    assert_eq!(
        http.get("t", "/x").err().unwrap(),
        "TONE3000 returned HTTP 503"
    );
    h.join().unwrap();
    assert_eq!(
        Http::error_text(400, &json!({"error_description": "d", "error": "e"})),
        "TONE3000 said: d"
    );
    assert_eq!(
        Http::error_text(400, &json!({"error": "e"})),
        "TONE3000 said: e"
    );
}

#[test]
fn models_are_collected_across_pages() {
    let (api, h) = serve(2, |req| {
        if req.contains("page=1&") {
            json_reply(200, r#"{"data":[{"id":1}],"total_pages":2}"#)
        } else {
            json_reply(200, r#"{"data":[{"id":2}],"total_pages":2}"#)
        }
    });
    let m = Http::new(&api).models("t", 5).unwrap();
    h.join().unwrap();
    assert_eq!(m.len(), 2);
}

#[test]
fn downloads_are_https_or_the_loopback_stand_in_and_size_and_status_are_checked() {
    let http = Http::new("https://www.tone3000.com/api/v1");
    assert!(http
        .download_to("t", "http://evil.example/f", Path::new("unused"))
        .err()
        .unwrap()
        .contains("not https"));
    // a link on another host over https does not get the bearer token (the request just fails to connect here)
    let (api, h) = serve(2, |req| {
        assert!(req.to_ascii_lowercase().contains("authorization: bearer t"));
        if req.starts_with("GET /api/v1/missing") {
            json_reply(404, "")
        } else {
            (200, "application/octet-stream", "data".into())
        }
    });
    let http = Http::new(&api);
    let base = api.trim_end_matches("/api/v1");
    let dir = tempfile::tempdir().unwrap();
    let dest = dir.path().join("f.part");
    assert_eq!(
        http.download_to("t", &format!("{base}/f"), &dest).unwrap(),
        4
    );
    assert_eq!(std::fs::read(&dest).unwrap(), b"data");
    let gone = dir.path().join("gone.part");
    assert!(http
        .download_to("t", &format!("{base}/api/v1/missing"), &gone)
        .err()
        .unwrap()
        .contains("HTTP 404"));
    assert!(!gone.exists());
    h.join().unwrap();
}

#[test]
fn save_model_explains_each_way_a_download_can_fail() {
    let tmp = tempfile::tempdir().unwrap();
    // a tone in a format the pedal cannot use
    let (api, h) = serve(1, |_| json_reply(200, r#"{"title":"T","format":"aidax"}"#));
    let e = save_model(&Http::new(&api), "t", tmp.path(), 1, 2)
        .err()
        .unwrap();
    h.join().unwrap();
    assert!(e.contains("only NAM models and IRs"), "{e}");
    // the model is not in the tone
    let (api, h) = serve(2, |req| {
        if req.contains("/tones/1") {
            json_reply(200, r#"{"title":"T","format":"nam"}"#)
        } else {
            json_reply(200, r#"{"data":[{"id":3}],"total_pages":1}"#)
        }
    });
    let e = save_model(&Http::new(&api), "t", tmp.path(), 1, 2)
        .err()
        .unwrap();
    h.join().unwrap();
    assert!(e.contains("not part of this tone"), "{e}");
    // no download link
    let (api, h) = serve(2, |req| {
        if req.contains("/tones/1") {
            json_reply(200, r#"{"title":"T","format":"nam"}"#)
        } else {
            json_reply(200, r#"{"data":[{"id":2}]}"#)
        }
    });
    let e = save_model(&Http::new(&api), "t", tmp.path(), 1, 2)
        .err()
        .unwrap();
    h.join().unwrap();
    assert!(e.contains("no download link"), "{e}");
}

#[test]
fn a_known_tone_is_not_fetched_again_and_a_bad_file_leaves_nothing_behind() {
    let tmp = tempfile::tempdir().unwrap();
    // only the file itself is requested: the tone and its models came from the screen
    let (api, h) = serve(2, |_| (200, "audio/wav", "RIFFxxxxWAVEdata".into()));
    let base = api.trim_end_matches("/api/v1").to_string();
    let known = || Selection {
        tone: json!({"title": "Solo", "format": "ir"}),
        models: vec![json!({"id": 2, "name": "Solo", "model_url": format!("{base}/f.wav")})],
    };
    let item = save_model_from(&Http::new(&api), "t", tmp.path(), 1, 2, Some(known())).unwrap();
    assert_eq!((item.kind.as_str(), item.bytes), ("irs", 16));
    assert_eq!(
        std::fs::read(tmp.path().join("irs").join(&item.file))
            .unwrap()
            .len(),
        16
    );
    // a NAM tone whose file is not a NAM: refused, and the partial file is removed
    let mut bad = known();
    bad.tone = json!({"title": "Amp", "format": "nam"});
    let e = save_model_from(&Http::new(&api), "t", tmp.path(), 1, 2, Some(bad)).unwrap_err();
    assert!(e.contains("not a .nam file"), "{e}");
    assert!(std::fs::read_dir(tmp.path().join("models"))
        .unwrap()
        .next()
        .is_none());
    h.join().unwrap();
}

#[test]
fn save_model_names_a_model_after_the_tone_when_it_has_no_own_name() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, h) = serve(3, |req| {
        if req.contains("/tones/1") {
            json_reply(
                200,
                r#"{"title":"Solo","format":"ir","user":{"display_name":"Zed"}}"#,
            )
        } else if req.contains("/models?") {
            let base = req
                .lines()
                .find(|l| l.to_ascii_lowercase().starts_with("host:"))
                .unwrap();
            let host = base.split_once(':').unwrap().1.trim();
            json_reply(
                200,
                &format!(
                    r#"{{"data":[{{"id":2,"name":"Solo","model_url":"http://{host}/f.wav"}}],"total_pages":1}}"#
                ),
            )
        } else {
            (200, "audio/wav", "RIFFxxxxWAVEdata".into())
        }
    });
    let item = save_model(&Http::new(&api), "t", tmp.path(), 1, 2).unwrap();
    h.join().unwrap();
    assert_eq!(item.id, "irs/Solo [2].wav");
    assert_eq!(item.meta.unwrap()["creator"], "Zed");
}

#[test]
fn a_session_is_saved_owner_only_loaded_once_and_removed_on_sign_out() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("tone3000");
    let st = Tone3000State::default();
    // nothing stored yet
    let s = status_in(&dir, &st, true).unwrap();
    assert!(s.configured && !s.signed_in && s.user.is_null());
    assert!(s.library_dir.ends_with("library"));
    sign_out_in(&dir, &st).unwrap(); // nothing to remove is fine

    let stored = session(now() + 1000, "r");
    save_session(&dir, &stored).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(session_path(&dir))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o077, 0, "tokens are owner-only");
    }
    let st = Tone3000State::default();
    let s = status_in(&dir, &st, false).unwrap();
    assert!(!s.configured && s.signed_in);
    assert_eq!(s.user["username"], "zed");
    // loaded once: a change on disk is not read again
    std::fs::remove_file(session_path(&dir)).unwrap();
    assert!(status_in(&dir, &st, false).unwrap().signed_in);
    save_session(&dir, &stored).unwrap();
    sign_out_in(&dir, &st).unwrap();
    assert!(!session_path(&dir).exists());
    assert!(!status_in(&dir, &st, false).unwrap().signed_in);
    // a session file that is not JSON counts as signed out
    std::fs::write(session_path(&dir), b"nope").unwrap();
    assert!(
        !status_in(&dir, &Tone3000State::default(), false)
            .unwrap()
            .signed_in
    );
    // a folder where the file should be cannot be removed
    std::fs::remove_file(session_path(&dir)).unwrap();
    std::fs::create_dir(session_path(&dir)).unwrap();
    assert!(sign_out_in(&dir, &st).is_err());
    assert!(save_session(&dir, &stored).is_err());
}

#[test]
fn a_fresh_token_is_reused_and_an_old_one_is_refreshed_or_dropped() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_path_buf();
    let http = Http::new("http://127.0.0.1:1/api/v1");
    let st = Tone3000State::default();
    assert!(fresh_token_in(&dir, &st, &http, None)
        .err()
        .unwrap()
        .contains("Sign in to TONE3000 first"));

    save_session(&dir, &session(now() + 3600, "r")).unwrap();
    let st = Tone3000State::default();
    assert_eq!(fresh_token_in(&dir, &st, &http, None).unwrap(), "old-token");

    // about to expire, and this build has no key
    save_session(&dir, &session(now() + 10, "r")).unwrap();
    let st = Tone3000State::default();
    assert!(fresh_token_in(&dir, &st, &http, None)
        .err()
        .unwrap()
        .contains("no TONE3000 key"));

    // refresh works; a reply with no refresh token keeps the old one and the profile
    let (api, h) = serve(1, |req| {
        assert!(req.contains("grant_type=refresh_token") && req.contains("refresh_token=r"));
        json_reply(200, r#"{"access_token":"new-token","expires_in":3600}"#)
    });
    let st = Tone3000State::default();
    let t = fresh_token_in(&dir, &st, &Http::new(&api), Some("cid".into())).unwrap();
    h.join().unwrap();
    assert_eq!(t, "new-token");
    let saved: Session =
        serde_json::from_slice(&std::fs::read(session_path(&dir)).unwrap()).unwrap();
    assert_eq!(
        (
            saved.refresh_token.as_str(),
            saved.user["username"].as_str()
        ),
        ("r", Some("zed"))
    );

    // a refresh the server refuses ends the session
    save_session(&dir, &session(now() + 10, "r")).unwrap();
    let (api, h) = serve(1, |_| json_reply(400, r#"{"error":"invalid_grant"}"#));
    let st = Tone3000State::default();
    let e = fresh_token_in(&dir, &st, &Http::new(&api), Some("cid".into()))
        .err()
        .unwrap();
    h.join().unwrap();
    assert!(e.contains("expired"), "{e}");
    assert!(!session_path(&dir).exists());

    // any other failure is passed on and the session stays
    save_session(&dir, &session(now() + 10, "r")).unwrap();
    let (api, h) = serve(1, |_| json_reply(500, "{}"));
    let st = Tone3000State::default();
    let e = fresh_token_in(&dir, &st, &Http::new(&api), Some("cid".into()))
        .err()
        .unwrap();
    h.join().unwrap();
    assert!(e.contains("HTTP 500"), "{e}");
    assert!(session_path(&dir).exists());
}

#[test]
fn finishing_a_sign_in_stores_the_session_and_can_return_the_picked_tone() {
    let tmp = tempfile::tempdir().unwrap();
    let st = Tone3000State::default();
    let http = Http::new("http://127.0.0.1:1/api/v1");
    let opts = SignInOpts::default();
    let cb = |code: Option<&str>, error: Option<&str>| Callback {
        code: code.map(Into::into),
        error: error.map(Into::into),
        ..Default::default()
    };
    let e = finish_sign_in(
        &http,
        "c",
        cb(None, Some("access_denied")),
        "v",
        &opts,
        tmp.path(),
        &st,
    );
    assert_eq!(e.err().unwrap(), "You declined the sign-in.");
    let e = finish_sign_in(
        &http,
        "c",
        cb(None, Some("boom")),
        "v",
        &opts,
        tmp.path(),
        &st,
    );
    assert!(e.err().unwrap().contains("(boom)"));
    // the window was closed before signing in
    assert!(
        finish_sign_in(&http, "c", cb(None, None), "v", &opts, tmp.path(), &st)
            .unwrap()
            .is_none()
    );

    let script = |req: &str| -> Reply {
        if req.starts_with("POST /api/v1/oauth/token") {
            assert!(
                req.contains("code_verifier=v") && req.contains("grant_type=authorization_code")
            );
            json_reply(
                200,
                r#"{"access_token":"tok","refresh_token":"r","expires_in":3600}"#,
            )
        } else if req.starts_with("GET /api/v1/user") {
            json_reply(
                200,
                r#"{"username":"zed","display_name":"Zed","avatar_url":"a","url":"u","email":"secret"}"#,
            )
        } else if req.starts_with("GET /api/v1/tones/5") {
            json_reply(200, r#"{"id":5,"title":"T"}"#)
        } else if req.starts_with("GET /api/v1/models") {
            json_reply(200, r#"{"data":[{"id":1}],"total_pages":1}"#)
        } else {
            panic!("unexpected {req}")
        }
    };
    // plain sign-in: token + profile, no tone
    let (api, h) = serve(2, script);
    let r = finish_sign_in(
        &Http::new(&api),
        "c",
        cb(Some("code"), None),
        "v",
        &opts,
        tmp.path(),
        &st,
    )
    .unwrap();
    h.join().unwrap();
    assert!(r.is_none());
    assert!(st
        .session
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .user
        .get("email")
        .is_none());
    assert!(session_path(tmp.path()).exists());
    // tone pick
    let (api, h) = serve(4, script);
    let pick = SignInOpts {
        select: true,
        ..Default::default()
    };
    let mut c = cb(Some("code"), None);
    c.tone_id = Some(5);
    let r = finish_sign_in(&Http::new(&api), "c", c, "v", &pick, tmp.path(), &st)
        .unwrap()
        .unwrap();
    h.join().unwrap();
    assert_eq!((r.tone["title"].as_str(), r.models.len()), (Some("T"), 1));
}

#[test]
fn tone_list_requests_are_built_per_tab() {
    let none = None;
    assert_eq!(
        tones_request("favorites", " ", &none, 0).unwrap(),
        "/tones/favorited?page=1&page_size=24"
    );
    assert!(tones_request("created", "", &none, 5000)
        .unwrap()
        .contains("page=1000"));
    assert!(tones_request("downloaded", "", &none, 2)
        .unwrap()
        .starts_with("/tones/downloaded"));
    assert_eq!(
        tones_request("search", " big amp ", &Some("ir".into()), 1).unwrap(),
        "/tones/search?page=1&page_size=24&query=big%20amp&format=ir"
    );
    assert!(!tones_request("favorites", "x", &Some("ir".into()), 1)
        .unwrap()
        .contains("format"));
    assert!(!tones_request("search", "x", &Some("mp3".into()), 1)
        .unwrap()
        .contains("format"));
    assert!(tones_request("nope", "", &none, 1).is_err());
}

#[test]
fn library_files_are_deleted_with_their_source_and_only_inside_the_library() {
    let tmp = tempfile::tempdir().unwrap();
    let models = tmp.path().join("models");
    std::fs::create_dir_all(&models).unwrap();
    std::fs::write(models.join("a.nam"), b"{}").unwrap();
    std::fs::write(models.join("a.nam.json"), b"{}").unwrap();
    library_delete_in(tmp.path(), "models/a.nam").unwrap();
    assert!(!models.join("a.nam").exists() && !models.join("a.nam.json").exists());
    assert!(library_delete_in(tmp.path(), "models/a.nam").is_err()); // already gone
    assert_eq!(
        library_delete_in(tmp.path(), "../x/a.nam").err().unwrap(),
        "Not a library file."
    );
}

#[test]
fn only_tone3000_pages_open_and_the_rest_is_refused_before_any_browser_starts() {
    assert!(tone3000_open_url("https://evil.example/".into()).is_err());
    assert!(tone3000_open_url("https://www.tone3000.com/a b".into()).is_err());
    assert!(sanitize("").eq("tone") && sanitize("...").eq("tone"));
    assert_eq!(origin("no-scheme/path"), "no-scheme");
}

#[test]
fn odd_callbacks_and_escapes() {
    let cb = parse_callback(
        "GET /callback?state=S&canceled=true&tone_id=x&junk HTTP/1.1",
        "S",
    )
    .unwrap();
    assert!(cb.canceled && cb.tone_id.is_none() && cb.code.is_none());
    assert!(parse_callback("POST /callback?state=S HTTP/1.1", "S").is_none());
    assert!(parse_callback("", "S").is_none());
    assert!(parse_callback("GET", "S").is_none());
    assert_eq!(dec("100%"), "100%");
    assert_eq!(dec("%zz1"), "%zz1");
    assert_eq!(dec("a+b%2Fc"), "a b/c");
    // an error redirect answers with the failure page
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let t = std::thread::spawn(move || {
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            c,
            "GET /callback?error=access_denied&state=S HTTP/1.1\r\n\r\n"
        )
        .unwrap();
        let mut out = String::new();
        let _ = c.read_to_string(&mut out);
        out
    });
    let cb = wait_for_callback(&l, "S", &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
    assert!(t.join().unwrap().contains("did not sign you in"));
    assert_eq!(cb.error.as_deref(), Some("access_denied"));
}

// ---- the work behind the commands, and the commands themselves on the mock runtime ----

use crate::command_tests::{mock_app, run};

/// A state whose API client talks to `api`, with a still-valid saved session in `dir`.
fn signed_in_state(api: &str, dir: &Path) -> Tone3000State {
    save_session(dir, &session(now() + 3600, "r")).unwrap();
    Tone3000State {
        http: Http::new(api),
        ..Default::default()
    }
}

/// The `host:port` a request was sent to.
fn host_of(req: &str) -> String {
    let line = req
        .lines()
        .find(|l| l.to_ascii_lowercase().starts_with("host:"))
        .unwrap();
    line.split_once(':').unwrap().1.trim().to_string()
}

#[test]
fn tone_lists_tones_and_downloads_use_the_saved_session() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, h) = serve(4, |req| {
        assert!(req.to_ascii_lowercase().contains("bearer old-token"));
        if req.starts_with("GET /api/v1/tones/favorited") {
            json_reply(200, r#"{"data":[{"id":5}]}"#)
        } else if req.starts_with("GET /api/v1/tones/5") {
            json_reply(200, r#"{"id":5,"title":"T","format":"nam"}"#)
        } else if req.starts_with("GET /api/v1/models") {
            let model = format!(
                r#"{{"data":[{{"id":1,"name":"M","model_url":"http://{}/f.nam"}}],"total_pages":1}}"#,
                host_of(req)
            );
            json_reply(200, &model)
        } else {
            (200, "application/octet-stream", "{\"weights\":[]}".into())
        }
    });
    let st = signed_in_state(&api, tmp.path());
    let list = tones_in(tmp.path(), &st, None, "/tones/favorited?page=1").unwrap();
    assert_eq!(list["data"][0]["id"], 5);
    let sel = tone_in(tmp.path(), &st, None, 5).unwrap();
    assert_eq!(sel.models.len(), 1);
    // the tone just looked at is remembered, so the download asks only for the file
    let item = download_in(tmp.path(), &st, None, 5, 1).unwrap();
    h.join().unwrap();
    assert_eq!(
        (item.kind.as_str(), item.file.as_str()),
        ("models", "T - M [1].nam")
    );
    assert!(library_dir(tmp.path()).join(&item.id).exists());
}

#[test]
fn tone_requests_need_a_sign_in_first() {
    let tmp = tempfile::tempdir().unwrap();
    let st = Tone3000State::default();
    for e in [
        tones_in(tmp.path(), &st, None, "/tones/search")
            .err()
            .unwrap(),
        tone_in(tmp.path(), &st, None, 1).err().unwrap(),
        download_in(tmp.path(), &st, None, 1, 1).err().unwrap(),
    ] {
        assert_eq!(e, "Sign in to TONE3000 first.");
    }
}

#[test]
fn the_sign_in_slot_is_taken_once_and_handed_back() {
    let st = Tone3000State::default();
    let first = run(claim_sign_in(&st)).unwrap();
    assert!(st.signing_in.load(Ordering::SeqCst));
    // another sign-in is told to end, and takes over once the first has let go
    std::thread::scope(|s| {
        s.spawn(|| {
            std::thread::sleep(Duration::from_millis(120));
            drop(first);
        });
        let second = run(claim_sign_in(&st)).unwrap();
        assert!(st.signing_in.load(Ordering::SeqCst) && !st.cancel.load(Ordering::SeqCst));
        // a first sign-in that never lets go is given up on, and the new one is refused
        let e = run(claim_sign_in(&st)).err().unwrap();
        assert!(e.contains("Already waiting"), "{e}");
        assert!(st.cancel.load(Ordering::SeqCst));
        drop(second);
    });
    assert!(!st.signing_in.load(Ordering::SeqCst));
}

#[test]
fn a_sign_in_shows_the_page_waits_for_the_redirect_and_stores_the_session() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, h) = serve(2, |req| {
        if req.starts_with("POST /api/v1/oauth/token") {
            json_reply(
                200,
                r#"{"access_token":"tok","refresh_token":"r","expires_in":3600}"#,
            )
        } else {
            json_reply(200, r#"{"username":"zed"}"#)
        }
    });
    let st = Tone3000State {
        http: Http::new(&api),
        ..Default::default()
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let closed = AtomicBool::new(false);
    let r = sign_in_blocking(
        "cid",
        &SignInOpts::default(),
        &st,
        listener,
        Duration::from_secs(10),
        |url| {
            assert!(url.contains("client_id=cid") && url.contains("code_challenge_method=S256"));
            let state = url.split("state=").nth(1).unwrap().to_string();
            std::thread::spawn(move || {
                let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(c, "GET /callback?code=abc&state={state} HTTP/1.1\r\n\r\n").unwrap();
                let mut out = String::new();
                let _ = c.read_to_string(&mut out);
            });
            Ok(())
        },
        || closed.store(true, Ordering::SeqCst),
        || Ok(tmp.path().to_path_buf()),
    );
    h.join().unwrap();
    assert!(r.unwrap().is_none());
    assert!(closed.load(Ordering::SeqCst) && session_path(tmp.path()).exists());
    assert!(st.session.lock().unwrap().is_some());
}

#[test]
fn a_sign_in_that_cannot_open_or_is_cancelled_stops_without_exchanging_anything() {
    let st = Tone3000State::default();
    let l = || TcpListener::bind("127.0.0.1:0").unwrap();
    let never = || -> Result<PathBuf, String> { panic!("no folder is needed") };
    let e = sign_in_blocking(
        "c",
        &SignInOpts::default(),
        &st,
        l(),
        Duration::from_secs(1),
        |_| Err("no browser".into()),
        || panic!("nothing was opened"),
        never,
    );
    assert_eq!(e.err().unwrap(), "no browser");
    st.cancel.store(true, Ordering::SeqCst);
    let closed = AtomicBool::new(false);
    let e = sign_in_blocking(
        "c",
        &SignInOpts::default(),
        &st,
        l(),
        Duration::from_secs(5),
        |_| Ok(()),
        || closed.store(true, Ordering::SeqCst),
        never,
    );
    assert!(e.err().unwrap().contains("cancelled"));
    assert!(closed.load(Ordering::SeqCst));
}

/// Removes the app-data folder a mock app resolved, when the test ends.
struct RemoveOnDrop(PathBuf);
impl Drop for RemoveOnDrop {
    fn drop(&mut self) {
        // only ever a folder this test run named itself
        if self
            .0
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("test.stompstation."))
        {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[test]
fn the_library_and_account_commands_work_on_an_empty_app_folder() {
    let app = mock_app();
    let h = || app.handle().clone();
    let _cleanup = RemoveOnDrop(base_dir(&h()).unwrap().parent().unwrap().to_path_buf());
    let status = run(tone3000_status(h())).unwrap();
    assert!(!status.signed_in && status.library_dir.ends_with("library"));
    assert!(run(tone3000_library(h())).unwrap().is_empty());
    assert!(run(tone3000_library_delete(h(), "models/none.nam".into())).is_err());
    assert!(run(tone3000_library_delete(h(), "../x".into())).is_err());
    tone3000_sign_out(h(), app.state()).unwrap();
    tone3000_cancel_sign_in(app.state());
    assert!(app.state::<Tone3000State>().cancel.load(Ordering::SeqCst));
    // nothing is fetched without a session, and a bad tab is refused before that
    let e = run(tone3000_tones(h(), "nope".into(), String::new(), None, 1)).unwrap_err();
    assert_eq!(e, "unknown tab");
    let e = run(tone3000_tones(h(), "search".into(), "amp".into(), None, 1)).unwrap_err();
    assert_eq!(e, "Sign in to TONE3000 first.");
    assert!(run(tone3000_tone(h(), 1)).is_err());
    assert!(run(tone3000_download(h(), 1, 2)).is_err());
    assert!(tone3000_open_url("https://example.com/x".into()).is_err());
}

#[test]
fn a_library_ir_goes_to_the_pedal_through_the_upload_command() {
    use crate::session::AppState;
    let app = mock_app();
    let h = || app.handle().clone();
    let base = base_dir(&h()).unwrap();
    let _cleanup = RemoveOnDrop(base.parent().unwrap().to_path_buf());
    let irs = library_dir(&base).join("irs");
    std::fs::create_dir_all(&irs).unwrap();
    std::fs::write(irs.join("click.wav"), crate::tests::click_wav()).unwrap();
    assert_eq!(
        library_ir_bytes(&h(), "irs/click.wav").unwrap(),
        crate::tests::click_wav()
    );
    assert!(library_ir_bytes(&h(), "models/click.nam").is_err());
    assert!(run(tone3000_library(h())).unwrap().len() == 1);

    run(crate::connect("sim".into(), None, h())).unwrap();
    let free = {
        let st = app.state::<AppState>();
        let g = st.0.lock().unwrap();
        let list = g.as_ref().unwrap().tree.get("root\\ir_list").unwrap();
        list.value
            .as_array()
            .unwrap()
            .iter()
            .position(|n| n == "")
            .unwrap()
    };
    let ch = run(crate::upload_ir(
        free,
        "Click".into(),
        "irs/click.wav".into(),
        h(),
    ))
    .unwrap();
    assert!(ch.iter().any(|c| c.path == "root\\ir_list"));
    assert!(run(crate::upload_ir(
        free + 1,
        "Gone".into(),
        "irs/gone.wav".into(),
        h()
    ))
    .is_err());
    run(tone3000_library_delete(h(), "irs/click.wav".into())).unwrap();
    assert!(run(tone3000_library(h())).unwrap().is_empty());
}

#[test]
fn import_sorts_files_by_extension_and_never_overwrites() {
    let src = tempfile::tempdir().unwrap();
    let lib = tempfile::tempdir().unwrap();
    let wav = b"RIFF\x24\0\0\0WAVEfmt ";
    std::fs::write(src.path().join("amp.NAM"), b" {\"version\":\"0.5\"}").unwrap();
    std::fs::write(src.path().join("cab.wav"), wav).unwrap();
    std::fs::write(src.path().join("notes.txt"), b"hi").unwrap();
    std::fs::write(src.path().join("fake.nam"), b"<html>").unwrap();
    let paths: Vec<PathBuf> = ["amp.NAM", "cab.wav", "notes.txt", "fake.nam", "gone.wav"]
        .iter()
        .map(|f| src.path().join(f))
        .collect();
    let r = import_files_in(lib.path(), &paths);
    let ids: Vec<&str> = r.added.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, ["models/amp.nam", "irs/cab.wav"]);
    assert_eq!(r.skipped.len(), 3);
    assert!(r.skipped.iter().any(|s| s.file == "notes.txt"));
    assert!(r
        .skipped
        .iter()
        .any(|s| s.reason == "Not a valid .nam file."));
    // Importing again keeps the first copy and adds a second under a new name.
    let r2 = import_files_in(lib.path(), &paths[1..2]);
    assert_eq!(r2.added[0].id, "irs/cab (2).wav");
    assert_eq!(list_library(lib.path()).len(), 3);
    // No part files are left behind.
    assert!(std::fs::read_dir(lib.path().join("irs"))
        .unwrap()
        .all(|e| !e.unwrap().file_name().to_string_lossy().starts_with('.')));
}

#[test]
fn import_reads_models_and_irs_out_of_a_zip_wherever_they_sit_and_ignores_the_rest() {
    use std::io::Write;
    let tmp = tempfile::tempdir().unwrap();
    let lib = tempfile::tempdir().unwrap();
    let zip_path = tmp.path().join("pack.zip");
    {
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
        let o = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        let wav = b"RIFF\x24\0\0\0WAVEfmt ";
        for (name, body) in [
            ("Pack/48k/Cab A.wav", &wav[..]),
            ("Pack/amps/Amp.NAM", &b"{\"version\":\"0.5\"}"[..]),
            ("../../evil.nam", &b"{}"[..]),
            ("Pack/readme.txt", &b"hello"[..]),
            ("__MACOSX/Pack/._Amp.nam", &b"junk"[..]),
            ("Pack/bad.wav", &b"not a wav"[..]),
        ] {
            z.start_file(name, o).unwrap();
            z.write_all(body).unwrap();
        }
        z.finish().unwrap();
    }
    std::fs::write(tmp.path().join("broken.zip"), b"PK nope").unwrap();
    let r = import_files_in(
        lib.path(),
        &[zip_path.clone(), tmp.path().join("broken.zip")],
    );
    let mut ids: Vec<&str> = r.added.iter().map(|i| i.id.as_str()).collect();
    ids.sort();
    // each file goes in the folder it sat in, or one named after the zip
    assert_eq!(
        ids,
        [
            "irs/48k/Cab A.wav",
            "models/amps/Amp.nam",
            "models/pack/evil.nam"
        ]
    );
    assert_eq!(r.skipped.len(), 2, "{:?}", r.skipped);
    assert!(r.skipped.iter().any(|s| s.file == "pack.zip: bad.wav"));
    assert!(r.skipped.iter().any(|s| s.file == "broken.zip"));
    // nothing escaped the library folder
    assert!(!lib.path().parent().unwrap().join("evil.nam").exists());
    // the same zip again adds copies under new names
    let r2 = import_files_in(lib.path(), &[zip_path]);
    assert!(r2.added.iter().any(|i| i.id == "irs/48k/Cab A (2).wav"));
}

#[test]
fn a_zip_with_no_models_or_irs_is_reported_instead_of_silently_adding_nothing() {
    use std::io::Write;
    let tmp = tempfile::tempdir().unwrap();
    let lib = tempfile::tempdir().unwrap();
    let zip_path = tmp.path().join("presets.zip");
    {
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("a.stomppreset.json", o).unwrap();
        z.write_all(b"{}").unwrap();
        z.finish().unwrap();
    }
    let r = import_files_in(lib.path(), &[zip_path]);
    assert!(r.added.is_empty());
    assert_eq!(r.skipped.len(), 1, "{:?}", r.skipped);
    assert_eq!(r.skipped[0].file, "presets.zip");
    assert!(r.skipped[0].reason.contains("No .nam models or .wav IRs"));
}

#[test]
fn zips_inside_zips_are_opened_a_few_levels_deep_and_named_by_where_they_were() {
    use std::io::Write;
    let tmp = tempfile::tempdir().unwrap();
    let lib = tempfile::tempdir().unwrap();
    let make = |entries: &[(&str, Vec<u8>)]| -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let o = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for (n, b) in entries {
                z.start_file(*n, o).unwrap();
                z.write_all(b).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    };
    let nam = br#"{"version":"0.5"}"#.to_vec();
    let wav = b"RIFF\x24\0\0\0WAVEfmt ".to_vec();
    let deep = make(&[("deep.nam", nam.clone())]);
    let deeper = make(&[("x.zip", make(&[("y.zip", deep)]))]); // outer > Deep > x > y: one level too many
    let inner_a = make(&[("Amps/A.nam", nam.clone()), ("notes.txt", b"hi".to_vec())]);
    let inner_b = make(&[
        ("Cab.wav", wav),
        ("empty.zip", make(&[("r.txt", b"x".to_vec())])),
    ]);
    let outer = make(&[
        ("A1 Pack.zip", inner_a),
        ("__MACOSX/._A1 Pack.zip", b"junk".to_vec()),
        ("B.zip", inner_b),
        ("Deep.zip", deeper),
        ("Broken.zip", b"PK nope".to_vec()),
    ]);
    let path = tmp.path().join("all.zip");
    std::fs::write(&path, outer).unwrap();
    let r = import_files_in(lib.path(), &[path]);
    let mut ids: Vec<&str> = r.added.iter().map(|i| i.id.as_str()).collect();
    ids.sort();
    assert_eq!(
        ids,
        ["irs/B/Cab.wav", "models/Amps/A.nam"],
        "{:?}",
        r.skipped
    );
    let skipped: Vec<&str> = r.skipped.iter().map(|s| s.file.as_str()).collect();
    assert!(
        skipped.contains(&"all.zip › B.zip › empty.zip"),
        "{skipped:?}"
    ); // a zip inside with nothing in it
    assert!(skipped.contains(&"all.zip: Broken.zip"), "{skipped:?}");
    assert!(
        r.skipped
            .iter()
            .any(|s| s.reason.contains("nested too deeply")),
        "{:?}",
        r.skipped
    );
}

#[test]
fn files_move_between_folders_with_their_details_and_empty_folders_go() {
    let lib = tempfile::tempdir().unwrap();
    let models = lib.path().join("models");
    std::fs::create_dir_all(&models).unwrap();
    std::fs::write(models.join("A.nam"), b"{\"version\":\"0.5\"}").unwrap();
    std::fs::write(models.join("A.nam.json"), b"{\"title\":\"A\"}").unwrap();
    std::fs::write(models.join("B.nam"), b"{\"version\":\"0.5\"}").unwrap();
    // into a new folder
    let m = move_in(lib.path(), "models/A.nam", "Fender").unwrap();
    assert_eq!(
        (m.id.as_str(), m.folder.as_str()),
        ("models/Fender/A.nam", "Fender")
    );
    assert!(m.meta.is_some(), "the details file moved with it");
    assert!(!models.join("A.nam").exists() && !models.join("A.nam.json").exists());
    // another with the same name lands beside it as (2)
    std::fs::write(models.join("A.nam"), b"{}").unwrap();
    let m2 = move_in(lib.path(), "models/A.nam", "Fender").unwrap();
    assert_eq!(m2.id, "models/Fender/A (2).nam");
    // listing finds both folders' files
    let ids: Vec<String> = list_library(lib.path()).into_iter().map(|i| i.id).collect();
    assert_eq!(
        ids,
        [
            "models/B.nam",
            "models/Fender/A (2).nam",
            "models/Fender/A.nam"
        ]
    );
    // back to the top; the folder goes when it empties
    move_in(lib.path(), "models/Fender/A (2).nam", "").unwrap();
    assert!(models.join("Fender").exists());
    library_delete_in(lib.path(), "models/Fender/A.nam").unwrap();
    assert!(
        !models.join("Fender").exists(),
        "an empty folder is removed"
    );
    // bad names and ids are refused
    assert!(move_in(lib.path(), "models/B.nam", "..").is_err());
    assert!(move_in(lib.path(), "models/../B.nam", "x").is_err());
    assert!(move_in(lib.path(), "models/Nope.nam", "x").is_err());
}
