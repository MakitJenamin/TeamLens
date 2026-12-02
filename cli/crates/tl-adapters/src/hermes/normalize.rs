//! Chuyển một session Hermes (dòng `sessions` + các dòng `messages`, xem [`super::db`]) thành
//! [`NormalizedSession`].
//!
//! Message theo định dạng chat completions của OpenAI, xử lý theo `id` (thứ tự ghi):
//!
//! - `user` → prompt. `content` dạng nhiều phần (ảnh) được Hermes lưu là chuỗi
//!   `\0json:` + JSON mảng `[{type: "text", text}, {type: "image_url", ...}]`: lấy các phần
//!   text, ảnh chỉ đếm vào `attachments`.
//! - `_compressed_summary = 1` (tóm tắt khi Hermes nén ngữ cảnh) → turn `compaction`.
//! - `assistant` → turn `reply` (nếu có `content`) rồi mỗi phần tử `tool_calls`
//!   (`{id, function: {name, arguments}}`, `arguments` là chuỗi JSON) một turn `tool_call`.
//!   `reasoning*` không gửi. Model lấy từ `sessions.model` (model hiện tại của session).
//! - `tool` → `tool_result`, ghép với tool_call qua `tool_call_id`. Kết quả tool của Hermes là
//!   JSON: lỗi khi có `error` khác rỗng hoặc `exit_code` khác 0; text là `error`, không thì
//!   `output`, không thì nguyên `content`.
//! - `system` bỏ có chủ đích. Role lạ, dòng thiếu `timestamp`, `tool_calls` hỏng,
//!   `tool` không ghép được → `parse_warnings`.
//!
//! Message bị Hermes đánh dấu `active = 0` (người dùng `/undo`, nén ngữ cảnh) vẫn được đọc:
//! nó đã xảy ra, và bỏ nó sẽ làm `seq` của các turn sau dịch đi giữa hai lần gửi.
//!
//! Token: Hermes chỉ lưu tổng cả session (`sessions.input_tokens`...), không theo message.
//! Tổng được gắn vào turn assistant cuối cùng; turn đó luôn được gửi lại ở lần sau
//! (`resend_from`), nên khi có turn assistant mới thì turn cũ được ghi lại không còn usage và
//! server không cộng hai lần.
//!
//! Diff dựng từ input của tool sửa file: `write_file {path, content}` (file mới),
//! `patch {path, old_string, new_string}` hoặc `patch {patch}` (định dạng V4A
//! `*** Begin Patch`, như `apply_patch` của Codex). Đường dẫn tương đối ghép với `cwd`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Map, Value};
use tl_core::session::{
    AgentKind, Attachment, AttachmentKind, Diff, NormalizedSession, Output, Role, Session, Tool,
    ToolStatus, Turn, TurnKind, Usage,
};

use crate::claude_code::diff::{created_file, PatchBuilder};
use crate::codex::patch;
use crate::RawEvent;

/// Tiền tố Hermes đặt trước `content` dạng JSON (`_CONTENT_JSON_PREFIX`).
const CONTENT_JSON_PREFIX: &str = "\0json:";

