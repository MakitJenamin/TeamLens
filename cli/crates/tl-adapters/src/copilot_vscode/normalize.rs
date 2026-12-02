//! Dựng lại cuộc chat VS Code và chuyển thành [`NormalizedSession`].
//!
//! Trạng thái (`ISerializableChatData`, version 1–3) có `sessionId`, `creationDate` (ms),
//! `workingDirectory?` và `requests[]`. Mỗi request:
//! `{ requestId, message: string | { text }, timestamp (ms), modelId?, agent?,
//! response: [phần UI], result?: { metadata?: { toolCallRounds, toolCallResults } },
//! modelState?: { value }, isCanceled?, promptTokens?, completionTokens? }`.
//!
//! - Prompt: `message.text` (bản cũ: chuỗi).
//! - Có `result.metadata.toolCallRounds` (chế độ agent của Copilot): mỗi round theo thứ tự
//!   `{ response, toolCalls: [{ id, name, arguments (chuỗi JSON) }], timestamp?, modelId? }`
//!   → turn `reply` (nếu `response` khác rỗng) rồi mỗi tool một `tool_call`. Kết quả ở
//!   `toolCallResults[id].content[].value` → turn `tool_result`. Trạng thái lỗi lấy từ phần UI
//!   `toolInvocationSerialized` cùng `toolCallId` (id của round bỏ đuôi `__vscode...`):
//!   `resultError`, hoặc lệnh terminal có `terminalCommandState.exitCode` khác 0.
//! - Không có round (chế độ hỏi, participant khác): đọc phần UI theo thứ tự, markdown
//!   (`markdownContent` hoặc `{ value }`) ghép thành `reply`, `toolInvocationSerialized` thành
//!   `tool_call` (input lấy từ `toolSpecificData`), không có `tool_result` vì UI không lưu
//!   output.
//! - Model: `round.modelId`, không thì `request.modelId` bỏ tiền tố nhà cung cấp
//!   (`copilot/gpt-4.1` → `gpt-4.1`); `auto` bỏ qua.
//! - Token: `promptTokens`/`completionTokens` của request (cả lượt, bản mới) gắn vào turn
//!   assistant cuối của request, gắn nhãn `estimated` (spec 5.1: token Copilot VS Code không
//!   đáng tin, không tách được phần cache). Bản cũ không ghi token.
//! - `modelState.value = 2` (Cancelled) hoặc `isCanceled` → turn assistant cuối của request
//!   bị đánh dấu `interrupted`.
//! - `agent_version`: `agent.extensionVersion` (phiên bản extension Copilot Chat).
//! - Request thiếu `timestamp`, dòng log hỏng, thao tác log sai đường dẫn → `parse_warnings`.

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

/// `ResponseModelState.Cancelled` trong `chatService.ts`.
const MODEL_STATE_CANCELLED: u64 = 2;

/// Dựng lại trạng thái từ log biến đổi `.jsonl` (`ObjectMutationLog`). Mỗi dòng một thao tác:
/// `{kind: 0, v}` trạng thái đầy đủ, `{kind: 1, k: [đường dẫn], v}` gán, `{kind: 2, k, v?, i?}`
/// cắt mảng còn `i` phần tử rồi thêm `v`, `{kind: 3, k}` xóa. Trả trạng thái (nếu có dòng
/// `kind: 0`) và số dòng không áp dụng được.
pub(crate) fn replay(events: &[RawEvent]) -> (Option<Value>, u32) {
    let mut state: Option<Value> = None;
    let mut warnings = 0;
    for event in events {
        let e = &event.value;
        let kind = e.get("kind").and_then(Value::as_u64);
        let ok = match (kind, state.as_mut()) {
            (Some(0), _) => match e.get("v") {
                Some(v) => {
                    state = Some(v.clone());
                    true
                }
                None => false,
            },
            (Some(op @ 1..=3), Some(root)) => e
                .get("k")
                .and_then(Value::as_array)
                .is_some_and(|path| apply(root, op, path, e)),
            _ => false,
        };
        if !ok {
            warnings += 1;
        }
    }
    (state, warnings)
}

