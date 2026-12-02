//! Chuyển kho V2 riêng của Kiro CLI (`sessions\cli\<uuid>.jsonl` + `<uuid>.json`) thành
//! [`NormalizedSession`].
//!
//! Định dạng là nội bộ của Kiro CLI (không có tài liệu, mã engine V2 không công khai). Tên trường
//! lấy từ chuỗi serde trong `kiro-cli.exe` 3.8.1 (bản MSI Windows chính thức: `enum LogEntryV1`
//! gắn thẻ kề `kind`/`data`, `struct ToolUseBlock`, `struct ToolResultBlock`,
//! `UserTurnMetadata`), mã tiền thân công khai `aws/amazon-q-developer-cli@15cc8f3`
//! (`crates/agent/src/agent/agent_loop/types.rs`, `tools/fs_write.rs`), và parser của
//! `getagentseal/codeburn` (`src/providers/kiro.ts`, viết theo log thật). Chưa đối chiếu với log
//! thật của chính TeamLens.
//!
//! `<uuid>.jsonl`: mỗi dòng `{ "version": "v1", "kind", "data" }`:
//!
//! - `Prompt`: `data.content` là mảng khối `{ kind, data }` (`text` → chuỗi, `image`), thời điểm ở
//!   `data.meta.timestamp` (giây Unix) → turn `prompt`.
//! - `AssistantMessage`: khối `text` → `reply`, khối `toolUse` (`toolUseId`, `name`, `input`) →
//!   `tool_call`; khối `thinking` bỏ (không gửi suy luận).
//! - `ToolResults`: khối `toolResult` (`toolUseId`, `content` là mảng khối `text`/`json`,
//!   `status` = `success`/`error`) → `tool_result`.
//! - `CancelledPrompt` → turn assistant cuối `interrupted`; `Compaction` (`summary`) → turn
//!   `compaction`; `Clear`, `ResetTo` bỏ (log vẫn giữ những gì đã xảy ra).
//!
//! Chỉ `Prompt` có thời điểm: turn khác lấy thời điểm của bản ghi có thời điểm gần nhất trước nó,
//! chưa có thì lấy `created_at` của `<uuid>.json`. `ended_at` lấy cả `updated_at`.
//!
//! `<uuid>.json` (metadata, ghi đè mỗi lượt): `cwd`, `created_at`, `updated_at`,
//! `parent_session_id`, `session_state.rts_model_state.model_info.model_id` (model, bỏ `auto`) và
//! `session_state.conversation_metadata.user_turn_metadatas[]`: token của mỗi lượt người dùng
//! (`input_token_count`, `output_token_count`, `cache_read_input_token_count`,
//! `cache_write_input_token_count`), ghép với prompt theo `message_ids`, không có thì theo thứ
//! tự; gắn vào turn assistant đầu tiên của lượt. API của Kiro tách riêng `uncached_input_tokens`,
//! nên coi `input_token_count` **gồm** phần cache: `usage.input` = phần còn lại sau khi trừ cache.
//!
//! Tool sửa file `fs_write` (alias `write`): `command` = `create` (`content`, bản cũ
//! `file_text`), `strReplace`/`str_replace` (`oldStr`/`old_str`, `newStr`/`new_str`), `insert`,
//! `append` → diff. Đường dẫn tương đối tính theo `cwd`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, TimeZone, Utc};
use serde_json::{Map, Value};
use tl_core::session::{
    AgentKind, Attachment, AttachmentKind, Diff, NormalizedSession, Output, Role, Session, Tool,
    ToolStatus, Turn, TurnKind, Usage,
};

use crate::claude_code::diff::{created_file, PatchBuilder};
use crate::codex::patch;
use crate::RawEvent;

