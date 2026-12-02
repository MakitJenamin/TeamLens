//! Chuyển `session.json` + `messages.jsonl` (hoặc `sub-executions\<id>.jsonl`) của Kiro thành
//! [`NormalizedSession`].
//!
//! Định dạng là nội bộ của Kiro (không có tài liệu công khai), lấy từ schema zod trong mã
//! extension `kiro.kiroAgent` 1.1.873 (Kiro IDE 1.4.154). Chưa đối chiếu với log thật.
//!
//! `session.json`: `id`, `title`, `agentMode` (`vibe`, `spec`, `plan`...), `workspacePaths`,
//! `createdAt`, `modelId`, `parentSessionId`, `autopilot`... Dùng `workspacePaths` (đúng một
//! thư mục → `cwd`), `modelId` (model mặc định, bỏ `auto`), `parentSessionId`, `agentMode`
//! = `plan` hoặc `autopilot` (→ `permission_mode`).
//!
//! `messages.jsonl`: mỗi dòng `{ id, timestamp, payload: { type, ... } }`:
//!
//! - `user` → prompt (`content`, ảnh ở `images`). Bỏ dòng do hệ thống chèn
//!   (`_meta.kiro.syntheticUserMessageReason`, `_meta.kiro.notification`, nội dung bắt đầu
//!   bằng `[notification/...]`).
//! - `assistant` → `reply`; `operationType = Summary` → turn `compaction`; `Reasoning` bỏ
//!   (không gửi suy luận).
//! - `tool_call` (`toolCallId`, `toolName`, `args`, `status`) → turn `tool_call`; cùng
//!   `toolCallId` ghi lại thì cập nhật turn cũ. Diff dựng từ input của `str_replace`
//!   (`path`, `oldStr`, `newStr`), `fs_write` (`path`, `text`), `fs_append` (`path`, `text`).
//! - `tool_result` (`toolCallId`, `content`, `success`) → turn `tool_result`; `success = false`
//!   là lỗi và bỏ diff của tool đó. `tool_call` bị từ chối/thất bại mà không có kết quả thì
//!   vẫn đánh dấu lỗi.
//! - `model_route` (`toModel`) đổi model cho các turn sau.
//! - `turn_end` với `stopReason` `cancelled`/`aborted` → turn assistant cuối `interrupted`.
//! - Trong `messages.jsonl`, dòng có `subExecutionId` (việc của subagent) bỏ: Kiro ghi việc của
//!   subagent vào `sub-executions\<subExecutionId>.jsonl`, đọc thành session con
//!   `kiro:<id>:<subExecutionId>` (cùng định dạng dòng, metadata lấy từ `session.json` của cha).
//! - `usage_summary` tính bằng credit, không có token nên không có `usage`. Các loại khác
//!   (`turn_start`, `tombstone`, `ContextualHookInvoked`, `session_metadata`, ...) bỏ có chủ
//!   đích. Dòng hỏng, thiếu `timestamp`/`payload.type`, hoặc bản ghi chính thiếu trường bắt
//!   buộc → `parse_warnings`.

use std::collections::HashMap;
use std::path::PathBuf;

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use tl_core::session::{
    AgentKind, Attachment, AttachmentKind, Diff, NormalizedSession, Output, PermissionMode, Role,
    Session, Tool, ToolStatus, Turn, TurnKind,
};

use super::source_key;
use crate::claude_code::diff::{created_file, PatchBuilder};
use crate::RawEvent;

/// Chuẩn hóa session `id` (`sub`: id của `sub-executions\<sub>.jsonl` khi đọc log subagent).
/// `meta` là nội dung `session.json` (thiếu hoặc hỏng thì `None`). Không có turn nào → `None`.
pub(crate) fn normalize(
    id: &str,
    sub: Option<&str>,
    meta: Option<&Value>,
    events: &[RawEvent],
) -> Option<NormalizedSession> {
    let mut b = Builder {
        model: meta
            .and_then(|m| m.get("modelId"))
            .and_then(Value::as_str)
            .and_then(real_model)
            .map(str::to_owned),
        warnings: u32::from(meta.is_none()),
        keep_sub_rows: sub.is_some(),
        ..Builder::default()
    };
    for event in events {
        b.push(&event.value);
    }
    b.finish(id, sub, meta)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    /// `toolCallId` → vị trí turn `tool_call`.
    calls: HashMap<String, usize>,
    model: Option<String>,
    warnings: u32,
    /// Đọc log subagent: giữ dòng có `subExecutionId`.
    keep_sub_rows: bool,
}

