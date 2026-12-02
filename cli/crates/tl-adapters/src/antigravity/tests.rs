//! Unit test cho adapter Antigravity: tìm file, id, thư mục làm việc, quy tắc chuẩn hóa.
//! Snapshot trên transcript mẫu nằm ở `tests/antigravity.rs`.

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::{json, Value};
use tl_core::session::{Role, ToolStatus, TurnKind};

use super::workspace::{file_uri_to_path, DB_FILE};
use super::*;

const ID: &str = "0b7c3f8e-1d2a-4c5b-9e6f-112233445566";

fn transcript_path(gemini: &Path, app: &str, id: &str) -> PathBuf {
    gemini
        .join(app)
        .join("brain")
        .join(id)
        .join(".system_generated")
        .join("logs")
        .join(TRANSCRIPT_FILE)
}

fn write_transcript(gemini: &Path, app: &str, id: &str, lines: &[Value]) -> PathBuf {
    let path = transcript_path(gemini, app, id);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
    std::fs::write(&path, body).unwrap();
    path
}

fn write_db(app_dir: &Path, rows: &[(&str, &str)]) {
    std::fs::create_dir_all(app_dir).unwrap();
    let conn = Connection::open(app_dir.join(DB_FILE)).unwrap();
    conn.execute_batch(
        "CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, \
         workspace_uris TEXT NOT NULL, app_data_dir TEXT)",
    )
    .unwrap();
    for (id, uris) in rows {
        conn.execute(
            "INSERT INTO conversation_summaries (conversation_id, title, workspace_uris) \
             VALUES (?1, 't', ?2)",
            [id, uris],
        )
        .unwrap();
    }
}

fn step(ts: &str, source: &str, kind: &str, extra: Value) -> Value {
    let mut v = json!({ "step_index": 0, "source": source, "type": kind, "status": "DONE", "created_at": ts });
    v.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    v
}

fn prompt(ts: &str, content: &str) -> Value {
    step(
        ts,
        "USER_EXPLICIT",
        "USER_INPUT",
        json!({ "content": content }),
    )
}

fn planner(ts: &str, content: &str, calls: Value) -> Value {
    step(
        ts,
        "MODEL",
        "PLANNER_RESPONSE",
        json!({ "content": content, "tool_calls": calls }),
    )
}

/// Chuẩn hóa `lines` như transcript của cuộc hội thoại [`ID`] (không có DB).
fn normalize_lines(lines: &[Value]) -> Vec<NormalizedSession> {
    let dir = tempfile::tempdir().unwrap();
    let path = write_transcript(dir.path(), "antigravity-ide", ID, lines);
    let adapter = AntigravityAdapter::new(dir.path());
    let file = adapter.discover().remove(0);
    assert_eq!(file.path, path);
    let (events, _) = adapter.read_incremental(&file, Offset(0)).unwrap();
    adapter.normalize(&file, events)
}

fn one(lines: &[Value]) -> NormalizedSession {
    let mut sessions = normalize_lines(lines);
    assert_eq!(sessions.len(), 1, "phải ra đúng một session");
    sessions.remove(0)
}

#[test]
fn discovers_full_transcripts_of_every_app() {
    let dir = tempfile::tempdir().unwrap();
    let line = [prompt("2026-10-13T09:00:00Z", "hi")];
    let a = write_transcript(dir.path(), "antigravity", "a", &line);
    let b = write_transcript(dir.path(), "antigravity-cli", "b", &line);
    let c = write_transcript(dir.path(), "antigravity-ide", "c", &line);
    // Bản cắt bớt và bản chép trong `chunks` không phải transcript cần đọc.
    let logs = a.parent().unwrap();
    std::fs::write(logs.join("transcript.jsonl"), "{}\n").unwrap();
    std::fs::create_dir_all(logs.join("chunks/transcript_full")).unwrap();
    std::fs::write(logs.join("chunks/transcript_full/00000000.jsonl"), "{}\n").unwrap();
    // Thư mục brain không có transcript, và app lạ.
    std::fs::create_dir_all(dir.path().join("antigravity/brain/empty")).unwrap();
    write_transcript(dir.path(), "other-app", "d", &line);

    let adapter = AntigravityAdapter::new(dir.path());
    let found: Vec<PathBuf> = adapter.discover().into_iter().map(|f| f.path).collect();
    assert_eq!(found, vec![a, b, c]);
    assert!(adapter
        .discover()
        .iter()
        .all(|f| f.agent == AgentKind::Antigravity && f.size > 0));
    assert_eq!(
        adapter.watch_dirs(),
        APP_DIRS
            .iter()
            .map(|app| dir.path().join(app).join("brain"))
            .collect::<Vec<_>>()
    );
}