/// Áp dụng một thao tác gán (1), thêm vào mảng (2) hoặc xóa (3). `false` khi đường dẫn sai.
fn apply(root: &mut Value, op: u64, path: &[Value], entry: &Value) -> bool {
    let Some((last, parents)) = path.split_last() else {
        return false;
    };
    let mut cur = root;
    for key in parents {
        let next = match key {
            Value::String(k) => cur.get_mut(k.as_str()),
            Value::Number(n) => n.as_u64().and_then(|i| cur.get_mut(i as usize)),
            _ => None,
        };
        match next {
            Some(v) => cur = v,
            None => return false,
        }
    }
    match op {
        1 => set(cur, last, entry.get("v").cloned().unwrap_or(Value::Null)),
        3 => match (cur, last) {
            (Value::Object(m), Value::String(k)) => {
                m.remove(k);
                true
            }
            (Value::Array(a), Value::Number(n)) => n
                .as_u64()
                .and_then(|i| a.get_mut(i as usize))
                .map(|slot| *slot = Value::Null)
                .is_some(),
            _ => false,
        },
        _ => {
            let Value::String(k) = last else {
                return false;
            };
            let Value::Object(m) = cur else {
                return false;
            };
            let slot = m.entry(k.clone()).or_insert(Value::Array(Vec::new()));
            if !slot.is_array() {
                *slot = Value::Array(Vec::new());
            }
            let arr = slot.as_array_mut().expect("vừa đảm bảo là mảng");
            if let Some(i) = entry.get("i").and_then(Value::as_u64) {
                arr.truncate(i as usize);
            }
            if let Some(items) = entry.get("v").and_then(Value::as_array) {
                arr.extend(items.iter().cloned());
            }
            true
        }
    }
}

fn set(parent: &mut Value, key: &Value, v: Value) -> bool {
    match (parent, key) {
        (Value::Object(m), Value::String(k)) => {
            m.insert(k.clone(), v);
            true
        }
        (Value::Array(a), Value::Number(n)) => match n.as_u64().map(|i| i as usize) {
            Some(i) if i < a.len() => {
                a[i] = v;
                true
            }
            Some(i) if i == a.len() => {
                a.push(v);
                true
            }
            _ => false,
        },
        _ => false,
    }
}

/// Chuẩn hóa cuộc chat `id`. Không có turn nào → `None`.
pub(crate) fn normalize(
    id: &str,
    cwd: Option<PathBuf>,
    state: &Value,
) -> Option<NormalizedSession> {
    let mut b = Builder {
        cwd,
        ..Builder::default()
    };
    for request in state
        .get("requests")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        b.request(request);
    }
    b.finish(id)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    cwd: Option<PathBuf>,
    version: Option<String>,
    warnings: u32,
}

/// Một phần UI `toolInvocationSerialized`, dùng để biết tool lỗi hay không.
struct UiTool<'a> {
    part: &'a Value,
}

impl UiTool<'_> {
    fn status(&self) -> Option<ToolStatus> {
        let p = self.part;
        let failed_command = p
            .pointer("/toolSpecificData/terminalCommandState/exitCode")
            .and_then(Value::as_i64)
            .is_some_and(|c| c != 0);
        if p.get("resultError")
            .is_some_and(|e| !e.is_null() && e != false)
            || failed_command
        {
            return Some(ToolStatus::Error);
        }
        (p.get("isComplete").and_then(Value::as_bool) == Some(true)).then_some(ToolStatus::Ok)
    }

    /// Input đọc được từ phần UI: lệnh terminal, hoặc `rawInput` của tool khác.
    fn input(&self) -> Option<Map<String, Value>> {
        let data = self.part.get("toolSpecificData")?;
        match data.get("kind").and_then(Value::as_str)? {
            "terminal" => {
                let command = data.pointer("/commandLine/original")?.clone();
                Some(Map::from_iter([("command".to_owned(), command)]))
            }
            "input" => data.get("rawInput")?.as_object().cloned(),
            _ => None,
        }
    }
}

impl Builder {
    fn request(&mut self, req: &Value) {
        let Some(ts) = req
            .get("timestamp")
            .and_then(Value::as_i64)
            .and_then(from_ms)
        else {
            self.warnings += 1;
            return;
        };
        if self.version.is_none() {
            self.version = req
                .pointer("/agent/extensionVersion")
                .and_then(Value::as_str)
                .map(|v| v.chars().take(64).collect());
        }
        let text = match req.get("message") {
            Some(Value::String(s)) => Some(s.as_str()),
            Some(m) => m.get("text").and_then(Value::as_str),
            None => None,
        };
        if let Some(text) = text.filter(|t| !t.trim().is_empty()) {
            let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
            turn.text = Some(text.to_owned());
            self.turns.push(turn);
        }
        let model = req
            .get("modelId")
            .and_then(Value::as_str)
            .and_then(model_name);
        let parts: &[Value] = req
            .get("response")
            .and_then(Value::as_array)
            .map_or(&[], Vec::as_slice);
        let first = self.turns.len();
        let metadata = req.pointer("/result/metadata");
        let rounds = metadata
            .and_then(|m| m.get("toolCallRounds"))
            .and_then(Value::as_array)
            .filter(|r| !r.is_empty());
        match rounds {
            Some(rounds) => {
                let results = metadata.and_then(|m| m.get("toolCallResults"));
                self.rounds(rounds, results, parts, model, ts);
            }
            None => self.ui_parts(parts, model, ts),
        }
        self.finish_request(req, first);
    }