/// Chuẩn hóa session V2 `id`. `meta` là nội dung `<id>.json` (thiếu hoặc hỏng thì `None`).
/// Không có turn nào → `None`.
pub(crate) fn normalize(
    id: &str,
    meta: Option<&Value>,
    events: &[RawEvent],
) -> Option<NormalizedSession> {
    let at = |k: &str| meta.and_then(|m| m.get(k)).and_then(parse_ts);
    let state = meta.and_then(|m| m.get("session_state"));
    let cwd = meta
        .and_then(|m| m.get("cwd"))
        .and_then(Value::as_str)
        .filter(|c| !c.trim().is_empty())
        .map(PathBuf::from);
    let mut b = Builder {
        ts: at("created_at"),
        model: state
            .and_then(|s| s.pointer("/rts_model_state/model_info/model_id"))
            .and_then(Value::as_str)
            .and_then(real_model)
            .map(str::to_owned),
        warnings: u32::from(meta.is_none()),
        cwd,
        ..Builder::default()
    };
    for event in events {
        b.push(&event.value);
    }
    let turn_usage = state
        .and_then(|s| s.pointer("/conversation_metadata/user_turn_metadatas"))
        .and_then(Value::as_array);
    for (k, m) in turn_usage.into_iter().flatten().enumerate() {
        b.apply_usage(k, m);
    }
    b.finish(id, at("updated_at"), meta)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    /// `toolUseId` → vị trí turn `tool_call`.
    calls: HashMap<String, usize>,
    /// Vị trí các turn prompt, kèm `message_id`.
    prompts: Vec<(usize, Option<String>)>,
    /// Thời điểm hiện tại (bản ghi có thời điểm gần nhất).
    ts: Option<DateTime<Utc>>,
    model: Option<String>,
    cwd: Option<PathBuf>,
    warnings: u32,
}

impl Builder {
    fn push(&mut self, line: &Value) {
        let kind = line.get("kind").and_then(Value::as_str);
        let data = line.get("data").and_then(Value::as_object);
        let (Some(kind), Some(data)) = (kind, data) else {
            self.warnings += 1;
            return;
        };
        if let Some(ts) = data
            .get("meta")
            .and_then(|m| m.get("timestamp"))
            .and_then(parse_ts)
        {
            self.ts = Some(ts);
        }
        let Some(ts) = self.ts else {
            self.warnings += 1;
            return;
        };
        match kind {
            "Prompt" => self.prompt(data, ts),
            "AssistantMessage" => self.assistant(data, ts),
            "ToolResults" => self.tool_results(data, ts),
            "CancelledPrompt" => {
                if let Some(turn) = self
                    .turns
                    .iter_mut()
                    .rev()
                    .find(|t| t.role == Role::Assistant)
                {
                    turn.interrupted = Some(true);
                }
            }
            "Compaction" => {
                if let Some(summary) = str_of(data, "summary").filter(|s| !s.trim().is_empty()) {
                    let mut turn = Turn::new(0, Role::System, TurnKind::Compaction, ts);
                    turn.text = Some(summary.to_owned());
                    self.turns.push(turn);
                }
            }
            _ => {}
        }
    }

    fn prompt(&mut self, data: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(blocks) = data.get("content").and_then(Value::as_array) else {
            self.warnings += 1;
            return;
        };
        let text = join_text(blocks);
        let images = blocks
            .iter()
            .filter(|b| block_kind(b) == Some("image"))
            .count();
        if text.trim().is_empty() && images == 0 {
            return;
        }
        let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
        turn.text = Some(text);
        if images > 0 {
            turn.attachments.push(Attachment {
                kind: AttachmentKind::Image,
                count: u32::try_from(images).unwrap_or(u32::MAX),
            });
        }
        self.turns.push(turn);
        let message_id = str_of(data, "message_id").map(str::to_owned);
        self.prompts.push((self.turns.len() - 1, message_id));
    }