impl Builder {
    fn push(&mut self, line: &Value) {
        let ts = line
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|t| t.with_timezone(&Utc));
        let payload = line.get("payload").and_then(Value::as_object);
        let kind = payload.and_then(|p| p.get("type")).and_then(Value::as_str);
        let (Some(ts), Some(p), Some(kind)) = (ts, payload, kind) else {
            self.warnings += 1;
            return;
        };
        if !self.keep_sub_rows
            && p.get("subExecutionId")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty())
        {
            return;
        }
        match kind {
            "user" => self.user(p, ts),
            "assistant" => self.assistant(p, ts),
            "tool_call" => self.tool_call(p, ts),
            "tool_result" => self.tool_result(p, ts),
            "model_route" => {
                if let Some(model) = str_of(p, "toModel").and_then(real_model) {
                    self.model = Some(model.to_owned());
                }
            }
            "turn_end" => {
                if matches!(str_of(p, "stopReason"), Some("cancelled" | "aborted")) {
                    if let Some(turn) = self
                        .turns
                        .iter_mut()
                        .rev()
                        .find(|t| t.role == Role::Assistant)
                    {
                        turn.interrupted = Some(true);
                    }
                }
            }
            _ => {}
        }
    }

    fn user(&mut self, p: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(text) = str_of(p, "content") else {
            self.warnings += 1;
            return;
        };
        let kiro_meta = p.get("_meta").and_then(|m| m.get("kiro"));
        let synthetic = kiro_meta.is_some_and(|k| {
            k.get("syntheticUserMessageReason").is_some() || k.get("notification").is_some()
        }) || text.trim_start().starts_with("[notification/");
        let images = p
            .get("images")
            .and_then(Value::as_array)
            .map_or(0, Vec::len);
        if synthetic || (text.trim().is_empty() && images == 0) {
            return;
        }
        let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
        turn.text = Some(text.to_owned());
        if images > 0 {
            turn.attachments.push(Attachment {
                kind: AttachmentKind::Image,
                count: u32::try_from(images).unwrap_or(u32::MAX),
            });
        }
        self.turns.push(turn);
    }

    fn assistant(&mut self, p: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(text) = str_of(p, "content") else {
            self.warnings += 1;
            return;
        };
        if text.trim().is_empty() {
            return;
        }
        let turn = match str_of(p, "operationType") {
            Some("Reasoning") => return,
            Some("Summary") => Turn::new(0, Role::System, TurnKind::Compaction, ts),
            _ => self.assistant_turn(TurnKind::Reply, ts),
        };
        let mut turn = turn;
        turn.text = Some(text.to_owned());
        self.turns.push(turn);
    }

    fn assistant_turn(&self, kind: TurnKind, ts: DateTime<Utc>) -> Turn {
        let mut turn = Turn::new(0, Role::Assistant, kind, ts);
        if let Some(model) = &self.model {
            turn.model = Some(Some(model.chars().take(128).collect()));
        }
        turn
    }

    fn tool_call(&mut self, p: &Map<String, Value>, ts: DateTime<Utc>) {
        let (Some(call_id), Some(name)) = (
            str_of(p, "toolCallId"),
            str_of(p, "toolName").filter(|n| !n.is_empty()),
        ) else {
            self.warnings += 1;
            return;
        };
        let input = p.get("args").and_then(Value::as_object).cloned();
        let failed = matches!(str_of(p, "status"), Some("denied" | "failed"));
        if let Some(&i) = self.calls.get(call_id) {
            // Kiro ghi lại tool call khi trạng thái đổi: cập nhật turn đã có.
            let turn = &mut self.turns[i];
            let tool = turn.tool.as_mut().expect("turn tool_call luôn có tool");
            if input.is_some() {
                turn.diff = input.as_ref().and_then(|i| edit_diff(name, i));
                tool.input = input;
            }
            if failed {
                tool.status = Some(ToolStatus::Error);
                turn.diff = None;
            }
            return;
        }
        let mut turn = self.assistant_turn(TurnKind::ToolCall, ts);
        turn.diff = if failed {
            None
        } else {
            input.as_ref().and_then(|i| edit_diff(name, i))
        };
        turn.tool = Some(Tool {
            name: name.to_owned(),
            input,
            status: failed.then_some(ToolStatus::Error),
        });
        self.turns.push(turn);
        self.calls.insert(call_id.to_owned(), self.turns.len() - 1);
    }

    fn tool_result(&mut self, p: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(call) = str_of(p, "toolCallId").and_then(|id| self.calls.get(id).copied()) else {
            self.warnings += 1;
            return;
        };
        let success = p.get("success").and_then(Value::as_bool).unwrap_or(true);
        let status = if success {
            ToolStatus::Ok
        } else {
            ToolStatus::Error
        };
        let call = &mut self.turns[call];
        if status == ToolStatus::Error {
            call.diff = None;
        }
        let tool = call.tool.as_mut().expect("turn tool_call luôn có tool");
        tool.status = Some(status);
        let name = tool.name.clone();
        let mut turn = Turn::new(0, Role::User, TurnKind::ToolResult, ts);
        turn.tool = Some(Tool {
            name,
            input: None,
            status: Some(status),
        });
        turn.output = Some(Output {
            text: str_of(p, "content").unwrap_or("").to_owned(),
            truncated: false,
            original_bytes: None,
        });
        self.turns.push(turn);
    }

    fn finish(
        mut self,
        id: &str,
        sub: Option<&str>,
        meta: Option<&Value>,
    ) -> Option<NormalizedSession> {
        let started_at = self.turns.iter().map(|t| t.ts).min()?;
        let ended_at = self.turns.iter().map(|t| t.ts).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        let meta_str = |k: &str| meta.and_then(|m| m.get(k)).and_then(Value::as_str);
        let cwd = match meta
            .and_then(|m| m.get("workspacePaths"))
            .and_then(Value::as_array)
            .map(Vec::as_slice)
        {
            Some([only]) => only
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .map(PathBuf::from),
            _ => None,
        };
        let permission_mode = if meta_str("agentMode") == Some("plan") {
            Some(PermissionMode::Plan)
        } else {
            match meta
                .and_then(|m| m.get("autopilot"))
                .and_then(Value::as_bool)
            {
                Some(true) => Some(PermissionMode::AcceptEdits),
                Some(false) => Some(PermissionMode::Default),
                None => None,
            }
        };
        let (source_id, parent_source_id) = match sub {
            Some(sub) => (
                AgentKind::Kiro.source_id(&format!("{}:{sub}", source_key(id))),
                Some(AgentKind::Kiro.source_id(source_key(id))),
            ),
            None => (
                AgentKind::Kiro.source_id(source_key(id)),
                meta_str("parentSessionId")
                    .filter(|p| !p.is_empty() && *p != id)
                    .map(|p| AgentKind::Kiro.source_id(source_key(p))),
            ),
        };
        Some(NormalizedSession {
            cwd,
            session: Session {
                source_id,
                agent: AgentKind::Kiro,
                agent_version: None,
                repo_remote: String::new(),
                branch: None,
                cwd_relative: None,
                started_at,
                ended_at,
                parent_source_id,
                permission_mode,
                instruction_files: None,
            },
            turns: self.turns,
            parse_warnings: self.warnings,
        })
    }
}