#[test]
fn missing_gemini_dir_finds_nothing() {
    assert!(AntigravityAdapter::new("không-có-thư-mục-này")
        .discover()
        .is_empty());
}

#[test]
fn conversation_id_from_path() {
    let path = transcript_path(Path::new(r"C:\Users\dev\.gemini"), "antigravity-cli", ID);
    assert_eq!(AntigravityAdapter::conversation_id(&path), Some(ID));
    let truncated = path.with_file_name("transcript.jsonl");
    assert_eq!(AntigravityAdapter::conversation_id(&truncated), None);
    let elsewhere = Path::new(r"C:\tmp\logs\transcript_full.jsonl");
    assert_eq!(AntigravityAdapter::conversation_id(elsewhere), None);
}

#[test]
fn file_uri_variants() {
    assert_eq!(
        file_uri_to_path("file:///C:/Users/dev/work/shop"),
        Some(PathBuf::from(r"C:\Users\dev\work\shop"))
    );
    assert_eq!(
        file_uri_to_path("file:///c%3A/Users/dev/My%20Shop"),
        Some(PathBuf::from(r"C:\Users\dev\My Shop"))
    );
    assert_eq!(
        file_uri_to_path("file:///d%3A/d%E1%BB%B1%20%C3%A1n"),
        Some(PathBuf::from(r"D:\dự án"))
    );
    assert_eq!(
        file_uri_to_path("file:///home/dev/shop"),
        Some(PathBuf::from("/home/dev/shop"))
    );
    assert_eq!(file_uri_to_path("file://server/share"), None);
    assert_eq!(file_uri_to_path("vscode-remote://wsl/x"), None);
    assert_eq!(file_uri_to_path("file:///C:/bad%zz"), None);
}

#[test]
fn cwd_comes_from_summaries_db() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("antigravity-cli");
    write_db(
        &app,
        &[
            (
                ID,
                r#"["vscode-remote://x","file:///c%3A/Users/dev/work/shop"]"#,
            ),
            ("other", r#"["file:///C:/elsewhere"]"#),
        ],
    );
    write_transcript(
        dir.path(),
        "antigravity-cli",
        ID,
        &[prompt("2026-10-13T09:00:00Z", "hi")],
    );
    let adapter = AntigravityAdapter::new(dir.path());
    let file = adapter.discover().remove(0);
    let (events, _) = adapter.read_incremental(&file, Offset(0)).unwrap();
    let s = adapter.normalize(&file, events).remove(0);
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
    assert_eq!(s.session.source_id, format!("antigravity:{ID}"));
}

