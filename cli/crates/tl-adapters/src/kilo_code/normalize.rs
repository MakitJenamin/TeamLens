//! Chuyển bản ghi `session`/`message`/`part` của `kilo.db` thành [`NormalizedSession`].
//!
//! Kiểu dữ liệu lấy từ `packages/schema/src/v1/session.ts` của Kilo-Org/kilocode (định dạng
//! message v1 của opencode). Chưa kiểm trên log thật.
//!
//! - Message `user` → turn `prompt`: ghép các part `text` không `synthetic`/`ignored` (part
//!   `synthetic` là nội dung Kilo tự chèn, vd. file đính kèm). Part `file` có `mime`
//!   `image/*` → đếm vào `attachments`. Part `compaction`, `subtask`, `agent` bỏ (bản tóm tắt
//!   nằm ở message assistant `summary`, việc của subagent nằm ở session con).
//! - Message `assistant`: `modelID` → `model`, `variant` → `reasoning_effort`. Part `text` →
//!   turn `reply`; part `tool` → turn `tool_call` rồi (khi đã xong) turn `tool_result`;
//!   `reasoning`, `step-start`, `step-finish`, `snapshot`, `patch`, `retry`, `file` bỏ.
//!   Message có `summary: true` là bản tóm tắt khi nén ngữ cảnh → một turn `compaction`.
//!   `error.name = "MessageAbortedError"` → turn cuối của message là `interrupted`.
//! - Token: `tokens` của message (tổng các bước) gắn vào turn assistant đầu tiên của message;
//!   `output` gồm cả `reasoning`; `input` không gồm phần đọc/ghi cache. Không có chỗ cho
//!   `cost` trong schema v1 nên bỏ.
//! - Tool: `state.status` `completed` → `ok`, `error` → `error`, `pending`/`running` → chưa
//!   có kết quả. `state.input` là input; output là `state.output` hoặc `state.error`. Diff lấy
//!   từ `state.metadata` mà tool của Kilo tự tính ([`tool_diff`]).
//! - Thư mục làm việc: cột `session.directory`, trống thì `path.cwd` của message assistant
//!   đầu tiên. Kilo lưu đường dẫn Windows dạng `C:/a/b` → đổi về `C:\a\b`.
//! - Bản ghi hỏng (data không phải JSON), role/loại part lạ, part của message không có →
//!   `parse_warnings`.

use std::collections::HashMap;
use std::path::PathBuf;

use chrono::{DateTime, TimeZone, Utc};
use serde_json::{json, Map, Value};
use tl_core::session::{
    AgentKind, Attachment, AttachmentKind, Diff, NormalizedSession, Output, Role, Session, Tool,
    ToolStatus, Turn, TurnKind, Usage,
};

use crate::codex::patch;
use crate::RawEvent;

/// Chuẩn hóa session `id`. Không có bản ghi `session` hoặc không có turn nào → `None`.
pub(crate) fn normalize(id: &str, events: &[RawEvent]) -> Option<NormalizedSession> {
    let mut warnings = 0u32;
    let mut session = None;
    let mut messages: Vec<(&str, i64, &Value)> = Vec::new();
    let mut parts: HashMap<&str, Vec<&Value>> = HashMap::new();
    for e in events {
        let v = &e.value;
        let str_of = |k: &str| v.get(k).and_then(Value::as_str);
        match str_of("table") {
            Some("session") => session = Some(v),
            Some("message") => match (str_of("id"), v.get("data")) {
                (Some(mid), Some(data)) => {
                    let created = v.get("time_created").and_then(Value::as_i64).unwrap_or(0);
                    messages.push((mid, created, data));
                }
                _ => warnings += 1,
            },
            Some("part") => match (str_of("message_id"), v.get("data")) {
                (Some(mid), Some(data)) => parts.entry(mid).or_default().push(data),
                _ => warnings += 1,
            },
            _ => warnings += 1,
        }
    }
    let session = session?;

    let mut b = Builder {
        warnings,
        ..Builder::default()
    };
    for (mid, created, data) in &messages {
        let message_parts = parts.remove(mid).unwrap_or_default();
        b.message(data, *created, &message_parts);
    }
    // Part của message không có (message bị xóa dở, hoặc dòng message hỏng).
    b.warnings += u32::try_from(parts.values().map(Vec::len).sum::<usize>()).unwrap_or(u32::MAX);

    let cwd = session
        .get("directory")
        .and_then(Value::as_str)
        .and_then(platform_path)
        .or_else(|| b.first_cwd.take());
    b.finish(id, session, cwd)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    /// `path.cwd` của message assistant đầu tiên.
    first_cwd: Option<PathBuf>,
    warnings: u32,
}

