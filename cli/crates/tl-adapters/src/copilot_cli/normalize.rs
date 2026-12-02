//! Chuyển `events.jsonl` của Copilot CLI thành [`NormalizedSession`].
//!
//! Định dạng là nội bộ của Copilot CLI (không có tài liệu công khai). Đối chiếu với log thật
//! của bản 1.0.118 và mã đi kèm VS Code 1.148 (`@github/copilot` 1.0.73, `sdk/index.js`).
//! Mỗi dòng một sự kiện `{ type, data, id, parentId, timestamp, agentId? }`:
//!
//! - `session.start`: `data.copilotVersion` → `agent_version`, `data.context.cwd` → thư
//!   mục làm việc (thiếu thì lấy `cwd` của `session.context_changed`/`session.resume`).
//! - `session.model_change`: `newModel`, `reasoningEffort` dùng cho turn assistant khi sự
//!   kiện không tự ghi model.
//! - `user.message` → prompt (`data.content`).
//! - `assistant.message` → turn `reply` (nếu `content` khác rỗng) rồi mỗi phần tử
//!   `toolRequests` một turn `tool_call`. `reasoningText` không gửi. Model lấy ở `data.model`.
//! - `tool.execution_start` chỉ tạo `tool_call` khi chưa có trong `toolRequests` (lệnh người
//!   dùng tự chạy).
//! - `tool.execution_complete` → turn `tool_result` của tool cùng `toolCallId`. Lỗi khi
//!   `success = false` (output là `error.message`) hoặc `shellExecution.exitCode` khác 0
//!   (log thật: lệnh thoát mã 2 vẫn ghi `success: true`).
//! - `session.usage_record` (bản mới, `data.usage`) và `assistant.usage` (bản cũ, `data`):
//!   token của một lần gọi model, gắn vào turn assistant đầu tiên của `assistant.message` cùng
//!   `apiCallId` (bản mới: `usage.accounting.usageId`); không khớp thì gắn vào turn assistant
//!   kế tiếp. `inputTokens` **gồm** phần đọc và ghi cache (log thật: 15045 = 3 + 0 + 15042),
//!   nên `usage.input = inputTokens - cacheReadTokens - cacheWriteTokens`. `reasoningEffort`
//!   của lần gọi đó (log thật: `medium`) ghi vào cùng turn.
//! - `abort` → turn assistant cuối bị đánh dấu `interrupted`.
//! - `session.compaction_complete` có `summaryContent` → turn `compaction`.
//! - Sự kiện của subagent (có `agentId`, hoặc `data.parentToolCallId`) bị bỏ: chỉ giữ hội
//!   thoại chính, lần gọi subagent vẫn còn ở tool call `task` của nó.
//! - Loại sự kiện khác (`session.info`, `system.message`, `hook.*`, ...) bỏ có chủ đích vì
//!   CLI thêm loại mới thường xuyên. Dòng hỏng, thiếu `type`/`timestamp`, hoặc sự kiện chính
//!   thiếu trường bắt buộc → `parse_warnings`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use tl_core::session::{
    AgentKind, Diff, NormalizedSession, Output, Role, Session, Tool, ToolStatus, Turn, TurnKind,
    Usage,
};

use crate::claude_code::diff::{created_file, PatchBuilder};
use crate::codex::patch;
use crate::RawEvent;

/// Tool `apply_patch` (model GPT): input là chuỗi `*** Begin Patch`.
const APPLY_PATCH: &str = "apply_patch";

/// Chuẩn hóa log của session `id`. Không có turn nào → `None`.
pub(crate) fn normalize(id: &str, events: &[RawEvent]) -> Option<NormalizedSession> {
    let mut b = Builder::default();
    for event in events {
        b.push(&event.value);
    }
    b.finish(id)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    /// `toolCallId` → vị trí turn `tool_call`.
    calls: HashMap<String, usize>,
    /// `apiCallId` → turn assistant đầu tiên của `assistant.message` đó.
    api_calls: HashMap<String, usize>,
    /// Token chưa gắn được vào turn nào (tới trước `assistant.message`).
    pending_usage: Option<(Option<String>, CallUsage)>,
    cwd: Option<PathBuf>,
    version: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    warnings: u32,
}

