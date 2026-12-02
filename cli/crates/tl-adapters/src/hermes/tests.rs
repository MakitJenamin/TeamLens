use std::path::PathBuf;

use serde_json::json;
use tl_core::session::{ToolStatus, TurnKind};

use super::normalize::normalize;
use super::HermesAdapter;
use crate::{Adapter, Offset, RawEvent};

fn event(messages: serde_json::Value) -> RawEvent {
    RawEvent {
        offset: Offset(1),
        value: json!({
            "session": {"id": "s1", "model": "m", "cwd": "C:\\w", "input_tokens": 10, "output_tokens": 2},
            "messages": messages,
        }),
    }
}

#[test]
fn usage_moves_to_last_assistant_turn() {
    let s = normalize(&event(json!([
        {"role": "user", "content": "a", "timestamp": 1.0},
        {"role": "assistant", "content": "b", "timestamp": 2.0},
        {"role": "user", "content": "c", "timestamp": 3.0},
        {"role": "assistant", "content": "d", "timestamp": 4.0},
    ])))
    .unwrap();
    let with_usage: Vec<u32> = s
        .turns
        .iter()
        .filter(|t| t.usage.is_some())
        .map(|t| t.seq)
        .collect();
    assert_eq!(with_usage, vec![3]);
}

#[test]
fn tool_result_pairs_by_id_prefix_and_reads_exit_code() {
    let s = normalize(&event(json!([
        {"role": "assistant", "timestamp": 1.0,
         "tool_calls": "[{\"id\": \"c1|item\", \"function\": {\"name\": \"terminal\", \"arguments\": \"{\\\"command\\\": \\\"ls\\\"}\"}}]"},
        {"role": "tool", "tool_call_id": "c1", "content": "{\"output\": \"x\", \"exit_code\": 2}", "timestamp": 2.0},
    ])))
    .unwrap();
    assert_eq!(s.parse_warnings, 0);
    let call = s.turns[0].tool.as_ref().unwrap();
    assert_eq!(call.status, Some(ToolStatus::Error));
    assert_eq!(call.input.as_ref().unwrap()["command"], "ls");
    assert_eq!(s.turns[1].kind, TurnKind::ToolResult);
    assert_eq!(s.turns[1].output.as_ref().unwrap().text, "x");
}

#[test]
fn bad_rows_count_as_warnings() {
    let s = normalize(&event(json!([
        {"role": "user", "content": "a", "timestamp": 1.0},
        {"role": "user", "content": "thiếu timestamp"},
        {"content": "thiếu role", "timestamp": 2.0},
        {"role": "assistant", "tool_calls": "[{\"id\": \"c\"}]", "timestamp": 3.0},
    ])))
    .unwrap();
    assert_eq!(s.parse_warnings, 3);
    assert_eq!(s.turns.len(), 1);
}

#[test]
fn session_without_turns_is_dropped() {
    assert!(normalize(&event(json!([
        {"role": "system", "content": "x", "timestamp": 1.0}
    ])))
    .is_none());
}

#[test]
fn missing_home_finds_nothing() {
    let adapter = HermesAdapter::new(vec![PathBuf::from("không-có-thư-mục-này")]);
    assert!(adapter.discover().is_empty());
    assert!(adapter.watch_dirs().is_empty());
}