impl Builder {
    fn message(&mut self, data: &Value, created: i64, parts: &[&Value]) {
        let ts = data
            .pointer("/time/created")
            .and_then(Value::as_i64)
            .and_then(millis)
            .or_else(|| millis(created));
        let Some(ts) = ts else {
            self.warnings += 1;
            return;
        };
        match data.get("role").and_then(Value::as_str) {
            Some("user") => self.user(parts, ts),
            Some("assistant") => self.assistant(data, parts, ts),
            _ => self.warnings += 1,
        }
    }

    fn user(&mut self, parts: &[&Value], ts: DateTime<Utc>) {
        let mut texts = Vec::new();
        let mut images = 0u32;
        for part in parts {
            match part_type(part) {
                Some("text") => {
                    let flag = |k: &str| part.get(k).and_then(Value::as_bool) == Some(true);
                    if flag("synthetic") || flag("ignored") {
                        continue;
                    }
                    if let Some(t) = part.get("text").and_then(Value::as_str) {
                        texts.push(t.trim());
                    }
                }
                Some("file") => {
                    let mime = part.get("mime").and_then(Value::as_str).unwrap_or("");
                    if mime.starts_with("image/") {
                        images += 1;
                    }
                }
                Some("compaction" | "subtask" | "agent") => {}
                _ => self.warnings += 1,
            }
        }
        let text = texts
            .into_iter()
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        if text.is_empty() && images == 0 {
            return;
        }
        let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
        turn.text = Some(text).filter(|t| !t.is_empty());
        if images > 0 {
            turn.attachments.push(Attachment {
                kind: AttachmentKind::Image,
                count: images,
            });
        }
        self.turns.push(turn);
    }

    fn assistant(&mut self, data: &Value, parts: &[&Value], ts: DateTime<Utc>) {
        if self.first_cwd.is_none() {
            self.first_cwd = data
                .pointer("/path/cwd")
                .and_then(Value::as_str)
                .and_then(platform_path);
        }
        let first = self.turns.len();
        if data.get("summary").and_then(Value::as_bool) == Some(true) {
            let text = texts_of(parts);
            let mut turn = Turn::new(0, Role::System, TurnKind::Compaction, ts);
            turn.text = Some(text).filter(|t| !t.trim().is_empty());
            self.turns.push(turn);
            return;
        }
        let model = data
            .get("modelID")
            .and_then(Value::as_str)
            .filter(|m| !m.trim().is_empty())
            .map(|m| m.chars().take(128).collect::<String>());
        let effort = data
            .get("variant")
            .and_then(Value::as_str)
            .filter(|v| !v.trim().is_empty())
            .map(|v| v.chars().take(32).collect::<String>());
        let assistant_turn = |kind: TurnKind, ts: DateTime<Utc>| {
            let mut turn = Turn::new(0, Role::Assistant, kind, ts);
            if let Some(model) = &model {
                turn.model = Some(Some(model.clone()));
                turn.reasoning_effort = Some(effort.clone());
            }
            turn
        };
        for part in parts {
            match part_type(part) {
                Some("text") => {
                    let text = part.get("text").and_then(Value::as_str).unwrap_or("");
                    if text.trim().is_empty() {
                        continue;
                    }
                    let at = part
                        .pointer("/time/start")
                        .and_then(Value::as_i64)
                        .and_then(millis)
                        .unwrap_or(ts);
                    let mut turn = assistant_turn(TurnKind::Reply, at);
                    turn.text = Some(text.to_owned());
                    self.turns.push(turn);
                }
                Some("tool") => self.tool(part, ts, &assistant_turn),
                Some(
                    "reasoning" | "step-start" | "step-finish" | "snapshot" | "patch" | "retry"
                    | "file" | "agent" | "compaction" | "subtask",
                ) => {}
                _ => self.warnings += 1,
            }
        }
        let produced = first < self.turns.len();
        if let (Some(usage), true) = (parse_usage(data), produced) {
            if let Some(turn) = self.turns[first..]
                .iter_mut()
                .find(|t| t.role == Role::Assistant)
            {
                turn.usage = Some(usage);
            }
        }
        let aborted =
            data.pointer("/error/name").and_then(Value::as_str) == Some("MessageAbortedError");
        if aborted && produced {
            if let Some(last) = self.turns.last_mut() {
                last.interrupted = Some(true);
            }
        }
    }