impl Builder {
    fn push(&mut self, event: &Value) {
        let kind = event.get("type").and_then(Value::as_str);
        let ts = event
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|t| t.with_timezone(&Utc));
        let (Some(kind), Some(ts)) = (kind, ts) else {
            self.warnings += 1;
            return;
        };
        let empty = Map::new();
        let data = event
            .get("data")
            .and_then(Value::as_object)
            .unwrap_or(&empty);
        let from_subagent = event.get("agentId").is_some_and(|v| !v.is_null())
            || data.get("parentToolCallId").is_some_and(|v| !v.is_null());
        if from_subagent {
            return;
        }
        match kind {
            "session.start" | "session.resume" => {
                if let Some(v) = str_of(data, "copilotVersion") {
                    self.version = Some(v.chars().take(64).collect());
                }
                let cwd = data.get("context").and_then(|c| c.get("cwd"));
                self.set_cwd(cwd.and_then(Value::as_str));
                self.model_change(data, "selectedModel");
            }
            "session.context_changed" => self.set_cwd(str_of(data, "cwd")),
            "session.model_change" => self.model_change(data, "newModel"),
            "user.message" => match data.get("content").and_then(Value::as_str) {
                Some(text) if !text.trim().is_empty() => {
                    let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
                    turn.text = Some(text.to_owned());
                    self.turns.push(turn);
                }
                Some(_) => {}
                None => self.warnings += 1,
            },
            "assistant.message" => self.assistant(data, ts),
            "tool.execution_start" => {
                let Some(call_id) = str_of(data, "toolCallId") else {
                    self.warnings += 1;
                    return;
                };
                if !self.calls.contains_key(call_id) {
                    let model = str_of(data, "model");
                    self.tool_call(
                        call_id,
                        str_of(data, "toolName"),
                        data.get("arguments"),
                        model,
                        ts,
                    );
                }
            }
            "tool.execution_complete" => self.tool_result(data, ts),
            "session.usage_record" => match data.get("usage").and_then(Value::as_object) {
                Some(usage) => {
                    let id = usage.get("accounting").and_then(|a| a.get("usageId"));
                    self.usage(usage, id.and_then(Value::as_str));
                }
                None => self.warnings += 1,
            },
            "assistant.usage" => self.usage(data, str_of(data, "apiCallId")),
            "abort" => {
                if let Some(turn) = self
                    .turns
                    .iter_mut()
                    .rev()
                    .find(|t| t.role == Role::Assistant)
                {
                    turn.interrupted = Some(true);
                }
            }
            "session.compaction_complete" => {
                if let Some(summary) =
                    str_of(data, "summaryContent").filter(|s| !s.trim().is_empty())
                {
                    let mut turn = Turn::new(0, Role::System, TurnKind::Compaction, ts);
                    turn.text = Some(summary.to_owned());
                    self.turns.push(turn);
                }
            }
            _ => {}
        }
    }

    fn set_cwd(&mut self, cwd: Option<&str>) {
        if self.cwd.is_none() {
            self.cwd = cwd.filter(|c| !c.trim().is_empty()).map(PathBuf::from);
        }
    }

    /// Model chọn ở đầu session/khi đổi. `auto` không phải model thật: bỏ, chờ model ghi
    /// trên từng `assistant.message`.
    fn model_change(&mut self, data: &Map<String, Value>, key: &str) {
        if let Some(model) = str_of(data, key).filter(|m| *m != "auto") {
            self.model = Some(model.to_owned());
        }
        if data.contains_key("reasoningEffort") {
            self.effort = str_of(data, "reasoningEffort").map(|e| e.chars().take(32).collect());
        }
    }

    fn assistant(&mut self, data: &Map<String, Value>, ts: DateTime<Utc>) {
        let model = str_of(data, "model");
        let first = self.turns.len();
        if let Some(text) = str_of(data, "content").filter(|t| !t.trim().is_empty()) {
            let mut turn = Turn::new(0, Role::Assistant, TurnKind::Reply, ts);
            turn.text = Some(text.to_owned());
            self.push_assistant(turn, model);
        }
        for request in data
            .get("toolRequests")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(call_id) = request.get("toolCallId").and_then(Value::as_str) else {
                self.warnings += 1;
                continue;
            };
            let name = request.get("name").and_then(Value::as_str);
            self.tool_call(call_id, name, request.get("arguments"), model, ts);
        }
        if first == self.turns.len() {
            return;
        }
        let api_call = str_of(data, "apiCallId").map(str::to_owned);
        if let Some((id, usage)) = self.pending_usage.take() {
            if id.is_none() || id == api_call {
                usage.apply(&mut self.turns[first]);
            } else {
                self.pending_usage = Some((id, usage));
            }
        }
        if let Some(id) = api_call {
            self.api_calls.insert(id, first);
        }
    }

    fn push_assistant(&mut self, mut turn: Turn, model: Option<&str>) -> usize {
        if let Some(model) = model.or(self.model.as_deref()) {
            turn.model = Some(Some(model.chars().take(128).collect()));
            turn.reasoning_effort = Some(self.effort.clone());
        }
        self.turns.push(turn);
        self.turns.len() - 1
    }

    fn tool_call(
        &mut self,
        call_id: &str,
        name: Option<&str>,
        arguments: Option<&Value>,
        model: Option<&str>,
        ts: DateTime<Utc>,
    ) {
        let Some(name) = name.filter(|n| !n.is_empty()) else {
            self.warnings += 1;
            return;
        };
        let input = tool_input(name, arguments, self.cwd.as_deref());
        let mut turn = Turn::new(0, Role::Assistant, TurnKind::ToolCall, ts);
        turn.diff = input
            .as_ref()
            .and_then(|i| edit_diff(name, i, self.cwd.as_deref()));
        turn.tool = Some(Tool {
            name: name.to_owned(),
            input,
            status: None,
        });
        let i = self.push_assistant(turn, model);
        self.calls.insert(call_id.to_owned(), i);
    }

    fn tool_result(&mut self, data: &Map<String, Value>, ts: DateTime<Utc>) {
        let Some(call) = str_of(data, "toolCallId").and_then(|id| self.calls.get(id).copied())
        else {
            self.warnings += 1;
            return;
        };
        let exit_code = data
            .get("shellExecution")
            .and_then(|s| s.get("exitCode"))
            .and_then(Value::as_i64);
        let success = data.get("success").and_then(Value::as_bool).unwrap_or(true);
        let status = if success && exit_code.is_none_or(|c| c == 0) {
            ToolStatus::Ok
        } else {
            ToolStatus::Error
        };
        let text = if success {
            data.get("result").and_then(|r| r.get("content"))
        } else {
            data.get("error").and_then(|e| e.get("message"))
        };
        let call = &mut self.turns[call];
        // Sửa file thất bại thì không có thay đổi nào: bỏ diff dựng từ input.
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
            text: text.and_then(Value::as_str).unwrap_or("").to_owned(),
            truncated: false,
            original_bytes: None,
        });
        self.turns.push(turn);
    }

    fn usage(&mut self, data: &Map<String, Value>, api_call: Option<&str>) {
        let num = |k: &str| data.get(k).and_then(Value::as_u64);
        let Some(input) = num("inputTokens") else {
            self.warnings += 1;
            return;
        };
        let cache_read = num("cacheReadTokens").unwrap_or(0);
        let cache_write = num("cacheWriteTokens").unwrap_or(0);
        let usage = CallUsage {
            usage: Usage {
                input: input.saturating_sub(cache_read + cache_write),
                output: num("outputTokens").unwrap_or(0),
                cache_read: Some(cache_read),
                cache_write: Some(cache_write),
                estimated: None,
            },
            effort: data
                .get("reasoningEffort")
                .and_then(Value::as_str)
                .map(|e| e.chars().take(32).collect()),
        };
        match api_call.and_then(|id| self.api_calls.get(id)) {
            Some(&i) => usage.apply(&mut self.turns[i]),
            None => self.pending_usage = Some((api_call.map(str::to_owned), usage)),
        }
    }

    fn finish(mut self, id: &str) -> Option<NormalizedSession> {
        let started_at = self.turns.iter().map(|t| t.ts).min()?;
        let ended_at = self.turns.iter().map(|t| t.ts).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        Some(NormalizedSession {
            cwd: self.cwd,
            session: Session {
                source_id: AgentKind::CopilotCli.source_id(id),
                agent: AgentKind::CopilotCli,
                agent_version: self.version,
                repo_remote: String::new(),
                branch: None,
                cwd_relative: None,
                started_at,
                ended_at,
                parent_source_id: None,
                permission_mode: None,
                instruction_files: None,
            },
            turns: self.turns,
            parse_warnings: self.warnings,
        })
    }
}