fn str_of<'a>(p: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    p.get(key).and_then(Value::as_str)
}

/// Model thật; `auto` (Kiro tự chọn) và chuỗi rỗng thì không tính.
fn real_model(model: &str) -> Option<&str> {
    let m = model.trim();
    (!m.is_empty() && !m.eq_ignore_ascii_case("auto")).then_some(m)
}

/// Diff dựng từ input của tool sửa file (đường dẫn tuyệt đối, không biết số dòng thật).
fn edit_diff(name: &str, input: &Map<String, Value>) -> Option<Diff> {
    let text = |k: &str| input.get(k).and_then(Value::as_str);
    let path = text("path")?;
    match name {
        "str_replace" => {
            let mut b = PatchBuilder::default();
            b.replace(text("oldStr")?, text("newStr").unwrap_or(""));
            b.finish(path)
        }
        "fs_write" => created_file(path, text("text")?),
        "fs_append" => {
            let mut b = PatchBuilder::default();
            b.replace("", text("text")?);
            b.finish(path)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::Offset;

    fn events(lines: &[Value]) -> Vec<RawEvent> {
        lines
            .iter()
            .enumerate()
            .map(|(i, v)| RawEvent {
                offset: Offset(i as u64),
                value: v.clone(),
            })
            .collect()
    }

    fn row(ts: &str, payload: Value) -> Value {
        json!({ "id": "m", "timestamp": ts, "payload": payload })
    }

    #[test]
    fn tool_call_ghi_lai_cap_nhat_turn_cu_va_tu_choi_la_loi() {
        let meta = json!({ "id": "s1", "modelId": "auto", "workspacePaths": ["C:\\a", "C:\\b"] });
        let s = normalize(
            "s1",
            None,
            Some(&meta),
            &events(&[
                row(
                    "2026-12-01T10:00:00Z",
                    json!({ "type": "tool_call", "toolCallId": "c1", "toolName": "str_replace",
                        "args": { "path": "C:\\a\\x.txt", "oldStr": "a", "newStr": "b" },
                        "status": "awaiting_approval" }),
                ),
                row(
                    "2026-12-01T10:00:01Z",
                    json!({ "type": "tool_call", "toolCallId": "c1", "toolName": "str_replace",
                        "args": { "path": "C:\\a\\x.txt", "oldStr": "a", "newStr": "b" },
                        "status": "denied" }),
                ),
                row(
                    "2026-12-01T10:00:02Z",
                    json!({ "type": "assistant", "content": "nghĩ", "operationType": "Reasoning",
                        "executionId": "e" }),
                ),
                row(
                    "2026-12-01T10:00:03Z",
                    json!({ "type": "assistant", "content": "x", "subExecutionId": "sub" }),
                ),
                row("2026-12-01T10:00:04Z", json!({ "type": "tool_result" })),
                json!({ "id": "m" }),
                Value::Null,
            ]),
        )
        .unwrap();
        assert_eq!(s.turns.len(), 1);
        let call = &s.turns[0];
        assert_eq!(call.tool.as_ref().unwrap().status, Some(ToolStatus::Error));
        assert!(call.diff.is_none());
        assert_eq!(call.model, None, "auto không phải model thật");
        assert_eq!(s.cwd, None, "workspace nhiều thư mục");
        assert_eq!(s.parse_warnings, 3);
    }

    #[test]
    fn thieu_session_json_van_doc_log() {
        let s = normalize(
            "s1",
            None,
            None,
            &events(&[row(
                "2026-12-01T10:00:00Z",
                json!({ "type": "user", "content": "hi", "source": "chat" }),
            )]),
        )
        .unwrap();
        assert_eq!(s.turns.len(), 1);
        assert_eq!(s.parse_warnings, 1);
        assert_eq!(s.session.permission_mode, None);
    }

    #[test]
    fn diff_cua_fs_write_va_fs_append() {
        let input = json!({ "path": "C:\\r\\a.py", "text": "a\nb\n" });
        let d = edit_diff("fs_write", input.as_object().unwrap()).unwrap();
        assert_eq!((d.added, d.removed), (2, 0));
        let d = edit_diff("fs_append", input.as_object().unwrap()).unwrap();
        assert_eq!((d.added, d.removed), (2, 0));
        assert!(edit_diff("read_file", input.as_object().unwrap()).is_none());
    }
}