    fn tool(
        &mut self,
        part: &Value,
        ts: DateTime<Utc>,
        assistant_turn: &dyn Fn(TurnKind, DateTime<Utc>) -> Turn,
    ) {
        let Some(name) = part
            .get("tool")
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty())
        else {
            self.warnings += 1;
            return;
        };
        let state = part.get("state").unwrap_or(&Value::Null);
        let time = |k: &str| {
            state
                .pointer(&format!("/time/{k}"))
                .and_then(Value::as_i64)
                .and_then(millis)
        };
        let status = match state.get("status").and_then(Value::as_str) {
            Some("completed") => Some(ToolStatus::Ok),
            Some("error") => Some(ToolStatus::Error),
            Some("pending" | "running") => None,
            _ => {
                self.warnings += 1;
                None
            }
        };
        let started = time("start").unwrap_or(ts);
        let mut call = assistant_turn(TurnKind::ToolCall, started);
        if status == Some(ToolStatus::Ok) {
            call.diff = tool_diff(name, state);
        }
        call.tool = Some(Tool {
            name: name.to_owned(),
            input: state.get("input").and_then(Value::as_object).cloned(),
            status,
        });
        self.turns.push(call);

        let Some(status) = status else {
            return;
        };
        let text = match status {
            ToolStatus::Ok => state.get("output"),
            ToolStatus::Error => state.get("error"),
        }
        .and_then(Value::as_str)
        .unwrap_or("");
        let mut result = Turn::new(
            0,
            Role::User,
            TurnKind::ToolResult,
            time("end").unwrap_or(started),
        );
        result.tool = Some(Tool {
            name: name.to_owned(),
            input: None,
            status: Some(status),
        });
        result.output = Some(Output {
            text: text.to_owned(),
            truncated: false,
            original_bytes: None,
        });
        self.turns.push(result);
    }

    fn finish(
        mut self,
        id: &str,
        session: &Value,
        cwd: Option<PathBuf>,
    ) -> Option<NormalizedSession> {
        // Thứ tự theo thời gian; turn cùng lúc giữ thứ tự ghi (sort ổn định).
        self.turns.sort_by_key(|t| t.ts);
        let started_at = self.turns.first()?.ts;
        let ended_at = self.turns.iter().map(|t| t.ts).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        let str_of = |k: &str| {
            session
                .get(k)
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
        };
        Some(NormalizedSession {
            cwd,
            session: Session {
                source_id: AgentKind::KiloCode.source_id(id),
                agent: AgentKind::KiloCode,
                agent_version: str_of("version").map(|v| v.chars().take(64).collect()),
                repo_remote: String::new(),
                branch: None,
                cwd_relative: None,
                started_at,
                ended_at,
                parent_source_id: str_of("parent_id").map(|p| AgentKind::KiloCode.source_id(p)),
                permission_mode: None,
                instruction_files: None,
            },
            turns: self.turns,
            parse_warnings: self.warnings,
        })
    }
}

