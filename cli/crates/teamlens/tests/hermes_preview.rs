//! Test tích hợp `tl preview` với adapter Hermes: dump `state.db` thật của hermes-agent
//! 0.19.0 (fixture của tl-adapters) dựng lại trong home giả, `cwd` trỏ tới repo git giả trong
//! phạm vi. Kiểm tra: tìm session theo `hermes:<id>`, theo đường dẫn `state.db` (chọn đúng
//! adapter Hermes dù adapter Claude Code đứng trước), payload đúng schema v1, không còn đường
//! dẫn tuyệt đối, session có `cwd` ngoài phạm vi thì không gửi.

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
use tl_adapters::hermes::HermesAdapter;
use tl_platform::{CredentialStore, MemoryCredentialStore};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TOKEN: &str = "tld_test_token_hermes";
/// Session tạo file, sửa file, chạy lệnh.
const SESSION: &str = "20261202_183756_c3aabd";
/// Session chỉ có prompt; test đổi `cwd` của nó ra ngoài phạm vi.
const OUTSIDE: &str = "20261202_184042_4295d6";
/// Thư mục làm việc trong fixture.
const FIXTURE_CWD: &str = r"C:\Users\dev\work\shop";

struct Env {
    dir: TempDir,
    db: PathBuf,
    shop: PathBuf,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let shop = dir.path().join("work").join("shop");
        fs::create_dir_all(shop.join(".git")).unwrap();
        fs::write(
            shop.join(".git/config"),
            "[remote \"origin\"]\n\turl = git@github.com:acme/shop.git\n",
        )
        .unwrap();
        fs::write(shop.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();

        let sql = fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../tl-adapters/tests/fixtures/hermes/0.19.0/state.sql"),
        )
        .unwrap();
        let shop_s = shop.to_string_lossy().to_string();
        // Đường dẫn xuất hiện nguyên dạng (cột `cwd`) và dạng escape JSON (trong `content`).
        let sql = sql
            .replace(
                &FIXTURE_CWD.replace('\\', r"\\"),
                &shop_s.replace('\\', r"\\"),
            )
            .replace(FIXTURE_CWD, &shop_s);
        let db = dir.path().join("hermes").join("state.db");
        fs::create_dir_all(db.parent().unwrap()).unwrap();
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(&sql).unwrap();
        let outside = dir.path().join("khac");
        conn.execute(
            "UPDATE sessions SET cwd = ?1 WHERE id = ?2",
            [outside.to_string_lossy().as_ref(), OUTSIDE],
        )
        .unwrap();
        Env { dir, db, shop }
    }

    fn sources(&self) -> Sources {
        Sources {
            adapters: vec![
                Box::new(ClaudeCodeAdapter::new(self.dir.path().join("claude"))),
                Box::new(HermesAdapter::new(vec![self.dir.path().join("hermes")])),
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

/// stdout của `tl preview`.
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

fn source_ids(batch: &Value) -> Vec<&str> {
    batch["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["session"]["source_id"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn preview_finds_hermes_session_by_source_id_and_db_path() {
    let env = Env::new();
    let server = server().await;
    let ctx = env.ctx(&server.uri());

    let out = preview(&env, &ctx, &format!("hermes:{SESSION}")).await;
    let batch: Value = serde_json::from_str(&out).expect("preview phải in JSON");
    assert_valid(&batch);
    assert_eq!(source_ids(&batch), [format!("hermes:{SESSION}")]);
    let s = &batch["sessions"][0]["session"];
    assert_eq!(s["agent"], "hermes");
    assert_eq!(s["repo_remote"], "github.com/acme/shop");
    assert_eq!(s["cwd_relative"], "");
    let turns = batch["sessions"][0]["turns"].as_array().unwrap();
    assert_eq!(
        turns[0]["text"],
        "Viết hàm total cho giỏ hàng, làm tròn 2 chữ số"
    );
    let paths: Vec<&str> = turns
        .iter()
        .filter_map(|t| t["diff"]["path"].as_str())
        .collect();
    assert_eq!(paths, ["cart.py", "cart.py"]);
    for needle in [env.shop.to_string_lossy().as_ref(), r"C:\\Users"] {
        assert!(!out.contains(needle), "payload còn {needle}");
    }

    // Đường dẫn `state.db`: mọi session trong phạm vi của DB, trừ session ngoài phạm vi.
    let all = preview(&env, &ctx, &env.db.to_string_lossy()).await;
    let all: Value = serde_json::from_str(&all).unwrap();
    assert_valid(&all);
    let mut ids = source_ids(&all);
    ids.sort_unstable();
    assert_eq!(
        ids,
        [
            format!("hermes:{SESSION}"),
            "hermes:20261202_184231_2cfe9a".to_owned()
        ]
    );
}

#[tokio::test]
async fn preview_hermes_session_outside_scope_sends_nothing() {
    let env = Env::new();
    let server = server().await;
    let ctx = env.ctx(&server.uri());
    let out = preview(&env, &ctx, &format!("hermes:{OUTSIDE}")).await;
    assert!(out.contains("ngoài phạm vi"), "{out}");
    assert!(!out.contains("Giỏ rỗng"), "không được in nội dung: {out}");
}
