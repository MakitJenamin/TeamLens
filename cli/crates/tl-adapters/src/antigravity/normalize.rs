//! Chuyển `transcript_full.jsonl` của Antigravity thành [`NormalizedSession`].
//!
//! Định dạng là nội bộ của Antigravity (không có tài liệu), kiểm chứng trên log thật của
//! IDE và CLI. Mỗi dòng là một bước:
//! `{ step_index, source, type, status, created_at, content?, thinking?, tool_calls?,
//! exit_code?, error?, model?, input_tokens?, output_tokens?, cache_read_tokens? }`.
//!
//! Mỗi bước được phân loại đúng một lần theo `(source, type)` ở [`Step::classify`]:
//!
//! - `USER_EXPLICIT`/`USER_INPUT` → prompt. Prompt thật nằm trong `<USER_REQUEST>`; phần
//!   `<ADDITIONAL_METADATA>` (giờ máy, file đang mở) bị bỏ. `<USER_SETTINGS_CHANGE>` đổi
//!   `Model Selection` sang `<Tên> (<Mức>)` → `model`, `reasoning_effort` của các turn
//!   assistant sau đó. Bản CLI mới ghi id model trên từng bước planner
//!   (`model: "gemini-4-hydrogen-high"`): có thì dùng id đó, đuôi mức suy luận tách ra
//!   `reasoning_effort`.
//! - `MODEL`/`PLANNER_RESPONSE` → turn `reply` (nếu có `content`) rồi mỗi phần tử
//!   `tool_calls` một turn `tool_call`; `thinking` không gửi. Token gắn vào turn assistant
//!   đầu tiên của bước; `input_tokens` không gồm phần đọc từ cache (log thật: input 3027,
//!   cache_read 14136 ở bước thứ hai).
//! - Bước `MODEL` khác (`RUN_COMMAND`, `VIEW_FILE`, `CODE_ACTION`...) là kết quả của tool
//!   gọi sớm nhất chưa có kết quả (hàng đợi FIFO, theo thứ tự gọi). Lỗi khi `exit_code` khác
//!   0 hoặc có `error`. Hai dòng đầu `Created At:`/`Completed At:` của output bị bỏ.
//! - `SYSTEM`/`ERROR_MESSAGE` khi đang có tool chờ → kết quả lỗi của tool đó; không thì bỏ.
//! - `SYSTEM`/`CHECKPOINT` → turn `compaction` (role `system`).
//! - `CONVERSATION_HISTORY`, `KNOWLEDGE_ARTIFACTS`, `SYSTEM_MESSAGE`: bỏ có chủ đích.
//! - Loại lạ, dòng hỏng, thiếu `created_at` → `parse_warnings`.
//! - Xử lý theo `step_index` (không theo thứ tự dòng trong file, xem [`in_step_order`]).
//! - Prompt hoặc bước planner mới xóa các tool còn chờ (tool không có kết quả).

use std::collections::{HashSet, VecDeque};
use std::path::PathBuf;

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use tl_core::session::{
    AgentKind, Diff, NormalizedSession, Output, Role, Session, Tool, ToolStatus, Turn, TurnKind,
    Usage,
};

use crate::claude_code::diff::{created_file, PatchBuilder};
use crate::RawEvent;

/// Khóa trong `args` chỉ phục vụ giao diện của Antigravity.
const UI_ARG_KEYS: [&str; 2] = ["toolAction", "toolSummary"];

/// Dòng đầu output của tool, không phải output thật.
const RESULT_HEADER_PREFIXES: [&str; 2] = ["Created At:", "Completed At:"];

/// Loại bước, phân từ `(source, type)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Prompt,
    Planner,
    ToolResult,
    ToolError,
    Compaction,
    Ignored,
    Unknown,
}

impl Step {
    fn classify(source: &str, kind: &str) -> Self {
        match (source, kind) {
            ("USER_EXPLICIT", "USER_INPUT") => Self::Prompt,
            ("MODEL", "PLANNER_RESPONSE") => Self::Planner,
            ("MODEL", _) => Self::ToolResult,
            ("SYSTEM", "ERROR_MESSAGE") => Self::ToolError,
            ("SYSTEM", "CHECKPOINT") => Self::Compaction,
            ("SYSTEM", "CONVERSATION_HISTORY" | "KNOWLEDGE_ARTIFACTS" | "SYSTEM_MESSAGE") => {
                Self::Ignored
            }
            _ => Self::Unknown,
        }
    }
}