    fn assistant(&mut self, data: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(blocks) = data.get("content").and_then(Value::as_array) else {
            self.warnings += 1;
            return;
        };
        let text = join_text(blocks);
        if !text.trim().is_empty() {
            let mut turn = self.assistant_turn(TurnKind::Reply, ts);
            turn.text = Some(text);
            self.turns.push(turn);
        }
        for block in blocks.iter().filter(|b| block_kind(b) == Some("toolUse")) {
            let use_ = block.get("data").and_then(Value::as_object);
            let call_id = use_.and_then(|u| str_of(u, "toolUseId"));
            let name = use_
                .and_then(|u| str_of(u, "name"))
                .filter(|n| !n.is_empty());
            let (Some(use_), Some(call_id), Some(name)) = (use_, call_id, name) else {
                self.warnings += 1;
                continue;
            };
            let input = use_.get("input").and_then(Value::as_object).cloned();
            let mut turn = self.assistant_turn(TurnKind::ToolCall, ts);
            turn.diff = input
                .as_ref()
                .and_then(|i| edit_diff(name, i, self.cwd.as_deref()));
            turn.tool = Some(Tool {
                name: name.to_owned(),
                input,
                status: None,
            });
            self.turns.push(turn);
            self.calls.insert(call_id.to_owned(), self.turns.len() - 1);
        }
    }

    fn assistant_turn(&self, kind: TurnKind, ts: DateTime<Utc>) -> Turn {
        let mut turn = Turn::new(0, Role::Assistant, kind, ts);
        if let Some(model) = &self.model {
            turn.model = Some(Some(model.chars().take(128).collect()));
        }
        turn
    }