fn str_of<'a>(data: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    data.get(key).and_then(Value::as_str)
}

/// Token và mức suy luận của một lần gọi model.
struct CallUsage {
    usage: Usage,
    effort: Option<String>,
}

impl CallUsage {
    fn apply(self, turn: &mut Turn) {
        let usage = self.usage;
        turn.usage = Some(match turn.usage.take() {
            Some(old) => Usage {
                input: old.input + usage.input,
                output: old.output + usage.output,
                cache_read: Some(old.cache_read.unwrap_or(0) + usage.cache_read.unwrap_or(0)),
                cache_write: Some(old.cache_write.unwrap_or(0) + usage.cache_write.unwrap_or(0)),
                estimated: None,
            },
            None => usage,
        });
        if self.effort.is_some() {
            turn.reasoning_effort = Some(self.effort);
        }
    }
}

/// Input của tool. `apply_patch` nhận chuỗi patch: thành `{ patch, path }` với `path` là file
/// chính (file nhạy cảm nếu có) để pipeline nhận ra file nhạy cảm, như adapter Codex.
fn tool_input(
    name: &str,
    arguments: Option<&Value>,
    cwd: Option<&Path>,
) -> Option<Map<String, Value>> {
    match arguments? {
        Value::Object(m) => Some(m.clone()),
        Value::String(raw) => {
            let mut input = Map::new();
            if name == APPLY_PATCH {
                input.insert("patch".into(), Value::String(raw.clone()));
                let paths = patch::input_paths(raw, cwd);
                if let Some(path) = patch::primary_path(&paths) {
                    input.insert("path".into(), Value::String(path.clone()));
                }
            } else {
                input.insert("input".into(), Value::String(raw.clone()));
            }
            Some(input)
        }
        _ => None,
    }
}

