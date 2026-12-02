//! Test tích hợp `tl preview` với adapter Antigravity: transcript mẫu (tổng hợp) của
//! tl-adapters chép vào `.gemini` giả, thư mục làm việc ghi trong `conversation_summaries.db`
//! trỏ tới một repo git giả trong phạm vi.
//! Kiểm tra: tìm session theo `antigravity:<uuid>`, theo uuid, theo đường dẫn transcript
//! (chọn đúng adapter Antigravity dù adapter Claude Code đứng trước), payload đúng schema v1,
//! không còn đường dẫn tuyệt đối, và session không rõ thư mục làm việc thì không gửi.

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
use tl_adapters::antigravity::AntigravityAdapter;
use tl_adapters::claude_code::ClaudeCodeAdapter;
use tl_platform::{CredentialStore, MemoryCredentialStore};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TOKEN: &str = "tld_test_token_antigravity";
const SESSION: &str = "3f1c9a2e-5b7d-4e8f-a1b2-c3d4e5f60718";
/// Thư mục làm việc trong fixture.
const FIXTURE_CWD: &str = r"C:\Users\dev\work\shop";

struct Env {
    dir: TempDir,
    transcript: PathBuf,
    shop: PathBuf,
}

impl Env {
    /// `with_workspace`: có ghi thư mục làm việc vào `conversation_summaries.db` không.
    fn new(with_workspace: bool) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let shop = dir.path().join("work").join("shop");
        fs::create_dir_all(shop.join(".git")).unwrap();
        fs::write(
            shop.join(".git/config"),
            "[remote \"origin\"]\n\turl = git@github.com:acme/shop.git\n",
        )
        .unwrap();
        fs::write(shop.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();

        let rel =
            format!("antigravity-ide/brain/{SESSION}/.system_generated/logs/transcript_full.jsonl");
        let src = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tl-adapters/tests/fixtures/antigravity")
            .join(&rel);
        // Bản CLI: transcript không cho biết thư mục làm việc, chỉ DB có.
        let app = dir.path().join("gemini/antigravity-cli");
        let transcript = app.join(rel.trim_start_matches("antigravity-ide/"));
        fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        let shop_s = shop.to_string_lossy().to_string();
        let shop_url = shop_s.replace('\\', "/");
        let mut out = String::new();
        for line in fs::read_to_string(src).unwrap().lines() {
            let mut v: Value = serde_json::from_str(line).unwrap();
            // Bỏ `Cwd` để thư mục làm việc chỉ còn đến từ DB.
            if let Some(calls) = v.get_mut("tool_calls").and_then(Value::as_array_mut) {
                for call in calls {
                    if let Some(args) = call.get_mut("args").and_then(Value::as_object_mut) {
                        args.remove("Cwd");
                    }
                }
            }
            map_strings(&mut v, &|s| {
                s.replace(FIXTURE_CWD, &shop_s)
                    .replace(&FIXTURE_CWD.replace('\\', "/"), &shop_url)
            });
            out.push_str(&serde_json::to_string(&v).unwrap());
            out.push('\n');
        }
        fs::write(&transcript, out).unwrap();

        let conn = rusqlite::Connection::open(app.join("conversation_summaries.db")).unwrap();
        conn.execute_batch(
            "CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, \
             title TEXT, workspace_uris TEXT NOT NULL, app_data_dir TEXT)",
        )
        .unwrap();
        if with_workspace {
            // Kiểu IDE: ổ đĩa viết thường, `:` mã hóa phần trăm.
            let uri = format!(
                "file:///{}",
                shop_url.replacen(':', "%3A", 1).to_ascii_lowercase()
            );
            conn.execute(
                "INSERT INTO conversation_summaries VALUES (?1, 'x', ?2, NULL)",
                [SESSION, &json!([uri]).to_string()],
            )
            .unwrap();
        }
        Env {
            dir,
            transcript,
            shop,
        }
    }

    fn sources(&self) -> Sources {
        Sources {
            adapters: vec![
                Box::new(ClaudeCodeAdapter::new(self.dir.path().join("claude"))),
                Box::new(AntigravityAdapter::new(self.dir.path().join("gemini"))),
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

/// (stdout, stderr) của `tl preview`.
async fn preview(env: &Env, ctx: &AppContext, arg: Option<String>) -> (String, String) {
    let mut out = Vec::new();
    let mut note = Vec::new();
    preview::run_with(
        ctx,
        PreviewArgs { session: arg },
        &env.sources(),
        &mut out,
        &mut note,
    )
    .await
    .unwrap();
    (
        String::from_utf8(out).unwrap(),
        String::from_utf8(note).unwrap(),
    )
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

#[tokio::test]
async fn preview_finds_antigravity_session_by_source_id_uuid_and_path() {
    let env = Env::new(true);
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let (by_source_id, _) = preview(&env, &ctx, Some(format!("antigravity:{SESSION}"))).await;
    let batch: Value = serde_json::from_str(&by_source_id).expect("preview phải in JSON");
    assert_valid(&batch);
    let s = &batch["sessions"][0]["session"];
    assert_eq!(s["source_id"], format!("antigravity:{SESSION}"));
    assert_eq!(s["agent"], "antigravity");
    assert_eq!(s["repo_remote"], "github.com/acme/shop");
    assert_eq!(s["cwd_relative"], "");
    let turns = batch["sessions"][0]["turns"].as_array().unwrap();
    assert_eq!(
        turns[0]["text"],
        "Giỏ hàng tính sai tổng khi có mã giảm giá, sửa giúp mình"
    );
    let paths: Vec<&str> = turns
        .iter()
        .filter_map(|t| t["diff"]["path"].as_str())
        .collect();
    assert_eq!(paths, ["src/discount.test.ts", "src/cart.ts"]);
    let target = turns
        .iter()
        .find(|t| t["tool"]["name"] == "write_to_file")
        .unwrap();
    assert_eq!(
        target["tool"]["input"]["TargetFile"],
        "src/discount.test.ts"
    );
    for needle in [
        env.shop.to_string_lossy().as_ref(),
        r"C:\\Users",
        "ADDITIONAL_METADATA",
        "Active Document",
    ] {
        assert!(!by_source_id.contains(needle), "payload còn {needle}");
    }

    // Chỉ uuid, hoặc đường dẫn transcript: cùng session (batch_id khác nhau).
    for arg in [
        SESSION.to_owned(),
        env.transcript.to_string_lossy().into_owned(),
    ] {
        let (out, _) = preview(&env, &ctx, Some(arg)).await;
        let other: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(other["sessions"], batch["sessions"]);
    }
}

#[tokio::test]
async fn preview_without_workspace_sends_nothing() {
    let env = Env::new(false);
    let server = server().await;
    let ctx = env.ctx(&server.uri());
    let (out, _) = preview(&env, &ctx, Some(SESSION.to_owned())).await;
    assert!(out.contains("ngoài phạm vi"), "{out}");
    assert!(!out.contains("Giỏ hàng"), "không được in nội dung: {out}");
}