/// Chuẩn hóa transcript của cuộc hội thoại `id`. Không có turn nào → `None`.
pub(crate) fn normalize(
    id: &str,
    cwd: Option<PathBuf>,
    events: &[RawEvent],
) -> Option<NormalizedSession> {
    let mut b = Builder::default();
    for value in in_step_order(events) {
        b.push(value);
    }
    b.finish(id, cwd)
}

/// Các dòng theo `step_index`. File thường đúng thứ tự, nhưng đôi khi kết quả tool được ghi
/// trước bước planner gọi nó (bước 260 nằm trước bước 259).
///
/// Một `step_index` gặp lại lần hai là nhánh mới: hội thoại được chạy lại từ bước đó (log
/// thật: bước 528–533 rồi lại 528 với prompt khác). Mỗi nhánh sắp riêng, các nhánh giữ thứ
/// tự trong file, nên cả lần chạy cũ lẫn mới đều còn và không xen nhau. Dòng thiếu
/// `step_index` (hoặc hỏng) đi theo dòng ngay trước nó.
fn in_step_order(events: &[RawEvent]) -> Vec<&Value> {
    let mut branch = 0u32;
    let mut seen = HashSet::new();
    let mut last = 0;
    let mut keyed: Vec<((u32, u64), &Value)> = events
        .iter()
        .map(|e| {
            if let Some(step) = e.value.get("step_index").and_then(Value::as_u64) {
                if !seen.insert(step) {
                    branch += 1;
                    seen.clear();
                    seen.insert(step);
                }
                last = step;
            }
            ((branch, last), &e.value)
        })
        .collect();
    keyed.sort_by_key(|(key, _)| *key);
    keyed.into_iter().map(|(_, v)| v).collect()
}

/// `Cwd` của lệnh `run_command` đầu tiên, dùng khi DB không có thư mục làm việc.
pub(crate) fn first_command_cwd(events: &[RawEvent]) -> Option<PathBuf> {
    events
        .iter()
        .filter_map(|e| e.value.get("tool_calls").and_then(Value::as_array))
        .flatten()
        .filter(|call| call.get("name").and_then(Value::as_str) == Some("run_command"))
        .find_map(|call| {
            call.pointer("/args/Cwd")
                .and_then(Value::as_str)
                .filter(|c| !c.trim().is_empty())
        })
        .map(PathBuf::from)
}

#[derive(Default)]
struct Builder {
    turns: Vec<Turn>,
    /// Vị trí các turn `tool_call` chưa có kết quả, theo thứ tự gọi.
    pending: VecDeque<usize>,
    model: Option<String>,
    effort: Option<String>,
    warnings: u32,
}

