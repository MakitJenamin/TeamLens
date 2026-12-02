//! Test tích hợp `tl preview` với adapter Kiro: fixture tổng hợp của tl-adapters chép vào
//! thư mục giả (`KIRO_HOME`), `workspacePaths` đổi sang một repo git giả trong phạm vi. Kiểm
//! tra: tìm session theo `source_id` (cả log subagent `kiro:<id>:<sub>`) và theo đường dẫn (chọn
//! đúng adapter dù adapter Claude Code đứng trước), payload đúng schema v1, không còn đường
//! dẫn tuyệt đối, nội dung ghi vào `.env` bị che.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
use teamlens::commands::preview::{self, PreviewArgs};
use teamlens::config::Config;
use teamlens::consent::{self, ProjectConsent};
use teamlens::context::AppContext;
use teamlens::pipeline::prepare::PrepareOptions;
use teamlens::sync::Sources;
use tempfile::TempDir;
use tl_adapters::claude_code::ClaudeCodeAdapter;
use tl_adapters::kiro::{source_key, KiroAdapter};
use tl_adapters::Adapter;
use tl_platform::{CredentialStore, MemoryCredentialStore};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TOKEN: &str = "tld_test_token_k1";
const MAIN: &str = "sess_7f3a9c1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b";
const SUB: &str = "subexec_5d6e7f80";
/// `cwd` của fixture.
const FIXTURE_CWD: &str = r"C:\Users\dev\work\shop";

struct Env {
    dir: TempDir,
    main_log: PathBuf,
    shop: PathBuf,
}

fn fixture_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../tl-adapters/tests/fixtures/kiro/1.4.154")
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let shop = dir.path().join("work").join("shop");
        fs::create_dir_all(shop.join(".git")).unwrap();
        fs::write(
            shop.join(".git/config"),
            "[remote \"origin\"]\n\turl = https://github.com/acme/shop.git\n",
        )
        .unwrap();
        fs::write(shop.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let shop_s = shop.to_string_lossy().to_string();
        let rewrite = |s: &str| s.replace(FIXTURE_CWD, &shop_s);
        let kiro = dir.path().join("kiro");
        copy_tree(&fixture_root(), &kiro, &rewrite);
        let main_log = KiroAdapter::new(&kiro)
            .discover()
            .into_iter()
            .map(|f| f.path)
            .find(|p| p.ends_with(Path::new(MAIN).join("messages.jsonl")))
            .unwrap();
        Env {
            dir,
            main_log,
            shop,
        }
    }

    fn sources(&self) -> Sources {
        Sources {
            adapters: vec![
                Box::new(ClaudeCodeAdapter::new(self.dir.path().join("claude"))),
                Box::new(KiroAdapter::new(self.dir.path().join("kiro"))),
            ],
            prepare: PrepareOptions {
                home_dir: Some(self.dir.path().join("home").to_string_lossy().into()),
                user_name: Some("dev".into()),
                host_name: Some("MAY-TEST".into()),
                ..Default::default()
            },
        }
    }

    fn ctx(&self, server: &str) -> AppContext {
        let config_path = self.dir.path().join("teamlens/config.toml");
        let mut config = Config {
            server_url: Some(server.to_owned()),
            ..Default::default()
        };
        consent::record(
            &mut config,
            server,
            ProjectConsent {
                project_id: "proj-acme".into(),
                project_slug: "acme".into(),
                project_name: "Acme".into(),
                text_version: "2026-11-26".into(),
                backfill: true,
                accepted_at: chrono::Utc::now(),
            },
        );
        config.save(&config_path).unwrap();
        let creds = MemoryCredentialStore::new();
        creds.set_token(server, TOKEN).unwrap();
        AppContext {
            config_path,
            credentials: Box::new(creds),
            poll_unit: Duration::from_millis(1),
            open_browser: |_| panic!("test không được mở trình duyệt"),
        }
    }
}

/// Chép cả cây thư mục; file `.json`/`.jsonl` đổi mọi chuỗi (giữ nguyên dòng hỏng).
fn copy_tree(src: &Path, dest: &Path, f: &dyn Fn(&str) -> String) {
    fs::create_dir_all(dest).unwrap();
    for entry in fs::read_dir(src).unwrap().flatten() {
        let from = entry.path();
        let to = dest.join(entry.file_name());
        if from.is_dir() {
            copy_tree(&from, &to, f);
            continue;
        }
        let mut out = String::new();
        let text = fs::read_to_string(&from).unwrap();
        let docs: Vec<&str> = if from.extension().is_some_and(|e| e == "jsonl") {
            text.lines().collect()
        } else {
            vec![text.as_str()]
        };
        for doc in docs {
            match serde_json::from_str::<Value>(doc) {
                Ok(mut v) => {
                    map_strings(&mut v, f);
                    out.push_str(&serde_json::to_string(&v).unwrap());
                }
                Err(_) => out.push_str(doc),
            }
            out.push('\n');
        }
        fs::write(&to, out).unwrap();
    }
}

fn map_strings(v: &mut Value, f: &dyn Fn(&str) -> String) {
    match v {
        Value::String(s) => *s = f(s),
        Value::Array(a) => a.iter_mut().for_each(|x| map_strings(x, f)),
        Value::Object(o) => o.values_mut().for_each(|x| map_strings(x, f)),
        _ => {}
    }
}