/// Diff dựng từ input của tool sửa file (không biết số dòng thật, hunk bắt đầu từ dòng 1):
/// `apply_patch` (model GPT), `create`/`edit`/`str_replace_editor` (model Claude).
fn edit_diff(name: &str, input: &Map<String, Value>, cwd: Option<&Path>) -> Option<Diff> {
    let text = |k: &str| input.get(k).and_then(Value::as_str);
    if name == APPLY_PATCH {
        return patch::from_input(text("patch")?, cwd);
    }
    let path = patch::resolve(cwd, text("path")?);
    let command = match name {
        "str_replace_editor" => text("command")?,
        "create" => "create",
        "edit" => "str_replace",
        "insert" => "insert",
        _ => return None,
    };
    match command {
        "create" => created_file(&path, text("file_text")?),
        "str_replace" => {
            let mut b = PatchBuilder::default();
            b.replace(text("old_str")?, text("new_str").unwrap_or(""));
            b.finish(&path)
        }
        "insert" => {
            let mut b = PatchBuilder::default();
            b.replace("", text("new_str")?);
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

    fn ev(kind: &str, ts: &str, data: Value) -> Value {
        json!({ "type": kind, "timestamp": ts, "id": "x", "parentId": null, "data": data })
    }

    #[test]
    fn usage_tru_phan_cache_va_gan_dung_turn() {
        let s = normalize(
            "s1",
            &events(&[
                ev(
                    "user.message",
                    "2026-12-01T10:00:00Z",
                    json!({ "content": "hi" }),
                ),
                ev(
                    "session.usage_record",
                    "2026-12-01T10:00:01Z",
                    json!({ "usage": {
                        "inputTokens": 15045, "outputTokens": 116, "cacheReadTokens": 0,
                        "cacheWriteTokens": 15042, "accounting": { "usageId": "A" } } }),
                ),
                ev(
                    "assistant.message",
                    "2026-12-01T10:00:02Z",
                    json!({ "apiCallId": "A", "model": "gpt-6-luna", "content": "ok",
                        "toolRequests": [] }),
                ),
            ]),
        )
        .unwrap();
        let usage = s.turns[1].usage.as_ref().unwrap();
        assert_eq!((usage.input, usage.output), (3, 116));
        assert_eq!(usage.cache_write, Some(15042));
        assert_eq!(s.turns[1].model, Some(Some("gpt-6-luna".into())));
    }

    #[test]
    fn lenh_thoat_ma_khac_0_la_loi_va_su_kien_subagent_bi_bo() {
        let s = normalize(
            "s1",
            &events(&[
                ev(
                    "assistant.message",
                    "2026-12-01T10:00:00Z",
                    json!({ "content": "", "toolRequests": [{ "toolCallId": "c1",
                        "name": "powershell", "arguments": { "command": "python x.py" } }] }),
                ),
                json!({ "type": "tool.execution_start", "timestamp": "2026-12-01T10:00:01Z",
                    "agentId": "sub-1", "data": { "toolCallId": "c9", "toolName": "view" } }),
                ev(
                    "tool.execution_complete",
                    "2026-12-01T10:00:02Z",
                    json!({ "toolCallId": "c1", "success": true,
                        "shellExecution": { "exitCode": 2 }, "result": { "content": "lỗi" } }),
                ),
                ev("abort", "2026-12-01T10:00:03Z", json!({})),
                json!({ "type": "user.message" }),
                Value::Null,
            ]),
        )
        .unwrap();
        assert_eq!(s.turns.len(), 2);
        assert_eq!(
            s.turns[0].tool.as_ref().unwrap().status,
            Some(ToolStatus::Error)
        );
        assert_eq!(s.turns[0].interrupted, Some(true));
        assert_eq!(s.turns[1].output.as_ref().unwrap().text, "lỗi");
        assert_eq!(s.parse_warnings, 2);
    }

    #[test]
    fn edit_va_create_cua_model_claude_co_diff() {
        let cwd = Path::new(r"C:\repo");
        let input = json!({ "path": "notes.txt", "old_str": "one", "new_str": "two" });
        let d = edit_diff("edit", input.as_object().unwrap(), Some(cwd)).unwrap();
        assert_eq!(d.path, r"C:\repo\notes.txt");
        assert_eq!((d.added, d.removed), (1, 1));
        let input = json!({ "command": "create", "path": r"C:\repo\a.py", "file_text": "a\nb\n" });
        let d = edit_diff("str_replace_editor", input.as_object().unwrap(), Some(cwd)).unwrap();
        assert_eq!((d.added, d.removed), (2, 0));
        let input = tool_input(
            APPLY_PATCH,
            Some(&json!(
                "*** Begin Patch\n*** Update File: .env\n@@\n-A=1\n+A=2\n*** End Patch\n"
            )),
            Some(cwd),
        )
        .unwrap();
        assert_eq!(input["path"], json!(r"C:\repo\.env"));
    }
}