#[test]
fn cwd_comes_from_shared_index_of_another_app() {
    // Transcript IDE cũ nằm ở `antigravity-ide\` (không có DB); IDE 1.107 ghi chỉ mục chung
    // ở `antigravity\`. Hội thoại không chạy lệnh nào vẫn có thư mục làm việc.
    let dir = tempfile::tempdir().unwrap();
    write_db(
        &dir.path().join("antigravity"),
        &[(ID, r#"["file:///c%3A/Users/dev/work/shop"]"#)],
    );
    write_db(
        &dir.path().join("antigravity-cli"),
        &[("other", r#"["file:///C:/elsewhere"]"#)],
    );
    write_transcript(
        dir.path(),
        "antigravity-ide",
        ID,
        &[prompt("2026-10-13T09:00:00Z", "hi")],
    );
    let adapter = AntigravityAdapter::new(dir.path());
    let file = adapter.discover().remove(0);
    let (events, _) = adapter.read_incremental(&file, Offset(0)).unwrap();
    let s = adapter.normalize(&file, events).remove(0);
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));
}

#[test]
fn cwd_falls_back_to_first_command_then_none() {
    let call = |cwd: &str| json!([{ "name": "run_command", "args": { "CommandLine": "git status", "Cwd": cwd } }]);
    let s = one(&[
        prompt("2026-10-13T09:00:00Z", "hi"),
        planner("2026-10-13T09:00:01Z", "", call(r"C:\Users\dev\work\shop")),
        planner("2026-10-13T09:00:02Z", "", call(r"C:\other")),
    ]);
    assert_eq!(s.cwd, Some(PathBuf::from(r"C:\Users\dev\work\shop")));

    // Không có DB, không có lệnh: không đoán (pipeline sẽ coi là ngoài phạm vi).
    let s = one(&[prompt("2026-10-13T09:00:00Z", "hi")]);
    assert_eq!(s.cwd, None);
}

#[test]
fn broken_db_means_no_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("antigravity");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::write(app.join(DB_FILE), "không phải sqlite").unwrap();
    write_transcript(
        dir.path(),
        "antigravity",
        ID,
        &[prompt("2026-10-13T09:00:00Z", "hi")],
    );
    let adapter = AntigravityAdapter::new(dir.path());
    let file = adapter.discover().remove(0);
    let (events, _) = adapter.read_incremental(&file, Offset(0)).unwrap();
    assert_eq!(adapter.normalize(&file, events)[0].cwd, None);
}

#[test]
fn prompt_keeps_only_user_request_and_reads_model() {
    let s = one(&[
        prompt(
            "2026-10-13T09:00:00Z",
            "<USER_REQUEST>\n  Sửa lỗi giỏ hàng\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is ...\nActive Document: C:\\Users\\dev\\work\\shop\\cart.ts\n</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection` from None to Gemini 4 Neon (High). No need to acknowledge.\n</USER_SETTINGS_CHANGE>",
        ),
        planner("2026-10-13T09:00:05Z", "Đã sửa.", json!([])),
        prompt("2026-10-13T09:01:00Z", "câu hỏi không có thẻ"),
    ]);
    assert_eq!(s.turns[0].text.as_deref(), Some("Sửa lỗi giỏ hàng"));
    assert_eq!(s.turns[0].model, None);
    assert_eq!(s.turns[1].kind, TurnKind::Reply);
    assert_eq!(s.turns[1].model, Some(Some("Gemini 4 Neon".into())));
    assert_eq!(s.turns[1].reasoning_effort, Some(Some("high".into())));
    assert_eq!(s.turns[2].text.as_deref(), Some("câu hỏi không có thẻ"));
}

#[test]
fn results_pair_with_calls_in_order() {
    let s = one(&[
        prompt("2026-10-13T09:00:00Z", "chạy test"),
        planner(
            "2026-10-13T09:00:01Z",
            "Chạy hai lệnh.",
            json!([
                { "name": "run_command", "args": { "CommandLine": "npm test", "Cwd": "C:\\w", "toolAction": "Run", "toolSummary": "test" } },
                { "name": "view_file", "args": { "AbsolutePath": "C:\\w\\a.ts" } }
            ]),
        ),
        step(
            "2026-10-13T09:00:02Z",
            "MODEL",
            "RUN_COMMAND",
            json!({ "content": "Created At: x\nCompleted At: y\n1 failed", "exit_code": 1 }),
        ),
        step(
            "2026-10-13T09:00:03Z",
            "MODEL",
            "VIEW_FILE",
            json!({ "content": "Created At: x\nconst a = 1;" }),
        ),
    ]);
    let kinds: Vec<TurnKind> = s.turns.iter().map(|t| t.kind).collect();
    assert_eq!(
        kinds,
        vec![
            TurnKind::Prompt,
            TurnKind::Reply,
            TurnKind::ToolCall,
            TurnKind::ToolCall,
            TurnKind::ToolResult,
            TurnKind::ToolResult
        ]
    );
    let run = s.turns[2].tool.as_ref().unwrap();
    assert_eq!(run.name, "run_command");
    assert_eq!(run.status, Some(ToolStatus::Error));
    let input = run.input.as_ref().unwrap();
    assert!(!input.contains_key("toolAction") && !input.contains_key("toolSummary"));
    assert_eq!(input["CommandLine"], "npm test");

    let r = &s.turns[4];
    assert_eq!(r.role, Role::User);
    assert_eq!(r.tool.as_ref().unwrap().name, "run_command");
    assert_eq!(r.tool.as_ref().unwrap().status, Some(ToolStatus::Error));
    assert_eq!(r.output.as_ref().unwrap().text, "1 failed");
    let r = &s.turns[5];
    assert_eq!(r.tool.as_ref().unwrap().name, "view_file");
    assert_eq!(r.tool.as_ref().unwrap().status, Some(ToolStatus::Ok));
    assert_eq!(r.output.as_ref().unwrap().text, "const a = 1;");
    assert_eq!(s.parse_warnings, 0);
    assert_eq!(
        s.turns.iter().map(|t| t.seq).collect::<Vec<_>>(),
        (0..6).collect::<Vec<_>>()
    );
}

#[test]
fn error_message_fails_pending_call_and_is_ignored_otherwise() {
    let s = one(&[
        prompt("2026-10-13T09:00:00Z", "sửa file"),
        step(
            "2026-10-13T09:00:01Z",
            "SYSTEM",
            "ERROR_MESSAGE",
            json!({ "error": "lỗi lạc" }),
        ),
        planner(
            "2026-10-13T09:00:02Z",
            "",
            json!([{ "name": "replace_file_content", "args": { "TargetFile": "C:\\w\\a.ts", "TargetContent": "a", "ReplacementContent": "b" } }]),
        ),
        step(
            "2026-10-13T09:00:03Z",
            "SYSTEM",
            "ERROR_MESSAGE",
            json!({ "content": "x", "error": "target content not found" }),
        ),
    ]);
    assert_eq!(s.turns.len(), 3);
    let call = &s.turns[1];
    assert_eq!(call.tool.as_ref().unwrap().status, Some(ToolStatus::Error));
    // Sửa thất bại: file không đổi nên không có diff.
    assert!(call.diff.is_none());
    let result = &s.turns[2];
    assert_eq!(
        result.output.as_ref().unwrap().text,
        "target content not found"
    );
    assert_eq!(s.parse_warnings, 0);
}

#[test]
fn multi_replace_builds_one_hunk_per_chunk() {
    let s = one(&[
        prompt("2026-10-13T09:00:00Z", "đổi tên"),
        planner(
            "2026-10-13T09:00:01Z",
            "",
            json!([{ "name": "multi_replace_file_content", "args": {
                "TargetFile": "C:\\w\\a.ts",
                "ReplacementChunks": [
                    { "TargetContent": "let a = 1;", "ReplacementContent": "let b = 1;" },
                    { "TargetContent": "use(a);\nlog(a);", "ReplacementContent": "use(b);" }
                ]
            } }]),
        ),
        step(
            "2026-10-13T09:00:02Z",
            "MODEL",
            "CODE_ACTION",
            json!({ "content": "ok" }),
        ),
    ]);
    let diff = s.turns[1].diff.as_ref().unwrap();
    assert_eq!(diff.path, r"C:\w\a.ts");
    assert_eq!((diff.added, diff.removed), (2, 3));
    assert_eq!(diff.patch.matches("@@ ").count(), 2);
}

#[test]
fn call_without_result_stays_open_and_orphan_result_warns() {
    let s = one(&[
        prompt("2026-10-13T09:00:00Z", "xem"),
        planner(
            "2026-10-13T09:00:01Z",
            "",
            json!([{ "name": "list_dir", "args": { "DirectoryPath": "C:\\w" } }]),
        ),
        // Planner mới: list_dir không bao giờ có kết quả.
        planner("2026-10-13T09:00:02Z", "Xong.", json!([])),
        step(
            "2026-10-13T09:00:03Z",
            "MODEL",
            "GREP_SEARCH",
            json!({ "content": "no match" }),
        ),
    ]);
    assert_eq!(s.turns[1].tool.as_ref().unwrap().status, None);
    let orphan = s.turns.last().unwrap();
    assert_eq!(orphan.kind, TurnKind::ToolResult);
    assert_eq!(orphan.tool.as_ref().unwrap().name, "grep_search");
    assert_eq!(s.parse_warnings, 1);
}

#[test]
fn usage_goes_on_first_assistant_turn_of_step() {
    let mut line = planner(
        "2026-10-13T09:00:01Z",
        "Trả lời",
        json!([{ "name": "view_file", "args": {} }]),
    );
    line["input_tokens"] = json!(7500);
    line["output_tokens"] = json!(20);
    line["cache_read_tokens"] = json!(500);
    let s = one(&[prompt("2026-10-13T09:00:00Z", "hỏi"), line]);
    let usage = s.turns[1].usage.as_ref().unwrap();
    assert_eq!(
        (usage.input, usage.output, usage.cache_read),
        (7500, 20, Some(500))
    );
    assert!(s.turns[2].usage.is_none());
}

/// Shape của `agy` 1.5.22 (log thật): hai tool gọi song song, kết quả đều là `GENERIC`,
/// tool sửa file dùng `Path`, id model nằm trên từng bước planner.
#[test]
fn cli_1_5_step_model_and_path_based_edit_tools() {
    let generic =
        |ts: &str, content: &str| step(ts, "MODEL", "GENERIC", json!({ "content": content }));
    let mut first = planner(
        "2026-12-02T10:19:30Z",
        "",
        json!([
            { "name": "read_file", "args": { "Path": "C:\\w\\lib.rs", "StartLine": 1, "EndLine": 10 } },
            { "name": "run_command", "args": { "CommandLine": "git log --oneline -3", "toolSummary": "log" } }
        ]),
    );
    first["model"] = json!("gemini-4-hydrogen-high");
    let mut write = planner(
        "2026-12-02T10:19:38Z",
        "",
        json!([{ "name": "write_file", "args": { "Path": "C:\\w\\a.txt", "Content": "xin chào\n", "Overwrite": false } }]),
    );
    write["model"] = json!("gemini-4-hydrogen-high");
    let mut edit = planner(
        "2026-12-02T10:19:43Z",
        "",
        json!([{ "name": "edit_file", "args": { "Path": "C:\\w\\a.txt", "Target": "xin chào", "Replacement": "xin chào TeamLens" } }]),
    );
    edit["model"] = json!("gemini-4-pro");
    let s = one(&[
        prompt(
            "2026-12-02T10:19:29Z",
            "<USER_REQUEST>\nđọc rồi sửa\n</USER_REQUEST>",
        ),
        first,
        generic(
            "2026-12-02T10:19:32Z",
            "Created At: x\nCompleted At: y\nmod a;",
        ),
        generic(
            "2026-12-02T10:19:33Z",
            "Created At: x\nCompleted At: y\n1eec0c9 feat",
        ),
        write,
        generic(
            "2026-12-02T10:19:40Z",
            "Created At: x\nCompleted At: y\nCreated file",
        ),
        edit,
        generic(
            "2026-12-02T10:19:45Z",
            "Created At: x\nCompleted At: y\nEdited file",
        ),
    ]);
    let names: Vec<_> = s
        .turns
        .iter()
        .map(|t| (t.kind, t.tool.as_ref().map(|x| x.name.as_str())))
        .collect();
    assert_eq!(
        names,
        vec![
            (TurnKind::Prompt, None),
            (TurnKind::ToolCall, Some("read_file")),
            (TurnKind::ToolCall, Some("run_command")),
            (TurnKind::ToolResult, Some("read_file")),
            (TurnKind::ToolResult, Some("run_command")),
            (TurnKind::ToolCall, Some("write_file")),
            (TurnKind::ToolResult, Some("write_file")),
            (TurnKind::ToolCall, Some("edit_file")),
            (TurnKind::ToolResult, Some("edit_file")),
        ]
    );
    assert_eq!(s.turns[4].output.as_ref().unwrap().text, "1eec0c9 feat");
    // Id model: đuôi mức suy luận tách ra; id không có đuôi giữ mức trước đó.
    assert_eq!(s.turns[1].model, Some(Some("gemini-4-hydrogen".into())));
    assert_eq!(s.turns[1].reasoning_effort, Some(Some("high".into())));
    assert_eq!(s.turns[7].model, Some(Some("gemini-4-pro".into())));
    assert_eq!(s.turns[7].reasoning_effort, Some(Some("high".into())));
    let created = s.turns[5].diff.as_ref().unwrap();
    assert_eq!(
        (created.path.as_str(), created.added, created.removed),
        (r"C:\w\a.txt", 1, 0)
    );
    let edited = s.turns[7].diff.as_ref().unwrap();
    assert_eq!((edited.added, edited.removed), (1, 1));
    assert!(edited.patch.contains("+xin chào TeamLens"));
}

#[test]
fn compaction_ignored_and_unknown_steps() {
    let mut no_ts = prompt("bad", "x");
    no_ts["created_at"] = json!("không phải thời gian");
    let dir = tempfile::tempdir().unwrap();
    let path = write_transcript(
        dir.path(),
        "antigravity",
        ID,
        &[
            prompt("2026-10-13T09:00:00Z", "hi"),
            step(
                "2026-10-13T09:00:01Z",
                "SYSTEM",
                "CHECKPOINT",
                json!({ "content": "Tóm tắt" }),
            ),
            step(
                "2026-10-13T09:00:02Z",
                "SYSTEM",
                "CONVERSATION_HISTORY",
                json!({ "content": "..." }),
            ),
            step(
                "2026-10-13T09:00:02Z",
                "SYSTEM",
                "KNOWLEDGE_ARTIFACTS",
                json!({}),
            ),
            step(
                "2026-10-13T09:00:02Z",
                "SYSTEM",
                "SYSTEM_MESSAGE",
                json!({ "content": "..." }),
            ),
            step("2026-10-13T09:00:03Z", "SYSTEM", "NEW_THING", json!({})),
            no_ts,
        ],
    );
    let mut body = std::fs::read_to_string(&path).unwrap();
    body.push_str("{hỏng\n");
    std::fs::write(&path, body).unwrap();
    let adapter = AntigravityAdapter::new(dir.path());
    let file = adapter.discover().remove(0);
    let (events, _) = adapter.read_incremental(&file, Offset(0)).unwrap();
    let s = adapter.normalize(&file, events).remove(0);
    assert_eq!(s.turns.len(), 2);
    assert_eq!(s.turns[1].kind, TurnKind::Compaction);
    assert_eq!(s.turns[1].role, Role::System);
    assert_eq!(s.turns[1].text.as_deref(), Some("Tóm tắt"));
    // Loại lạ + thiếu thời gian + dòng hỏng.
    assert_eq!(s.parse_warnings, 3);
}

#[test]
fn no_turns_no_session() {
    assert!(normalize_lines(&[step(
        "2026-10-13T09:00:00Z",
        "SYSTEM",
        "SYSTEM_MESSAGE",
        json!({})
    )])
    .is_empty());
}

#[test]
fn rerun_from_earlier_step_keeps_both_branches_in_order() {
    let at = |mut v: Value, i: u64| {
        v["step_index"] = json!(i);
        v
    };
    let call = |name: &str| json!([{ "name": name, "args": {} }]);
    let s = one(&[
        at(prompt("2026-10-13T09:00:00Z", "bản đầu"), 1),
        at(planner("2026-10-13T09:00:01Z", "", call("run_command")), 2),
        at(
            step("2026-10-13T09:00:02Z", "MODEL", "RUN_COMMAND", json!({})),
            3,
        ),
        // Người dùng sửa prompt: chạy lại từ bước 1; kết quả ghi trước bước gọi nó.
        at(prompt("2026-10-13T09:01:00Z", "bản sửa"), 1),
        at(
            step("2026-10-13T09:01:02Z", "MODEL", "LIST_DIRECTORY", json!({})),
            3,
        ),
        at(planner("2026-10-13T09:01:01Z", "", call("list_dir")), 2),
    ]);
    let summary: Vec<(TurnKind, String)> = s
        .turns
        .iter()
        .map(|t| {
            let label = t
                .text
                .clone()
                .or_else(|| t.tool.as_ref().map(|x| x.name.clone()))
                .unwrap_or_default();
            (t.kind, label)
        })
        .collect();
    assert_eq!(
        summary,
        vec![
            (TurnKind::Prompt, "bản đầu".into()),
            (TurnKind::ToolCall, "run_command".into()),
            (TurnKind::ToolResult, "run_command".into()),
            (TurnKind::Prompt, "bản sửa".into()),
            (TurnKind::ToolCall, "list_dir".into()),
            (TurnKind::ToolResult, "list_dir".into()),
        ]
    );
    assert_eq!(s.parse_warnings, 0);
}