impl Builder {
    fn push(&mut self, line: &Value) {
        let str_of = |k: &str| line.get(k).and_then(Value::as_str);
        let step = match (str_of("source"), str_of("type")) {
            (Some(source), Some(kind)) => Step::classify(source, kind),
            _ => Step::Unknown,
        };
        if step == Step::Ignored {
            return;
        }
        let ts = str_of("created_at")
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|t| t.with_timezone(&Utc));
        let Some(ts) = ts.filter(|_| step != Step::Unknown) else {
            self.warnings += 1;
            return;
        };
        let content = str_of("content").unwrap_or("");
        match step {
            Step::Prompt => self.prompt(content, ts),
            Step::Planner => self.planner(line, content, ts),
            Step::ToolResult => self.tool_result(line, content, ts),
            Step::ToolError => {
                if !self.pending.is_empty() {
                    self.tool_result(line, content, ts);
                }
            }
            Step::Compaction => {
                let mut turn = Turn::new(0, Role::System, TurnKind::Compaction, ts);
                turn.text = Some(content.to_owned()).filter(|t| !t.trim().is_empty());
                self.turns.push(turn);
            }
            Step::Ignored | Step::Unknown => {}
        }
    }

    fn prompt(&mut self, content: &str, ts: DateTime<Utc>) {
        self.pending.clear();
        if let Some(settings) = tag_body(content, "USER_SETTINGS_CHANGE") {
            if let Some((model, effort)) = model_selection(settings) {
                self.model = Some(model);
                self.effort = effort;
            }
        }
        let text = tag_body(content, "USER_REQUEST").unwrap_or(content).trim();
        if text.is_empty() {
            return;
        }
        let mut turn = Turn::new(0, Role::User, TurnKind::Prompt, ts);
        turn.text = Some(text.to_owned());
        self.turns.push(turn);
    }

    fn planner(&mut self, line: &Value, content: &str, ts: DateTime<Utc>) {
        self.pending.clear();
        if let Some((model, effort)) = step_model(line) {
            self.model = Some(model);
            if effort.is_some() {
                self.effort = effort;
            }
        }
        let first = self.turns.len();
        if !content.trim().is_empty() {
            let mut turn = Turn::new(0, Role::Assistant, TurnKind::Reply, ts);
            turn.text = Some(content.to_owned());
            self.push_assistant(turn);
        }
        for call in line
            .get("tool_calls")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(name) = call
                .get("name")
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty())
            else {
                self.warnings += 1;
                continue;
            };
            let input = call.get("args").and_then(Value::as_object).map(|args| {
                let mut input = args.clone();
                for key in UI_ARG_KEYS {
                    input.remove(key);
                }
                input
            });
            let mut turn = Turn::new(0, Role::Assistant, TurnKind::ToolCall, ts);
            turn.diff = input.as_ref().and_then(|i| edit_diff(name, i));
            turn.tool = Some(Tool {
                name: name.to_owned(),
                input,
                status: None,
            });
            let i = self.push_assistant(turn);
            self.pending.push_back(i);
        }
        // Bước không sinh turn nào (chỉ `thinking`): cộng vào turn assistant gần nhất.
        let target = if first < self.turns.len() {
            Some(first)
        } else {
            self.turns.iter().rposition(|t| t.role == Role::Assistant)
        };
        if let (Some(usage), Some(i)) = (parse_usage(line), target) {
            let slot = &mut self.turns[i].usage;
            *slot = Some(match slot.take() {
                Some(old) => Usage {
                    input: old.input + usage.input,
                    output: old.output + usage.output,
                    cache_read: Some(old.cache_read.unwrap_or(0) + usage.cache_read.unwrap_or(0)),
                    ..old
                },
                None => usage,
            });
        }
    }

    fn push_assistant(&mut self, mut turn: Turn) -> usize {
        if let Some(model) = &self.model {
            turn.model = Some(Some(model.clone()));
            turn.reasoning_effort = Some(self.effort.clone());
        }
        self.turns.push(turn);
        self.turns.len() - 1
    }

    fn tool_result(&mut self, line: &Value, content: &str, ts: DateTime<Utc>) {
        let error = line
            .get("error")
            .and_then(Value::as_str)
            .filter(|e| !e.is_empty());
        let failed = error.is_some()
            || line
                .get("exit_code")
                .and_then(Value::as_i64)
                .is_some_and(|c| c != 0);
        let status = if failed {
            ToolStatus::Error
        } else {
            ToolStatus::Ok
        };
        let call = self.pending.pop_front().map(|i| &mut self.turns[i]);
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
                line.get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_ascii_lowercase()
            }
        };
        let mut turn = Turn::new(0, Role::User, TurnKind::ToolResult, ts);
        turn.tool = Some(Tool {
            name,
            input: None,
            status: Some(status),
        });
        turn.output = Some(Output {
            text: error.map_or_else(|| strip_result_header(content).to_owned(), str::to_owned),
            truncated: false,
            original_bytes: None,
        });
        self.turns.push(turn);
    }

    fn finish(mut self, id: &str, cwd: Option<PathBuf>) -> Option<NormalizedSession> {
        let started_at = self.turns.iter().map(|t| t.ts).min()?;
        let ended_at = self.turns.iter().map(|t| t.ts).max();
        for (seq, turn) in self.turns.iter_mut().enumerate() {
            turn.seq = u32::try_from(seq).unwrap_or(u32::MAX);
        }
        Some(NormalizedSession {
            cwd,
            session: Session {
                source_id: AgentKind::Antigravity.source_id(id),
                agent: AgentKind::Antigravity,
                agent_version: None,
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

/// Phần giữa `<tag>` và `</tag>`; `None` khi không có thẻ mở.
fn tag_body<'a>(content: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let start = content.find(&open)? + open.len();
    let rest = &content[start..];
    let end = rest.find(&format!("</{tag}>")).unwrap_or(rest.len());
    Some(&rest[..end])
}

/// Dòng ``The user changed setting `Model Selection` from X to Gemini 4 Neon (High). ...``
/// → (`Gemini 4 Neon`, `Some("high")`). Lấy lần đổi cuối nếu có nhiều.
fn model_selection(settings: &str) -> Option<(String, Option<String>)> {
    let line = settings
        .lines()
        .rev()
        .find(|l| l.contains("`Model Selection`"))?;
    let after_from = &line[line.find(" from ")? + " from ".len()..];
    let value = &after_from[after_from.find(" to ")? + " to ".len()..];
    let value = value
        .split(". ")
        .next()?
        .trim()
        .trim_end_matches('.')
        .trim();
    let (name, effort) = match value.strip_suffix(')').and_then(|v| v.rsplit_once(" (")) {
        Some((name, effort)) => (name.trim(), Some(effort.trim().to_lowercase())),
        None => (value, None),
    };
    if name.is_empty() || name == "None" {
        return None;
    }
    let effort = effort
        .filter(|e| !e.is_empty())
        .map(|e| e.chars().take(32).collect());
    Some((name.chars().take(128).collect(), effort))
}

/// Bỏ các dòng `Created At:`/`Completed At:` ở đầu output.
fn strip_result_header(content: &str) -> &str {
    let mut rest = content;
    while RESULT_HEADER_PREFIXES.iter().any(|p| rest.starts_with(p)) {
        rest = rest.split_once('\n').map_or("", |(_, tail)| tail);
    }
    rest
}

/// Diff dựng từ input của tool sửa file (không biết số dòng thật, hunk bắt đầu từ dòng 1).
fn edit_diff(name: &str, input: &Map<String, Value>) -> Option<Diff> {
    fn text<'a>(m: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
        m.get(k).and_then(Value::as_str)
    }
    // IDE: `TargetFile`; CLI 1.5+: `Path`.
    let path = text(input, "TargetFile").or_else(|| text(input, "Path"))?;
    let replace = |target: &str, replacement: &str| {
        let mut b = PatchBuilder::default();
        b.replace(text(input, target)?, text(input, replacement)?);
        b.finish(path)
    };
    match name {
        "write_to_file" => created_file(path, text(input, "CodeContent")?),
        "write_file" => created_file(path, text(input, "Content")?),
        "replace_file_content" => replace("TargetContent", "ReplacementContent"),
        "edit_file" => replace("Target", "Replacement"),
        "multi_replace_file_content" => {
            let mut b = PatchBuilder::default();
            for chunk in input.get("ReplacementChunks")?.as_array()? {
                let chunk = chunk.as_object()?;
                b.replace(
                    text(chunk, "TargetContent")?,
                    text(chunk, "ReplacementContent")?,
                );
            }
            b.finish(path)
        }
        _ => None,
    }
}

/// Mức suy luận có thể nằm ở đuôi id model.
const EFFORT_SUFFIXES: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/// Id model trên bước planner: `gemini-4-hydrogen-high` → (`gemini-4-hydrogen`,
/// `Some("high")`). Id không có đuôi mức suy luận thì giữ nguyên, mức là `None`.
fn step_model(line: &Value) -> Option<(String, Option<String>)> {
    let id = line.get("model")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let (name, effort) = match id.rsplit_once('-') {
        Some((name, effort)) if !name.is_empty() && EFFORT_SUFFIXES.contains(&effort) => {
            (name, Some(effort.to_owned()))
        }
        _ => (id, None),
    };
    Some((name.chars().take(128).collect(), effort))
}

/// Token của bước planner (bản CLI). `input_tokens` không gồm phần đọc từ cache.
fn parse_usage(line: &Value) -> Option<Usage> {
    let num = |k: &str| line.get(k).and_then(Value::as_u64);
    Some(Usage {
        input: num("input_tokens")?,
        output: num("output_tokens").unwrap_or(0),
        cache_read: Some(num("cache_read_tokens").unwrap_or(0)),
        cache_write: None,
        estimated: None,
    })
}