    /// Chế độ agent: đọc theo `toolCallRounds`.
    fn rounds(
        &mut self,
        rounds: &[Value],
        results: Option<&Value>,
        parts: &[Value],
        model: Option<&str>,
        request_ts: DateTime<Utc>,
    ) {
        let ui: HashMap<&str, UiTool> = parts
            .iter()
            .filter(|p| p.get("kind").and_then(Value::as_str) == Some("toolInvocationSerialized"))
            .filter_map(|p| Some((p.get("toolCallId")?.as_str()?, UiTool { part: p })))
            .collect();
        let mut ts = request_ts;
        for round in rounds {
            if let Some(t) = round
                .get("timestamp")
                .and_then(Value::as_i64)
                .and_then(from_ms)
            {
                ts = ts.max(t);
            }
            let model = round
                .get("modelId")
                .and_then(Value::as_str)
                .and_then(model_name)
                .or(model);
            if let Some(text) = round
                .get("response")
                .and_then(Value::as_str)
                .filter(|t| !t.trim().is_empty())
            {
                let mut turn = Turn::new(0, Role::Assistant, TurnKind::Reply, ts);
                turn.text = Some(text.to_owned());
                self.push_assistant(turn, model);
            }
            for call in round
                .get("toolCalls")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let (Some(id), Some(name)) = (
                    call.get("id").and_then(Value::as_str),
                    call.get("name")
                        .and_then(Value::as_str)
                        .filter(|n| !n.is_empty()),
                ) else {
                    self.warnings += 1;
                    continue;
                };
                let input = call.get("arguments").and_then(parse_arguments);
                let result = results.and_then(|r| r.get(id));
                let ui_id = id.split("__vscode").next().unwrap_or(id);
                let status = ui
                    .get(ui_id)
                    .or_else(|| ui.get(id))
                    .and_then(UiTool::status)
                    .or(result.map(|_| ToolStatus::Ok));
                self.tool_call(name, input, status, model, ts);
                if let (Some(result), Some(status)) = (result, status) {
                    self.tool_result(name, status, result_text(result), ts);
                }
            }
        }
    }

    /// Không có round: đọc phần UI theo thứ tự.
    fn ui_parts(&mut self, parts: &[Value], model: Option<&str>, ts: DateTime<Utc>) {
        let mut reply = String::new();
        for part in parts {
            match part.get("kind").and_then(Value::as_str) {
                Some("toolInvocationSerialized") => {
                    self.flush_reply(&mut reply, model, ts);
                    let Some(name) = part.get("toolId").and_then(Value::as_str) else {
                        self.warnings += 1;
                        continue;
                    };
                    let ui = UiTool { part };
                    self.tool_call(name, ui.input(), ui.status(), model, ts);
                }
                Some("markdownContent") => {
                    if let Some(v) = part.pointer("/content/value").and_then(Value::as_str) {
                        reply.push_str(v);
                    }
                }
                // `IMarkdownString` trần (bản cũ) không có `kind`.
                None => {
                    if let Some(v) = part.get("value").and_then(Value::as_str) {
                        reply.push_str(v);
                    }
                }
                _ => {}
            }
        }
        self.flush_reply(&mut reply, model, ts);
    }

    fn flush_reply(&mut self, reply: &mut String, model: Option<&str>, ts: DateTime<Utc>) {
        if !reply.trim().is_empty() {
            let mut turn = Turn::new(0, Role::Assistant, TurnKind::Reply, ts);
            turn.text = Some(std::mem::take(reply));
            self.push_assistant(turn, model);
        }
        reply.clear();
    }

    /// Token và trạng thái hủy của request, gắn vào turn assistant cuối của nó.
    fn finish_request(&mut self, req: &Value, first: usize) {
        let Some(last) = self.turns[first..]
            .iter()
            .rposition(|t| t.role == Role::Assistant)
            .map(|i| first + i)
        else {
            return;
        };
        let num = |k: &str| req.get(k).and_then(Value::as_u64);
        if let Some(input) = num("promptTokens") {
            self.turns[last].usage = Some(Usage {
                input,
                output: num("completionTokens").unwrap_or(0),
                cache_read: None,
                cache_write: None,
                estimated: Some(true),
            });
        }
        let cancelled = req.pointer("/modelState/value").and_then(Value::as_u64)
            == Some(MODEL_STATE_CANCELLED)
            || req.get("isCanceled").and_then(Value::as_bool) == Some(true);
        if cancelled {
            self.turns[last].interrupted = Some(true);
        }
    }

    fn push_assistant(&mut self, mut turn: Turn, model: Option<&str>) {
        if let Some(model) = model {
            turn.model = Some(Some(model.to_owned()));
        }
        self.turns.push(turn);
    }

    fn tool_call(
        &mut self,
        name: &str,
        input: Option<Map<String, Value>>,
        status: Option<ToolStatus>,
        model: Option<&str>,
        ts: DateTime<Utc>,
    ) {
        let input = input.map(|i| with_primary_path(name, i, self.cwd.as_deref()));
        let mut turn = Turn::new(0, Role::Assistant, TurnKind::ToolCall, ts);
        if status != Some(ToolStatus::Error) {
            turn.diff = input
                .as_ref()
                .and_then(|i| edit_diff(name, i, self.cwd.as_deref()));
        }
        turn.tool = Some(Tool {
            name: name.to_owned(),
            input,
            status,
        });
        self.push_assistant(turn, model);
    }

    fn tool_result(&mut self, name: &str, status: ToolStatus, text: String, ts: DateTime<Utc>) {
        let mut turn = Turn::new(0, Role::User, TurnKind::ToolResult, ts);
        turn.tool = Some(Tool {
            name: name.to_owned(),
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

    fn finish(mut self, id: &str) -> Option<NormalizedSession> {
        let started_at = self.turns.iter().map(|t| t.ts).min()?;
        let ended_at = self.turns.iter().map(|t| t.ts).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        Some(NormalizedSession {
            cwd: self.cwd,
            session: Session {
                source_id: AgentKind::CopilotVscode.source_id(id),
                agent: AgentKind::CopilotVscode,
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

fn from_ms(ms: i64) -> Option<DateTime<Utc>> {
    DateTime::from_timestamp_millis(ms)
}

/// `copilot/gpt-4.1` → `gpt-4.1`; `auto` (VS Code tự chọn) → `None`.
fn model_name(id: &str) -> Option<&str> {
    let name = id.rsplit('/').next().unwrap_or(id).trim();
    (!name.is_empty() && name != "auto").then_some(name)
}

/// `arguments` của round là chuỗi JSON; không phải object thì giữ nguyên chuỗi.
fn parse_arguments(v: &Value) -> Option<Map<String, Value>> {
    match v {
        Value::Object(m) => Some(m.clone()),
        Value::String(s) => match serde_json::from_str::<Value>(s) {
            Ok(Value::Object(m)) => Some(m),
            _ => Some(Map::from_iter([("arguments".to_owned(), v.clone())])),
        },
        _ => None,
    }
}

/// Text của `LanguageModelToolResult`: nối các `content[].value` là chuỗi (phần prompt-tsx
/// hay ảnh bị bỏ).
fn result_text(result: &Value) -> String {
    result
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| p.get("value").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Tool sửa nhiều file (`apply_patch`, `multi_replace_string_in_file`) không có khóa đường
/// dẫn ở cấp ngoài: thêm `path` là file chính (file nhạy cảm nếu có) để pipeline nhận ra file
/// nhạy cảm và bỏ nội dung, như adapter Codex.
fn with_primary_path(
    name: &str,
    mut input: Map<String, Value>,
    cwd: Option<&Path>,
) -> Map<String, Value> {
    let paths = match name {
        "apply_patch" => input
            .get("input")
            .and_then(Value::as_str)
            .map(|p| patch::input_paths(p, cwd))
            .unwrap_or_default(),
        "multi_replace_string_in_file" => replacements(&input)
            .filter_map(|r| r.get("filePath").and_then(Value::as_str))
            .map(|p| patch::resolve(cwd, p))
            .collect(),
        _ => return input,
    };
    if let Some(path) = patch::primary_path(&paths) {
        input.insert("path".into(), Value::String(path.clone()));
    }
    input
}

fn replacements(input: &Map<String, Value>) -> impl Iterator<Item = &Value> {
    input
        .get("replacements")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

/// Diff dựng từ input của tool sửa file (không biết số dòng thật, hunk bắt đầu từ dòng 1).
/// `insert_edit_into_file` gửi đoạn code có chỗ lược `...existing code...` nên không dựng.
fn edit_diff(name: &str, input: &Map<String, Value>, cwd: Option<&Path>) -> Option<Diff> {
    let text =
        |m: &Map<String, Value>, k: &str| m.get(k).and_then(Value::as_str).map(str::to_owned);
    match name {
        "apply_patch" => patch::from_input(&text(input, "input")?, cwd),
        "create_file" => created_file(
            &patch::resolve(cwd, &text(input, "filePath")?),
            &text(input, "content").unwrap_or_default(),
        ),
        "replace_string_in_file" => {
            let mut b = PatchBuilder::default();
            b.replace(&text(input, "oldString")?, &text(input, "newString")?);
            b.finish(&patch::resolve(cwd, &text(input, "filePath")?))
        }
        // Một diff mỗi turn: chỉ lấy các thay thế của file chính (`path` đã thêm ở trên).
        "multi_replace_string_in_file" => {
            let path = text(input, "path")?;
            let mut b = PatchBuilder::default();
            for r in replacements(input).filter_map(Value::as_object) {
                let file = text(r, "filePath").map(|p| patch::resolve(cwd, &p));
                if file.as_deref() == Some(path.as_str()) {
                    b.replace(&text(r, "oldString")?, &text(r, "newString")?);
                }
            }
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

    fn lines(values: &[Value]) -> Vec<RawEvent> {
        values
            .iter()
            .enumerate()
            .map(|(i, v)| RawEvent {
                offset: Offset(i as u64),
                value: v.clone(),
            })
            .collect()
    }

    #[test]
    fn replay_ap_dung_gan_them_cat_xoa() {
        let (state, warnings) = replay(&lines(&[
            json!({ "kind": 0, "v": { "requests": [], "customTitle": "a" } }),
            json!({ "kind": 2, "k": ["requests"], "v": [{ "id": 1 }, { "id": 2 }] }),
            json!({ "kind": 1, "k": ["requests", 1, "id"], "v": 3 }),
            json!({ "kind": 2, "k": ["requests"], "v": [{ "id": 4 }], "i": 1 }),
            json!({ "kind": 3, "k": ["customTitle"] }),
            json!({ "kind": 1, "k": ["requests", 9, "id"], "v": 0 }),
            Value::Null,
        ]));
        assert_eq!(
            state,
            Some(json!({ "requests": [{ "id": 1 }, { "id": 4 }] }))
        );
        assert_eq!(warnings, 2);
    }

    #[test]
    fn replay_can_dong_dau_tien() {
        let (state, warnings) = replay(&lines(&[json!({ "kind": 1, "k": ["a"], "v": 1 })]));
        assert_eq!(state, None);
        assert_eq!(warnings, 1);
    }

    #[test]
    fn multi_replace_lay_file_nhay_cam_lam_path() {
        let cwd = Path::new(r"C:\repo");
        let input = json!({ "replacements": [
            { "filePath": r"C:\repo\a.ts", "oldString": "x", "newString": "y" },
            { "filePath": r"C:\repo\.env", "oldString": "K=1", "newString": "K=2" },
        ] });
        let input = with_primary_path(
            "multi_replace_string_in_file",
            input.as_object().unwrap().clone(),
            Some(cwd),
        );
        assert_eq!(input["path"], json!(r"C:\repo\.env"));
        let d = edit_diff("multi_replace_string_in_file", &input, Some(cwd)).unwrap();
        assert_eq!(d.path, r"C:\repo\.env");
        assert_eq!((d.added, d.removed), (1, 1));
    }

    #[test]
    fn che_do_hoi_doc_phan_ui() {
        let state = json!({ "requests": [{
            "timestamp": 1_764_000_000_000_i64,
            "message": { "text": "giải thích" },
            "modelId": "copilot/auto",
            "isCanceled": true,
            "response": [
                { "value": "Hàm này " },
                { "kind": "markdownContent", "content": { "value": "trả về 1." } },
                { "kind": "toolInvocationSerialized", "toolId": "run_in_terminal",
                  "toolCallId": "t1", "isComplete": true,
                  "toolSpecificData": { "kind": "terminal",
                    "commandLine": { "original": "npm test" },
                    "terminalCommandState": { "exitCode": 1 } } },
            ],
        }, { "message": "thiếu timestamp" }] });
        let s = normalize("s", None, &state).unwrap();
        assert_eq!(s.turns.len(), 3);
        assert_eq!(s.turns[1].text.as_deref(), Some("Hàm này trả về 1."));
        assert_eq!(s.turns[1].model, None);
        let call = s.turns[2].tool.as_ref().unwrap();
        assert_eq!(call.status, Some(ToolStatus::Error));
        assert_eq!(call.input.as_ref().unwrap()["command"], json!("npm test"));
        assert_eq!(s.turns[2].interrupted, Some(true));
        assert_eq!(s.parse_warnings, 1);
    }
}
