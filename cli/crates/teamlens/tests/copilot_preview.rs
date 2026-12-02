//! Test tích hợp `tl preview` với adapter Copilot CLI và Copilot VS Code: fixture của
//! tl-adapters chép vào thư mục giả (`COPILOT_HOME`, `%APPDATA%\Code\User`), `cwd` đổi sang
//! một repo git giả trong phạm vi. Kiểm tra: tìm session theo `source_id` và theo đường dẫn
//! (chọn đúng adapter dù adapter Claude Code đứng trước), payload đúng schema v1, không còn
//! đường dẫn tuyệt đối, và sửa file `.env` trong `multi_replace_string_in_file` bị che.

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
use tl_adapters::copilot_cli::CopilotCliAdapter;
use tl_adapters::copilot_vscode::CopilotVscodeAdapter;
use tl_platform::{CredentialStore, MemoryCredentialStore};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TOKEN: &str = "tld_test_token_w1";
const CLI_SESSION: &str = "b75953d0-645b-4dfd-919a-7b27f1ac92f2";
const VSCODE_SESSION: &str = "7c1e2d3f-4a5b-4c6d-8e9f-a0b1c2d3e4f5";
const VSCODE_WS: &str = "9f8e7d6c5b4a39281706f5e4d3c2b1a0";
/// `cwd` của fixture (đã che); VS Code ghi ổ đĩa chữ thường.
const FIXTURE_CWD: &str = r"C:\Users\dev\work\shop";
const FIXTURE_CWD_LOWER: &str = r"c:\Users\dev\work\shop";

struct Env {
    dir: TempDir,
    cli_log: PathBuf,
    vscode_log: PathBuf,
    shop: PathBuf,
}

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../tl-adapters/tests/fixtures")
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
        // Chuỗi JSON lồng (`arguments` của VS Code) chứa đường dẫn đã escape thêm một lần.
        let escaped = |p: &str| p.replace('\\', "\\\\");
        let rewrite = |s: &str| {
            s.replace(FIXTURE_CWD, &shop_s)
                .replace(FIXTURE_CWD_LOWER, &shop_s)
                .replace(&escaped(FIXTURE_CWD_LOWER), &escaped(&shop_s))
        };

        let cli_log = dir
            .path()
            .join("copilot/session-state")
            .join(CLI_SESSION)
            .join("events.jsonl");
        copy_jsonl(
            &fixtures().join(format!(
                "copilot_cli/1.0.118/session-state/{CLI_SESSION}/events.jsonl"
            )),
            &cli_log,
            &rewrite,
        );

        let ws = dir
            .path()
            .join("vscode/User/workspaceStorage")
            .join(VSCODE_WS);
        let vscode_log = ws.join(format!("chatSessions/{VSCODE_SESSION}.jsonl"));
        copy_jsonl(
            &fixtures().join(format!(
                "copilot_vscode/Code/User/workspaceStorage/{VSCODE_WS}/chatSessions/{VSCODE_SESSION}.jsonl"
            )),
            &vscode_log,
            &rewrite,
        );
        let uri = format!("file:///{}", shop_s.replace('\\', "/"));
        fs::write(
            ws.join("workspace.json"),
            json!({ "folder": uri }).to_string(),
        )
        .unwrap();
        Env {
            dir,
            cli_log,
            vscode_log,
            shop,
        }
    }

    fn sources(&self) -> Sources {
        Sources {
            adapters: vec![
                Box::new(ClaudeCodeAdapter::new(self.dir.path().join("claude"))),
                Box::new(CopilotVscodeAdapter::new(vec![self
                    .dir
                    .path()
                    .join("vscode/User")])),
                Box::new(CopilotCliAdapter::new(self.dir.path().join("copilot"))),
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

/// Chép file JSONL, đổi mọi chuỗi (giữ nguyên dòng hỏng).
fn copy_jsonl(src: &Path, dest: &Path, f: &dyn Fn(&str) -> String) {
    fs::create_dir_all(dest.parent().unwrap()).unwrap();
    let mut out = String::new();
    for line in fs::read_to_string(src).unwrap().lines() {
        match serde_json::from_str::<Value>(line) {
            Ok(mut v) => {
                map_strings(&mut v, f);
                out.push_str(&serde_json::to_string(&v).unwrap());
            }
            Err(_) => out.push_str(line),
        }
        out.push('\n');
    }
    fs::write(dest, out).unwrap();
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
        r"c:\\Users",
        "C:/Users",
    ] {
        assert!(
            !out.contains(needle),
            "payload còn đường dẫn tuyệt đối {needle}"
        );
    }
}

#[tokio::test]
async fn preview_copilot_cli_theo_source_id_va_duong_dan() {
    let env = Env::new();
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let out = preview(&env, &ctx, &format!("copilot_cli:{CLI_SESSION}")).await;
    let batch: Value = serde_json::from_str(&out).expect("preview phải in JSON");
    assert_valid(&batch);
    assert_no_absolute_paths(&env, &out);
    let s = &batch["sessions"][0]["session"];
    assert_eq!(s["agent"], "copilot_cli");
    assert_eq!(s["agent_version"], "1.0.118");
    assert_eq!(s["repo_remote"], "github.com/acme/shop");
    let turns = batch["sessions"][0]["turns"].as_array().unwrap();
    let diff = turns.iter().find_map(|t| t.get("diff")).unwrap();
    assert_eq!(diff["path"], "hello.py");

    let by_path = preview(&env, &ctx, &env.cli_log.to_string_lossy()).await;
    let other: Value = serde_json::from_str(&by_path).unwrap();
    assert_eq!(other["sessions"], batch["sessions"]);
}

#[tokio::test]
async fn preview_copilot_vscode_che_file_nhay_cam() {
    let env = Env::new();
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let out = preview(&env, &ctx, &format!("copilot_vscode:{VSCODE_SESSION}")).await;
    let batch: Value = serde_json::from_str(&out).expect("preview phải in JSON");
    assert_valid(&batch);
    assert_no_absolute_paths(&env, &out);
    let s = &batch["sessions"][0]["session"];
    assert_eq!(s["agent"], "copilot_vscode");
    assert_eq!(s["repo_remote"], "github.com/acme/shop");
    let turns = batch["sessions"][0]["turns"].as_array().unwrap();
    let paths: Vec<&str> = turns
        .iter()
        .filter_map(|t| t.get("diff"))
        .map(|d| d["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        paths,
        [
            "src/cart.ts",
            "src/cart.test.ts",
            ".env",
            "src/cart.test.ts"
        ]
    );
    // Nội dung sửa `.env` không rời máy.
    assert!(!out.contains("DISCOUNT_KEY"), "nội dung .env bị gửi");
    assert!(out.contains("[REDACTED:sensitive_file]"));

    let by_path = preview(&env, &ctx, &env.vscode_log.to_string_lossy()).await;
    let other: Value = serde_json::from_str(&by_path).unwrap();
    assert_eq!(other["sessions"], batch["sessions"]);
}
