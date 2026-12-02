"""Dựng fixture tổng hợp cho kho V2 của Kiro CLI (`sessions/cli/<uuid>.jsonl` + `.json`).

Không chép gì từ log thật: tên trường theo chuỗi serde trong `kiro-cli.exe` 3.8.1 và parser
`getagentseal/codeburn` (xem `src/kiro/cli_v2.rs`). Chạy lại: `python make_cli_v2_fixture.py`.
"""

import json
from datetime import datetime, timezone
from pathlib import Path

OUT = Path(__file__).parent / "cli-v2" / "sessions" / "cli"
SID = "5b2c8e1a-7d4f-4a3b-9c6e-0f1a2b3c4d5e"
CWD = r"C:\Users\dev\work\shop"


def secs(s: str) -> int:
    return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())


def entry(kind, data):
    return {"version": "v1", "kind": kind, "data": data}


def text(t):
    return {"kind": "text", "data": t}


def tool_use(tid, name, inp):
    return {"kind": "toolUse", "data": {"toolUseId": tid, "name": name, "input": inp}}


def result(tid, status, *blocks):
    return {"kind": "toolResult", "data": {"toolUseId": tid, "content": list(blocks), "status": status}}


lines = [
    entry("Prompt", {"message_id": "p1", "meta": {"timestamp": secs("2026-11-30T09:00:00Z")},
                     "content": [text("Thêm file hello.py in ra Hello rồi chạy thử"),
                                 {"kind": "image", "data": {"format": "png", "source": {"bytes": []}}}]}),
    entry("AssistantMessage", {"message_id": "a1", "content": [
        {"kind": "thinking", "data": {"text": "cần tạo file", "signature": "x"}},
        text("Tôi sẽ tạo file rồi chạy."),
        tool_use("tooluse_1", "fs_write", {"command": "create", "path": "hello.py",
                                            "content": "print('Hello')\n"}),
    ]}),
    entry("ToolResults", {"message_id": "r1", "content": [result("tooluse_1", "success", text("Đã tạo hello.py"))],
                          "results": {}}),
    entry("AssistantMessage", {"message_id": "a2", "content": [
        tool_use("tooluse_2", "shell", {"command": "python hello.py", "summary": "chạy thử"}),
    ]}),
    entry("ToolResults", {"message_id": "r2", "content": [
        result("tooluse_2", "error", {"kind": "json", "data": {"exit_status": "1", "stderr": "python: not found"}}),
    ]}),
    entry("AssistantMessage", {"message_id": "a3", "content": [text("Máy chưa có python trong PATH.")]}),
    "{\"version\":\"v1\",\"kind\":\"AssistantMessage\",\"data\":{\"content\":[",
    entry("Prompt", {"message_id": "p2", "meta": {"timestamp": secs("2026-11-30T09:03:00Z")},
                     "content": [text("Đổi thành Xin chào")]}),
    entry("AssistantMessage", {"message_id": "a4", "content": [
        tool_use("tooluse_3", "fs_write", {"command": "strReplace", "path": CWD + r"\hello.py",
                                            "oldStr": "Hello", "newStr": "Xin chào"}),
    ]}),
    entry("ToolResults", {"message_id": "r3", "content": [
        result("tooluse_3", "success", text("ok")),
        result("tooluse_9", "success", text("không có lời gọi")),
    ]}),
    entry("Compaction", {"summary": "Đã tạo hello.py và đổi lời chào.", "strategy": {}, "messages_snapshot": []}),
    entry("Prompt", {"message_id": "p3", "meta": {"timestamp": secs("2026-11-30T09:05:00Z")},
                     "content": [text("Viết test")]}),
    entry("AssistantMessage", {"message_id": "a5", "content": [text("Đang viết test...")]}),
    entry("CancelledPrompt", {}),
    entry("Clear", {}),
]

meta = {
    "session_id": SID,
    "title": "Thêm hello.py",
    "cwd": CWD,
    "created_at": "2026-11-30T08:59:58.120Z",
    "updated_at": "2026-11-30T09:05:20.500Z",
    "parent_session_id": None,
    "session_created_reason": None,
    "session_state": {
        "rts_model_state": {"model_info": {"model_id": "claude-sonnet-5.5"}},
        "conversation_metadata": {"user_turn_metadatas": [
            {"loop_id": "l1", "message_ids": ["p1", "a1", "r1", "a2", "r2", "a3"], "total_request_count": 3,
             "end_timestamp": "2026-11-30T09:00:40Z", "input_token_count": 12400, "output_token_count": 310,
             "cache_read_input_token_count": 9000, "cache_write_input_token_count": 2000,
             "metering_usage": [{"value": 0.4, "unit": "credit"}]},
            {"loop_id": "l2", "message_ids": ["p2", "a4", "r3"], "total_request_count": 2,
             "end_timestamp": "2026-11-30T09:03:15Z", "input_token_count": 15000, "output_token_count": 120,
             "cache_read_input_token_count": 14000, "cache_write_input_token_count": 0,
             "metering_usage": []},
        ]},
    },
}

OUT.mkdir(parents=True, exist_ok=True)
with open(OUT / f"{SID}.jsonl", "w", encoding="utf-8", newline="\n") as f:
    for line in lines:
        f.write((line if isinstance(line, str) else json.dumps(line, ensure_ascii=False, separators=(",", ":"))) + "\n")
with open(OUT / f"{SID}.json", "w", encoding="utf-8", newline="\n") as f:
    json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
