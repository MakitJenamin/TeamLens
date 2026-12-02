//! Snapshot test adapter Kiro trên fixture tổng hợp (`tests/fixtures/kiro/1.4.154/`, sinh bằng
//! `make_fixture.py` theo schema trong mã Kiro IDE 1.4.154; chưa có log thật).
//!
//! Mỗi file log: `discover` → đọc → `normalize` → so JSON với snapshot, rồi dựng
//! `SessionEnvelope` như pipeline và kiểm tra với `packages/schema/session.v1.schema.json`.
//! Cập nhật snapshot: `cargo insta review` hoặc `INSTA_UPDATE=always`.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tl_adapters::kiro::{KiroAdapter, Store};
use tl_adapters::{Adapter, AgentKind, NormalizedSession, Offset, SourceFile};
use tl_core::paths::PathContext;
use tl_core::session::{IngestBatch, PermissionMode, SessionEnvelope, ToolStatus, TurnKind};

const MAIN: &str = "sess_7f3a9c1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b";
/// `source_id` bỏ tiền tố `sess_`: trùng với bản V2 cùng uuid.
const MAIN_ID: &str = "kiro:7f3a9c1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b";
const SUB: &str = "subexec_5d6e7f80";
const CHILD: &str = "sess_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const GLOBAL: &str = "sess_global01";
const CWD: &str = r"C:\Users\dev\work\shop";

fn adapter() -> KiroAdapter {
    KiroAdapter::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/kiro/1.4.154"))
}

fn files() -> Vec<SourceFile> {
    adapter().discover()
}

fn load(session: &str, sub: Option<&str>) -> NormalizedSession {
    let adapter = adapter();
    let file = files()
        .into_iter()
        .find(|f| {
            let r = KiroAdapter::log_ref(&f.path).unwrap();
            r.session == session && r.sub == sub
        })
        .expect("discover phải thấy file log");
    let (events, next) = adapter.read_incremental(&file, Offset(0)).unwrap();
    assert_eq!(next.0, file.size, "phải đọc hết file");
    let mut sessions = adapter.normalize(&file, events);
    assert_eq!(sessions.len(), 1);
    sessions.remove(0)
}

fn assert_schema_valid(normalized: &NormalizedSession) {
    let ctx = PathContext::new(Some(CWD), Some(r"C:\Users\dev"));
    let mut envelope = SessionEnvelope {
        session: normalized.session.clone(),
        turns: normalized.turns.clone(),
    };
    envelope.session.repo_remote = "github.com/acme/shop".into();
    envelope.session.cwd_relative = Some(String::new());
    for turn in &mut envelope.turns {
        if let Some(diff) = turn.diff.as_mut() {
            diff.path = ctx.relativize_path(&diff.path);
        }
    }
    let batch = IngestBatch::new(uuid::Uuid::nil(), vec![envelope]);
    let schema_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/schema/session.v1.schema.json");
    let schema: Value =
        serde_json::from_str(&std::fs::read_to_string(schema_path).unwrap()).unwrap();
    let validator = jsonschema::options()
        .should_validate_formats(true)
        .build(&schema)
        .unwrap();
    let value = serde_json::to_value(&batch).unwrap();
    let errors: Vec<String> = validator
        .iter_errors(&value)
        .map(|e| format!("{e} tại {}", e.instance_path()))
        .collect();
    assert!(errors.is_empty(), "không hợp lệ: {errors:#?}");
}

fn tools(s: &NormalizedSession) -> Vec<(&str, Option<ToolStatus>)> {
    s.turns
        .iter()
        .filter(|t| t.kind == TurnKind::ToolCall)
        .map(|t| {
            let tool = t.tool.as_ref().unwrap();
            (tool.name.as_str(), tool.status)
        })
        .collect()
}

#[test]
fn discover_bo_ban_v2_da_chep_sang_kas_va_hai_ban_cung_source_id() {
    let names: Vec<PathBuf> = files()
        .iter()
        .map(|f| f.path.strip_prefix(adapter_root()).unwrap().to_path_buf())
        .collect();
    assert_eq!(names.len(), 4, "{names:?}");
    assert!(names.iter().all(|p| !p.starts_with("sessions/cli")));
    assert!(files().iter().all(|f| f.agent == AgentKind::Kiro));

    // Bản V2 (bị bỏ ở `discover`) và bản KAS của nó ra cùng `source_id`: server thay bản V2.
    let path = adapter_root()
        .join("sessions/cli")
        .join("7f3a9c1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b.jsonl");
    assert_eq!(KiroAdapter::log_ref(&path).unwrap().store, Store::CliV2);
    let file = SourceFile {
        agent: AgentKind::Kiro,
        size: std::fs::metadata(&path).unwrap().len(),
        modified: None,
        path,
    };
    let (events, _) = adapter().read_incremental(&file, Offset(0)).unwrap();
    let v2 = adapter().normalize(&file, events);
    assert_eq!(v2.len(), 1);
    assert_eq!(v2[0].session.source_id, MAIN_ID);
    assert_eq!(load(MAIN, None).session.source_id, MAIN_ID);
}

fn adapter_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/kiro/1.4.154")
}

#[test]
fn main_vibe_autopilot_edit_error_cancel() {
    let s = load(MAIN, None);
    assert_schema_valid(&s);
    assert_eq!(s.session.source_id, MAIN_ID);
    assert_eq!(s.cwd.as_deref(), Some(Path::new(CWD)));
    assert_eq!(s.session.permission_mode, Some(PermissionMode::AcceptEdits));
    assert_eq!(s.session.parent_source_id, None);
    assert_eq!(
        tools(&s),
        [
            ("read_file", Some(ToolStatus::Ok)),
            ("str_replace", Some(ToolStatus::Ok)),
            ("fs_write", Some(ToolStatus::Ok)),
            ("execute_pwsh", Some(ToolStatus::Error)),
            ("invoke_sub_agent", Some(ToolStatus::Ok)),
        ]
    );
    // Dòng hỏng và tool_result không có tool_call.
    assert_eq!(s.parse_warnings, 2);
    insta::assert_json_snapshot!("main_vibe_autopilot_edit_error_cancel", s);
}

#[test]
fn sub_execution_la_session_con() {
    let s = load(MAIN, Some(SUB));
    assert_schema_valid(&s);
    assert_eq!(s.session.source_id, format!("{MAIN_ID}:{SUB}"));
    assert_eq!(s.session.parent_source_id.as_deref(), Some(MAIN_ID));
    assert_eq!(tools(&s), [("grep_search", Some(ToolStatus::Ok))]);
    insta::assert_json_snapshot!("sub_execution", s);
}

#[test]
fn child_plan_tool_bi_tu_choi() {
    let s = load(CHILD, None);
    assert_schema_valid(&s);
    assert_eq!(s.session.permission_mode, Some(PermissionMode::Plan));
    assert_eq!(s.session.parent_source_id.as_deref(), Some(MAIN_ID));
    assert_eq!(tools(&s), [("delete_file", Some(ToolStatus::Error))]);
    assert!(s.turns.iter().all(|t| t.model.is_none()), "auto bị bỏ");
    insta::assert_json_snapshot!("child_plan_denied", s);
}

#[test]
fn global_khong_co_cwd() {
    let s = load(GLOBAL, None);
    assert_eq!(s.cwd, None);
    assert_eq!(s.turns.len(), 2);
    assert_eq!(s.parse_warnings, 0);
}