fn part_type(part: &Value) -> Option<&str> {
    part.get("type").and_then(Value::as_str)
}

/// Text của các part `text` không `synthetic`, nối bằng dòng trống.
fn texts_of(parts: &[&Value]) -> String {
    parts
        .iter()
        .filter(|p| part_type(p) == Some("text"))
        .filter(|p| p.get("synthetic").and_then(Value::as_bool) != Some(true))
        .filter_map(|p| p.get("text").and_then(Value::as_str))
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn millis(ms: i64) -> Option<DateTime<Utc>> {
    (ms > 0).then(|| Utc.timestamp_millis_opt(ms).single())?
}

/// Đường dẫn Kilo lưu (`C:/a/b` trên Windows) → đường dẫn của máy (`C:\a\b`). Rỗng → `None`.
fn platform_path(p: &str) -> Option<PathBuf> {
    let p = p.trim();
    if p.is_empty() {
        return None;
    }
    let b = p.as_bytes();
    let windows = (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'/')
        || p.starts_with("//");
    Some(PathBuf::from(if windows {
        p.replace('/', "\\")
    } else {
        p.to_owned()
    }))
}

/// Token của message assistant. Toàn số 0 (message chưa xong) → `None`.
fn parse_usage(data: &Value) -> Option<Usage> {
    let tokens = data.get("tokens")?;
    let num = |p: &str| {
        tokens
            .pointer(p)
            .and_then(Value::as_f64)
            .map_or(0, |n| n.max(0.0) as u64)
    };
    let usage = Usage {
        input: num("/input"),
        output: num("/output") + num("/reasoning"),
        cache_read: Some(num("/cache/read")),
        cache_write: Some(num("/cache/write")),
        estimated: None,
    };
    let any =
        usage.input + usage.output + usage.cache_read.unwrap_or(0) + usage.cache_write.unwrap_or(0);
    (any > 0).then_some(usage)
}

/// Diff của tool sửa file thành công, từ `state.metadata` do Kilo tự tính (có số dòng thật):
///
/// - `edit`, `write`: `metadata.filediff = { file, patch, additions, deletions }` (bản cũ:
///   `metadata.filepath` + `metadata.diff`).
/// - `apply_patch`: `metadata.files[] = { filePath, movePath?, patch, ... }`.
///
/// `patch` là output của `createTwoFilesPatch` (có dòng `Index:`, `===`, `---`, `+++`): chỉ giữ
/// từ hunk `@@` đầu tiên, rồi ghép nhiều file như adapter Codex ([`patch::from_changes`]).
/// Patch rỗng (file quá lớn, Kilo không tính) → không có diff.
fn tool_diff(name: &str, state: &Value) -> Option<Diff> {
    let meta = state.get("metadata")?;
    let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(str::to_owned);
    let files: Vec<(String, String)> = match name {
        "edit" | "write" => {
            let file = meta
                .get("filediff")
                .and_then(|fd| Some((text(fd, "file")?, text(fd, "patch")?)))
                .or_else(|| Some((text(meta, "filepath")?, text(meta, "diff")?)));
            file.into_iter().collect()
        }
        "apply_patch" => meta
            .get("files")?
            .as_array()?
            .iter()
            .filter_map(|f| {
                let path = text(f, "movePath").or_else(|| text(f, "filePath"))?;
                Some((path, text(f, "patch")?))
            })
            .collect(),
        _ => return None,
    };
    let mut changes = Map::new();
    for (path, unified) in files {
        let hunks = hunks_only(&unified);
        if !hunks.is_empty() {
            changes.insert(path, json!({ "type": "update", "unified_diff": hunks }));
        }
    }
    patch::from_changes(&changes, None)
}

/// Bỏ phần header của unified diff (mọi dòng trước hunk `@@` đầu tiên).
fn hunks_only(unified: &str) -> String {
    match unified
        .find("\n@@")
        .map(|i| i + 1)
        .or_else(|| unified.starts_with("@@").then_some(0))
    {
        Some(start) => unified[start..].to_owned(),
        None => String::new(),
    }
}