async fn server() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/agent/v1/config"))
        .and(header("authorization", format!("Bearer {TOKEN}").as_str()))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "repo_patterns": [{ "project_id": "proj-acme", "pattern": "github.com/acme/*" }],
            "redaction_patterns": [],
            "truncation": {
                "tool_input_bytes": 4096, "output_head_bytes": 2048, "output_tail_bytes": 1024,
                "diff_bytes": 262144, "thinking_bytes": 8192
            },
            "consent_text_version": "2026-11-26",
            "min_cli_version": "0.1.0"
        })))
        .mount(&server)
        .await;
    server
}

async fn preview(env: &Env, ctx: &AppContext, arg: &str) -> String {
    let mut out = Vec::new();
    let mut note = Vec::new();
    preview::run_with(
        ctx,
        PreviewArgs {
            session: Some(arg.to_owned()),
        },
        &env.sources(),
        &mut out,
        &mut note,
    )
    .await
    .unwrap();
    String::from_utf8(out).unwrap()
}

fn assert_valid(batch: &Value) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/schema/session.v1.schema.json");
    let schema: Value = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    let validator = jsonschema::options()
        .should_validate_formats(true)
        .build(&schema)
        .unwrap();
    let errors: Vec<String> = validator
        .iter_errors(batch)
        .map(|e| format!("{e} tại {}", e.instance_path()))
        .collect();
    assert!(errors.is_empty(), "batch sai schema: {errors:#?}");
}

fn assert_no_absolute_paths(env: &Env, out: &str) {
    for needle in [
        env.shop.to_string_lossy().as_ref(),
        r"C:\\Users",
        "C:/Users",
    ] {
        assert!(
            !out.contains(needle),
            "payload còn đường dẫn tuyệt đối {needle}"
        );
    }
}

#[tokio::test]
async fn preview_kiro_theo_source_id_va_duong_dan() {
    let env = Env::new();
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let out = preview(&env, &ctx, &format!("kiro:{MAIN}")).await;
    let batch: Value = serde_json::from_str(&out).expect("preview phải in JSON");
    assert_valid(&batch);
    assert_no_absolute_paths(&env, &out);
    let s = &batch["sessions"][0]["session"];
    assert_eq!(s["agent"], "kiro");
    assert_eq!(s["repo_remote"], "github.com/acme/shop");
    assert_eq!(s["permission_mode"], "accept_edits");
    let turns = batch["sessions"][0]["turns"].as_array().unwrap();
    let paths: Vec<&str> = turns
        .iter()
        .filter_map(|t| t.get("diff"))
        .map(|d| d["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["src/cart.py", ".env"]);
    // Nội dung ghi vào `.env` không rời máy.
    assert!(!out.contains("fake-discount-key"), "nội dung .env bị gửi");
    assert!(out.contains("[REDACTED:sensitive_file]"));

    let by_path = preview(&env, &ctx, &env.main_log.to_string_lossy()).await;
    let other: Value = serde_json::from_str(&by_path).unwrap();
    assert_eq!(other["sessions"], batch["sessions"]);
}

#[tokio::test]
async fn preview_kiro_log_subagent() {
    let env = Env::new();
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let out = preview(&env, &ctx, &format!("kiro:{MAIN}:{SUB}")).await;
    let batch: Value = serde_json::from_str(&out).expect("preview phải in JSON");
    assert_valid(&batch);
    let s = &batch["sessions"][0]["session"];
    let main_id = format!("kiro:{}", source_key(MAIN));
    assert_eq!(s["source_id"], format!("{main_id}:{SUB}"));
    assert_eq!(s["parent_source_id"], main_id);
}

/// Session trong kho V2 của Kiro CLI (`sessions\cli\<uuid>.jsonl`, fixture `kiro/cli-v2`).
const CLI_V2: &str = "5b2c8e1a-7d4f-4a3b-9c6e-0f1a2b3c4d5e";

#[tokio::test]
async fn preview_kiro_kho_v2_cua_cli_theo_source_id_va_duong_dan() {
    let env = Env::new();
    let shop_s = env.shop.to_string_lossy().to_string();
    let kiro = env.dir.path().join("kiro");
    copy_tree(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../tl-adapters/tests/fixtures/kiro/cli-v2"),
        &kiro,
        &|s: &str| s.replace(FIXTURE_CWD, &shop_s),
    );
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let out = preview(&env, &ctx, &format!("kiro:{CLI_V2}")).await;
    let batch: Value = serde_json::from_str(&out).expect("preview phải in JSON");
    assert_valid(&batch);
    assert_no_absolute_paths(&env, &out);
    let s = &batch["sessions"][0]["session"];
    assert_eq!(s["source_id"], format!("kiro:{CLI_V2}"));
    assert_eq!(s["agent"], "kiro");
    assert_eq!(s["repo_remote"], "github.com/acme/shop");
    let turns = batch["sessions"][0]["turns"].as_array().unwrap();
    let paths: Vec<&str> = turns
        .iter()
        .filter_map(|t| t.get("diff"))
        .map(|d| d["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["hello.py", "hello.py"]);

    let log = kiro
        .join("sessions")
        .join("cli")
        .join(format!("{CLI_V2}.jsonl"));
    let by_path = preview(&env, &ctx, &log.to_string_lossy()).await;
    let other: Value = serde_json::from_str(&by_path).unwrap();
    assert_eq!(other["sessions"], batch["sessions"]);
}