#[derive(Debug, Deserialize)]
struct SessionRow {
    id: String,
    model: Option<String>,
    parent_session_id: Option<String>,
    cwd: Option<String>,
    git_branch: Option<String>,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_read_tokens: Option<u64>,
    cache_write_tokens: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct MessageRow {
    role: String,
    content: Option<String>,
    tool_call_id: Option<String>,
    tool_calls: Option<String>,
    tool_name: Option<String>,
    timestamp: Option<f64>,
    #[serde(rename = "_compressed_summary")]
    compressed_summary: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct Input {
    session: SessionRow,
    messages: Vec<Value>,
}

/// Chuẩn hóa một session. Bản ghi không đúng dạng hoặc không có turn nào → `None`.
pub(crate) fn normalize(event: &RawEvent) -> Option<NormalizedSession> {
    let input = Input::deserialize(&event.value).ok()?;
    let session = input.session;
    let cwd = session
        .cwd
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .map(PathBuf::from);
    let mut b = Builder {
        model: session.model.clone().filter(|m| !m.trim().is_empty()),
        cwd: cwd.clone(),
        ..Builder::default()
    };
    for message in &input.messages {
        match MessageRow::deserialize(message) {
            Ok(row) => b.push(row),
            Err(_) => b.warnings += 1,
        }
    }
    b.finish(session, cwd)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    /// `tool_call_id` → vị trí turn `tool_call` chưa có kết quả.
    pending: HashMap<String, usize>,
    model: Option<String>,
    cwd: Option<PathBuf>,
    warnings: u32,
}

impl Builder {
    fn push(&mut self, row: MessageRow) {
        if row.role == "system" {
            return;
        }
        let Some(ts) = row.timestamp.and_then(timestamp) else {
            self.warnings += 1;
            return;
        };
        if row.compressed_summary.unwrap_or(0) != 0 {
            let (text, _) = content_text(row.content.as_deref());
            let mut turn = Turn::new(0, Role::System, TurnKind::Compaction, ts);
            turn.text = Some(text).filter(|t| !t.trim().is_empty());
            self.turns.push(turn);
            return;
        }
        match row.role.as_str() {
            "user" => self.prompt(&row, ts),
            "assistant" => self.assistant(&row, ts),
            "tool" => self.tool_result(&row, ts),
            _ => self.warnings += 1,
        }
    }

    fn prompt(&mut self, row: &MessageRow, ts: DateTime<Utc>) {
        let (text, images) = content_text(row.content.as_deref());
        let text = text.trim();
        if text.is_empty() && images == 0 {
            return;
        }
        let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
        turn.text = Some(text.to_owned()).filter(|t| !t.is_empty());
        if images > 0 {
            turn.attachments.push(Attachment {
                kind: AttachmentKind::Image,
                count: images,
            });
        }
        self.turns.push(turn);
    }

    fn assistant(&mut self, row: &MessageRow, ts: DateTime<Utc>) {
        let (text, _) = content_text(row.content.as_deref());
        if !text.trim().is_empty() {
            let mut turn = Turn::new(0, Role::Assistant, TurnKind::Reply, ts);
            turn.text = Some(text);
            self.push_assistant(turn);
        }
        let Some(raw) = row.tool_calls.as_deref().filter(|c| !c.trim().is_empty()) else {
            return;
        };
        let Ok(Value::Array(calls)) = serde_json::from_str::<Value>(raw) else {
            self.warnings += 1;
            return;
        };
        for call in &calls {
            let name = call
                .pointer("/function/name")
                .or_else(|| call.get("name"))
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty());
            let Some(name) = name else {
                self.warnings += 1;
                continue;
            };
            let input = call
                .pointer("/function/arguments")
                .or_else(|| call.get("arguments"))
                .and_then(arguments);
            let mut turn = Turn::new(0, Role::Assistant, TurnKind::ToolCall, ts);
            turn.diff = input
                .as_ref()
                .and_then(|i| edit_diff(name, i, self.cwd.as_deref()));
            turn.tool = Some(Tool {
                name: name.to_owned(),
                input,
                status: None,
            });
            let i = self.push_assistant(turn);
            if let Some(id) = call_id(call) {
                self.pending.insert(id, i);
            }
        }
    }

    fn push_assistant(&mut self, mut turn: Turn) -> usize {
        if let Some(model) = &self.model {
            turn.model = Some(Some(model.clone()));
        }
        self.turns.push(turn);
        self.turns.len() - 1
    }

    fn tool_result(&mut self, row: &MessageRow, ts: DateTime<Utc>) {
        let (content, _) = content_text(row.content.as_deref());
        let (status, text) = tool_outcome(&content);
        let call = row
            .tool_call_id
            .as_deref()
            .and_then(pairing_id)
            .and_then(|id| self.pending.remove(&id))
            .map(|i| &mut self.turns[i]);
        let name = match call.and_then(|turn| {
            // Sửa file thất bại thì không có thay đổi nào: bỏ diff dựng từ input.
            if status == ToolStatus::Error {
                turn.diff = None;
            }
            turn.tool.as_mut()
        }) {
            Some(tool) => {
                tool.status = Some(status);
                tool.name.clone()
            }
            None => {
                self.warnings += 1;
                row.tool_name
                    .clone()
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| "unknown".to_owned())
            }
        };
        let mut turn = Turn::new(0, Role::User, TurnKind::ToolResult, ts);
        turn.tool = Some(Tool {
            name,
            input: None,
            status: Some(status),
        });
        turn.output = Some(Output {
            text,
            truncated: false,
            original_bytes: None,
        });
        self.turns.push(turn);
    }

    fn finish(mut self, session: SessionRow, cwd: Option<PathBuf>) -> Option<NormalizedSession> {
        let started_at = self.turns.iter().map(|t| t.ts).min()?;
        let ended_at = self.turns.iter().map(|t| t.ts).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        let usage = Usage {
            input: session.input_tokens.unwrap_or(0),
            output: session.output_tokens.unwrap_or(0),
            cache_read: session.cache_read_tokens,
            cache_write: session.cache_write_tokens,
            estimated: None,
        };
        let has_usage = usage.input > 0 || usage.output > 0;
        if let Some(last) = self
            .turns
            .iter_mut()
            .rev()
            .find(|t| t.role == Role::Assistant)
            .filter(|_| has_usage)
        {
            last.usage = Some(usage);
        }
        let branch = session
            .git_branch
            .filter(|b| !b.trim().is_empty() && b != "HEAD");
        Some(NormalizedSession {
            cwd,
            session: Session {
                source_id: AgentKind::Hermes.source_id(&session.id),
                agent: AgentKind::Hermes,
                agent_version: None,
                repo_remote: String::new(),
                branch,
                cwd_relative: None,
                started_at,
                ended_at,
                parent_source_id: session
                    .parent_session_id
                    .filter(|p| !p.is_empty())
                    .map(|p| AgentKind::Hermes.source_id(&p)),
                permission_mode: None,
                instruction_files: None,
            },
            turns: self.turns,
            parse_warnings: self.warnings,
        })
    }
}