    fn tool_results(&mut self, data: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(blocks) = data.get("content").and_then(Value::as_array) else {
            self.warnings += 1;
            return;
        };
        for block in blocks
            .iter()
            .filter(|b| block_kind(b) == Some("toolResult"))
        {
            let result = block.get("data").and_then(Value::as_object);
            let call = result
                .and_then(|r| str_of(r, "toolUseId"))
                .and_then(|id| self.calls.get(id).copied());
            let (Some(result), Some(call)) = (result, call) else {
                self.warnings += 1;
                continue;
            };
            let status = if str_of(result, "status") == Some("error") {
                ToolStatus::Error
            } else {
                ToolStatus::Ok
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
                text: result_text(result.get("content")),
                truncated: false,
                original_bytes: None,
            });
            self.turns.push(turn);
        }
    }

    /// Token của lượt người dùng thứ `k` → turn assistant đầu tiên sau prompt của lượt đó.
    fn apply_usage(&mut self, k: usize, m: &Value) {
        let num = |key: &str| m.get(key).and_then(Value::as_u64);
        let (Some(input), Some(output)) = (num("input_token_count"), num("output_token_count"))
        else {
            return;
        };
        let ids: Vec<&str> = m
            .get("message_ids")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let by_id = self
            .prompts
            .iter()
            .position(|(_, id)| id.as_deref().is_some_and(|id| ids.contains(&id)));
        let Some(p) = by_id.or((k < self.prompts.len()).then_some(k)) else {
            return;
        };
        let end = self.prompts.get(p + 1).map_or(self.turns.len(), |n| n.0);
        let Some(turn) = self.turns[self.prompts[p].0..end]
            .iter_mut()
            .find(|t| t.role == Role::Assistant && t.usage.is_none())
        else {
            return;
        };
        let cache_read = num("cache_read_input_token_count").unwrap_or(0);
        let cache_write = num("cache_write_input_token_count").unwrap_or(0);
        turn.usage = Some(Usage {
            input: input.saturating_sub(cache_read + cache_write),
            output,
            cache_read: Some(cache_read),
            cache_write: Some(cache_write),
            estimated: None,
        });
    }

    fn finish(
        mut self,
        id: &str,
        updated_at: Option<DateTime<Utc>>,
        meta: Option<&Value>,
    ) -> Option<NormalizedSession> {
        let started_at = self.turns.iter().map(|t| t.ts).min()?;
        let ended_at = self.turns.iter().map(|t| t.ts).chain(updated_at).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        let parent_source_id = meta
            .and_then(|m| m.get("parent_session_id"))
            .and_then(Value::as_str)
            .filter(|p| !p.is_empty() && *p != id)
            .map(|p| AgentKind::Kiro.source_id(super::source_key(p)));
        Some(NormalizedSession {
            cwd: self.cwd,
            session: Session {
                source_id: AgentKind::Kiro.source_id(id),
                agent: AgentKind::Kiro,
                agent_version: None,
                repo_remote: String::new(),
                branch: None,
                cwd_relative: None,
                started_at,
                ended_at,
                parent_source_id,
                permission_mode: None,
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

fn real_model(model: &str) -> Option<&str> {
    let m = model.trim();
    (!m.is_empty() && !m.eq_ignore_ascii_case("auto")).then_some(m)
}

fn block_kind(block: &Value) -> Option<&str> {
    block.get("kind").and_then(Value::as_str)
}

/// Nối các khối `text` (bỏ khối rỗng) bằng dòng trống.
fn join_text(blocks: &[Value]) -> String {
    blocks
        .iter()
        .filter(|b| block_kind(b) == Some("text"))
        .filter_map(|b| b.get("data").and_then(Value::as_str))
        .filter(|t| !t.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Kết quả tool: khối `text` giữ nguyên, khối `json` ghi lại dạng JSON, ảnh bỏ.
fn result_text(content: Option<&Value>) -> String {
    content
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|b| match (block_kind(b), b.get("data")) {
            (Some("text"), Some(Value::String(t))) => Some(t.clone()),
            (Some("json"), Some(v)) => Some(v.to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Thời điểm: chuỗi RFC 3339, hoặc số giây Unix (số lớn hơn 10^12 coi là mili giây).
fn parse_ts(v: &Value) -> Option<DateTime<Utc>> {
    match v {
        Value::String(s) => DateTime::parse_from_rfc3339(s)
            .ok()
            .map(|t| t.with_timezone(&Utc)),
        Value::Number(n) => {
            let secs = n.as_f64()?;
            let ms = if secs > 1e12 { secs } else { secs * 1000.0 };
            if !ms.is_finite() || ms < 0.0 {
                return None;
            }
            #[allow(clippy::cast_possible_truncation)]
            Utc.timestamp_millis_opt(ms as i64).single()
        }
        _ => None,
    }
}

fn edit_diff(name: &str, input: &Map<String, Value>, cwd: Option<&Path>) -> Option<Diff> {
    if !matches!(name, "fs_write" | "write") {
        return None;
    }
    let text = |keys: &[&str]| {
        keys.iter()
            .find_map(|k| input.get(*k).and_then(Value::as_str))
    };
    let path = patch::resolve(cwd, text(&["path"])?);
    match text(&["command"])? {
        "create" => created_file(&path, text(&["content", "file_text", "new_str"])?),
        "strReplace" | "str_replace" => {
            let mut b = PatchBuilder::default();
            b.replace(
                text(&["oldStr", "old_str"])?,
                text(&["newStr", "new_str"]).unwrap_or(""),
            );
            b.finish(&path)
        }
        "insert" | "append" => {
            let mut b = PatchBuilder::default();
            b.replace("", text(&["content", "new_str"])?);
            b.finish(&path)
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

    fn line(kind: &str, data: Value) -> Value {
        json!({ "version": "v1", "kind": kind, "data": data })
    }

    #[test]
    fn thoi_diem_lay_tu_prompt_va_token_ghep_theo_message_id() {
        let meta = json!({
            "session_id": "u1", "cwd": r"C:\repo", "created_at": "2026-12-01T09:59:00Z",
            "updated_at": "2026-12-01T10:05:00Z",
            "session_state": {
                "rts_model_state": { "model_info": { "model_id": "claude-sonnet-5.5" } },
                "conversation_metadata": { "user_turn_metadatas": [
                    { "message_ids": ["p2"], "input_token_count": 900, "output_token_count": 40,
                      "cache_read_input_token_count": 800, "cache_write_input_token_count": 0 },
                    { "message_ids": ["p1"], "input_token_count": 100, "output_token_count": 20 }
                ] }
            }
        });
        let s = normalize(
            "u1",
            Some(&meta),
            &events(&[
                line(
                    "AssistantMessage",
                    json!({ "content": [{ "kind": "text", "data": "sớm" }] }),
                ),
                line(
                    "Prompt",
                    json!({ "message_id": "p1", "meta": { "timestamp": 1_796_119_200 },
                        "content": [{ "kind": "text", "data": "một" }] }),
                ),
                line(
                    "AssistantMessage",
                    json!({ "message_id": "a1", "content": [
                        { "kind": "thinking", "data": { "text": "nghĩ" } },
                        { "kind": "text", "data": "ừ" }] }),
                ),
                line(
                    "Prompt",
                    json!({ "message_id": "p2", "meta": { "timestamp": 1_796_119_260 },
                        "content": [{ "kind": "text", "data": "hai" },
                            { "kind": "image", "data": { "format": "png" } }] }),
                ),
                line(
                    "AssistantMessage",
                    json!({ "message_id": "a2", "content": [{ "kind": "text", "data": "ok" }] }),
                ),
                line("CancelledPrompt", json!({})),
                json!({ "kind": "Prompt" }),
            ]),
        )
        .unwrap();
        assert_eq!(s.session.source_id, "kiro:u1");
        assert_eq!(s.cwd, Some(PathBuf::from(r"C:\repo")));
        assert_eq!(s.turns.len(), 5);
        // Turn trước prompt đầu lấy `created_at`.
        assert_eq!(s.turns[0].ts.to_rfc3339(), "2026-12-01T09:59:00+00:00");
        assert_eq!(s.turns[2].ts, s.turns[1].ts);
        assert_eq!(s.turns[3].attachments.len(), 1);
        assert_eq!(s.turns[2].model, Some(Some("claude-sonnet-5.5".into())));
        let u1 = s.turns[2].usage.as_ref().unwrap();
        assert_eq!((u1.input, u1.output), (100, 20));
        let u2 = s.turns[4].usage.as_ref().unwrap();
        assert_eq!((u2.input, u2.output, u2.cache_read), (100, 40, Some(800)));
        assert_eq!(s.turns[4].interrupted, Some(true));
        assert_eq!(
            s.session.ended_at.unwrap().to_rfc3339(),
            "2026-12-01T10:05:00+00:00"
        );
        assert_eq!(s.parse_warnings, 1);
    }

    #[test]
    fn fs_write_co_diff_va_ket_qua_loi_bo_diff() {
        let meta = json!({ "cwd": r"C:\repo", "created_at": "2026-12-01T10:00:00Z" });
        let tool = |id: &str, input: Value| {
            json!({ "kind": "toolUse", "data": { "toolUseId": id, "name": "fs_write",
                "input": input } })
        };
        let result = |id: &str, status: &str| {
            json!({ "kind": "toolResult", "data": { "toolUseId": id, "status": status,
                "content": [{ "kind": "text", "data": "xong" }, { "kind": "json",
                    "data": { "exit": 0 } }] } })
        };
        let s = normalize(
            "u2",
            Some(&meta),
            &events(&[
                line(
                    "AssistantMessage",
                    json!({ "content": [
                    tool("t1", json!({ "command": "create", "path": "a.py", "content": "x\ny\n" })),
                    tool("t2", json!({ "command": "str_replace", "path": r"C:\repo\b.py",
                        "old_str": "1", "new_str": "2" })),
                ] }),
                ),
                line(
                    "ToolResults",
                    json!({ "content": [result("t1", "success"), result("t2", "error"),
                    result("t9", "success")] }),
                ),
            ]),
        )
        .unwrap();
        let d = s.turns[0].diff.as_ref().unwrap();
        assert_eq!(d.path, r"C:\repo\a.py");
        assert_eq!((d.added, d.removed), (2, 0));
        assert!(s.turns[1].diff.is_none(), "sửa lỗi thì bỏ diff");
        assert_eq!(
            s.turns[1].tool.as_ref().unwrap().status,
            Some(ToolStatus::Error)
        );
        assert_eq!(
            s.turns[2].output.as_ref().unwrap().text,
            "xong\n{\"exit\":0}"
        );
        assert_eq!(s.parse_warnings, 1);
    }

    #[test]
    fn thieu_metadata_va_khong_co_thoi_diem_thi_khong_co_session() {
        let s = normalize(
            "u3",
            None,
            &events(&[line(
                "AssistantMessage",
                json!({ "content": [{ "kind": "text", "data": "x" }] }),
            )]),
        );
        assert!(s.is_none());
    }
}