/// Giây Unix (số thực) → thời điểm UTC.
fn timestamp(secs: f64) -> Option<DateTime<Utc>> {
    if !secs.is_finite() || secs < 0.0 {
        return None;
    }
    let whole = secs.trunc();
    let nanos = ((secs - whole) * 1e9).round().min(999_999_999.0);
    // Đã kiểm hữu hạn và không âm; `as` bão hòa nếu quá lớn, chrono trả `None`.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    DateTime::from_timestamp(whole as i64, nanos as u32)
}

/// Text của `content` và số ảnh. `content` dạng `\0json:` + mảng phần → nối các phần text.
fn content_text(content: Option<&str>) -> (String, u32) {
    let Some(content) = content else {
        return (String::new(), 0);
    };
    let Some(json) = content.strip_prefix(CONTENT_JSON_PREFIX) else {
        return (content.to_owned(), 0);
    };
    match serde_json::from_str::<Value>(json) {
        Ok(Value::String(s)) => (s, 0),
        Ok(Value::Array(parts)) => {
            let mut texts = Vec::new();
            let mut images = 0u32;
            for part in &parts {
                match part.get("type").and_then(Value::as_str) {
                    Some("text" | "input_text") => {
                        if let Some(t) = part.get("text").and_then(Value::as_str) {
                            texts.push(t);
                        }
                    }
                    Some("image_url" | "input_image" | "image") => images += 1,
                    _ => {}
                }
            }
            (texts.join("\n"), images)
        }
        _ => (content.to_owned(), 0),
    }
}

/// `arguments` của tool call: chuỗi JSON object hoặc object. Không phải object thì gói vào
/// `{"arguments": ...}` để không mất input.
fn arguments(raw: &Value) -> Option<Map<String, Value>> {
    let value = match raw {
        Value::String(s) if s.trim().is_empty() => return None,
        Value::String(s) => serde_json::from_str(s).unwrap_or_else(|_| raw.clone()),
        other => other.clone(),
    };
    match value {
        Value::Object(map) => Some(map),
        Value::Null => None,
        other => Some(Map::from_iter([("arguments".to_owned(), other)])),
    }
}

/// Id ghép tool call với kết quả: `call_id` (Codex Responses) rồi `id`.
fn call_id(call: &Value) -> Option<String> {
    ["call_id", "id"]
        .iter()
        .find_map(|k| pairing_id(call.get(*k)?.as_str()?))
}

/// Id dạng `call|item` lấy phần trước `|` (như `coalesce_tool_call_id` của Hermes).
fn pairing_id(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let head = raw.split('|').next().unwrap_or(raw).trim();
    let id = if head.is_empty() { raw } else { head };
    (!id.is_empty()).then(|| id.to_owned())
}

/// Trạng thái và text của kết quả tool.
fn tool_outcome(content: &str) -> (ToolStatus, String) {
    let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(content) else {
        return (ToolStatus::Ok, content.to_owned());
    };
    let error = obj
        .get("error")
        .and_then(Value::as_str)
        .filter(|e| !e.trim().is_empty());
    let exit_failed = obj
        .get("exit_code")
        .and_then(Value::as_i64)
        .is_some_and(|c| c != 0);
    let status = if error.is_some() || exit_failed {
        ToolStatus::Error
    } else {
        ToolStatus::Ok
    };
    let text = error
        .or_else(|| obj.get("output").and_then(Value::as_str))
        .map_or_else(|| content.to_owned(), str::to_owned);
    (status, text)
}

/// Diff dựng từ input của tool sửa file (không biết số dòng thật, hunk bắt đầu từ dòng 1).
fn edit_diff(name: &str, input: &Map<String, Value>, cwd: Option<&Path>) -> Option<Diff> {
    let text = |k: &str| input.get(k).and_then(Value::as_str);
    match name {
        "write_file" => created_file(&patch::resolve(cwd, text("path")?), text("content")?),
        "patch" => {
            if let Some(v4a) = text("patch").filter(|p| !p.trim().is_empty()) {
                return patch::from_input(v4a, cwd);
            }
            let mut b = PatchBuilder::default();
            b.replace(text("old_string")?, text("new_string")?);
            b.finish(&patch::resolve(cwd, text("path")?))
        }
        _ => None,
    }
}
