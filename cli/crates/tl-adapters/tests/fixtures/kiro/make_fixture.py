"""Sinh fixture tổng hợp cho adapter Kiro (chưa có log thật trên máy dev).

Tên trường theo schema zod trong mã extension `kiro.kiroAgent` 1.1.873 (Kiro IDE 1.4.154).
Chạy: python make_fixture.py  (ghi đè thư mục 1.4.154/ cạnh file này).
"""
import hashlib
import json
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parent / "1.4.154"
CWD = "C:\\Users\\dev\\work\\shop"


def bucket(paths):
    """computeWorkspaceHash: sha256 các đường dẫn chuẩn hóa (chữ thường, '/'), 16 ký tự hex."""
    if not paths:
        return "_global"
    key = "\0".join(sorted(p.replace("\\", "/").lower() for p in paths))
    return hashlib.sha256(key.encode()).hexdigest()[:16]


def write_session(meta, rows, subs=None):
    d = ROOT / "sessions" / bucket(meta["workspacePaths"]) / meta["id"]
    d.mkdir(parents=True, exist_ok=True)
    text = json.dumps(meta, indent=2, ensure_ascii=False) + "\n"
    (d / "session.json").write_text(text, encoding="utf-8", newline="\n")
    (d / "messages.jsonl").write_text("".join(r + "\n" for r in rows), encoding="utf-8", newline="\n")
    for sub_id, sub_rows in (subs or {}).items():
        s = d / "sub-executions"
        s.mkdir(exist_ok=True)
        lines = "".join(r + "\n" for r in sub_rows)
        (s / f"{sub_id}.jsonl").write_text(lines, encoding="utf-8", newline="\n")


class Log:
    def __init__(self, start_sec):
        self.n = 0
        self.sec = start_sec
        self.rows = []

    def add(self, payload):
        self.n += 1
        self.sec += 1
        ts = f"2026-11-30T09:{self.sec // 60:02d}:{self.sec % 60:02d}.000Z"
        row = {"id": f"msg_{self.n:03d}", "timestamp": ts, "payload": payload}
        self.rows.append(json.dumps(row, ensure_ascii=False))

    def raw(self, line):
        self.rows.append(line)


def p(path):
    return CWD + "\\" + path


def main_session():
    """Chế độ vibe, Autopilot: sửa file, ghi .env, đổi model, lệnh lỗi, subagent, hủy."""
    main_id = "sess_7f3a9c1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b"
    sub_id = "subexec_5d6e7f80"
    e, t = "exec_1", "turn_1"
    ids = {"executionId": e, "turnId": t}
    log = Log(0)
    log.add({"type": "session_event", "category": "session_start"})
    log.add({"type": "turn_start", "boundarySource": "observed", **ids})
    log.add({"type": "user", "content": "Thêm hàm tính giảm giá vào src/cart.py và chạy test.",
             "source": "chat", "images": [{"data": "iVBORw0KGgo=", "mimeType": "image/png"}]})
    log.add({"type": "steering_inclusion", "documents": ["product.md"], **ids})
    log.add({"type": "assistant", "content": "Cần đọc file trước.", "operationType": "Reasoning", **ids})
    log.add({"type": "assistant", "content": "Tôi sẽ đọc `src/cart.py` trước.", "operationType": "Say", **ids})
    log.add({"type": "tool_call", "toolCallId": "tooluse_read1", "toolName": "read_file",
             "args": {"path": p("src\\cart.py")}, "status": "completed", "kind": "read",
             "actionType": "readFile", **ids})
    log.add({"type": "tool_result", "toolCallId": "tooluse_read1",
             "content": "def total(items):\n    return sum(items)\n", "success": True, "durationMs": 12, **ids})
    edit = {"path": p("src\\cart.py"), "oldStr": "def total(items):\n    return sum(items)\n",
            "newStr": "def total(items, discount=0):\n    return sum(items) * (1 - discount)\n"}
    for status in ["executing", "completed"]:
        log.add({"type": "tool_call", "toolCallId": "tooluse_edit1", "toolName": "str_replace", "args": edit,
                 "status": status, "kind": "edit", "actionType": "replace", "filePath": p("src\\cart.py"), **ids})
    log.add({"type": "tool_result", "toolCallId": "tooluse_edit1", "content": "Replaced 1 occurrence.",
             "success": True, **ids})
    log.add({"type": "tool_call", "toolCallId": "tooluse_env1", "toolName": "fs_write",
             "args": {"path": p(".env"), "text": "DISCOUNT_API_KEY=fake-discount-key-123\n"},
             "status": "completed", "kind": "edit", "actionType": "create", **ids})
    log.add({"type": "tool_result", "toolCallId": "tooluse_env1", "content": "Created .env", "success": True, **ids})
    log.add({"type": "model_route", "fromModel": "claude-sonnet-4.5", "toModel": "claude-haiku-4.5",
             "reason": "classifier", "handoffMode": "full"})
    log.add({"type": "tool_call", "toolCallId": "tooluse_run1", "toolName": "execute_pwsh",
             "args": {"command": "python -m pytest -q", "cwd": CWD}, "status": "completed", "kind": "execute",
             "actionType": "runCommand", **ids})
    log.add({"type": "tool_result", "toolCallId": "tooluse_run1", "content": "1 failed, 3 passed\nExit Code: 1",
             "success": False, "durationMs": 2310, **ids})
    log.add({"type": "tool_call", "toolCallId": "tooluse_sub1", "toolName": "invoke_sub_agent",
             "args": {"name": "context-gatherer", "prompt": "Tìm test của cart."}, "status": "completed",
             "kind": "other", "actionType": "invokeSubAgent", **ids})
    log.add({"type": "sub_agent_start", "parentExecutionId": e, "subSessionId": sub_id,
             "subAgentName": "context-gatherer", "prompt": "Tìm test của cart.", "explanation": "Tìm test"})
    log.add({"type": "assistant", "content": "Đang tìm test.", "operationType": "Say",
             "subExecutionId": sub_id, **ids})
    log.add({"type": "sub_agent_complete", "parentExecutionId": e, "subSessionId": sub_id,
             "response": "tests/test_cart.py", "status": "success"})
    log.add({"type": "tool_result", "toolCallId": "tooluse_sub1", "content": "tests/test_cart.py",
             "success": True, **ids})
    log.add({"type": "assistant", "content": "Đã thêm tham số `discount`. Một test đang lỗi, tôi sửa tiếp.",
             "operationType": "Say", **ids})
    log.add({"type": "usage_summary", "promptTurnSummaries": [{"usedTools": ["read_file", "str_replace"],
             "unit": "credit", "unitPlural": "credits", "usage": 1.27}], "elapsedTime": 41.2,
             "status": "success", **ids})
    log.add({"type": "turn_end", "boundarySource": "observed", "stopReason": "end_turn", **ids})
    log.raw('{"id":"msg_broken","timestamp":"2026-11-30T09:01:00.000Z","payload":{"type":"assistant"')
    ids2 = {"executionId": "exec_2", "turnId": "turn_2"}
    log.add({"type": "user", "content": "[notification/info] Hook lint-on-save đã chạy.", "source": "hook",
             "_meta": {"kiro": {"notification": {"kind": "system-notification"}}}})
    log.add({"type": "ContextualHookInvoked", "hookId": "lint-on-save", "operationId": "op1",
             "name": "Lint on save", "hookActionType": "runCommand", "status": "completed",
             "command": "ruff check", "exitCode": 0, **ids2})
    log.add({"type": "user", "content": "Dừng lại, để tôi tự sửa.", "source": "chat"})
    log.add({"type": "assistant", "content": "Được, tôi dừng ở đây", "operationType": "Say", **ids2})
    log.add({"type": "turn_end", "boundarySource": "recovered", "stopReason": "cancelled", **ids2})
    log.add({"type": "assistant", "operationType": "Summary", "summaryKind": "compaction",
             "content": "Tóm tắt: đã thêm discount vào total(), test test_total_discount còn lỗi."})
    log.add({"type": "tool_result", "toolCallId": "tooluse_khong_co", "content": "x", "success": True})

    sub = Log(30)
    sub_ids = {"executionId": e, "subExecutionId": sub_id}
    sub.add({"type": "user", "content": "Tìm test của cart.", "source": "api"})
    sub.add({"type": "tool_call", "toolCallId": "tooluse_grep1", "toolName": "grep_search",
             "args": {"query": "def test_", "includePattern": "tests/**"}, "status": "completed",
             "kind": "search", **sub_ids})
    sub.add({"type": "tool_result", "toolCallId": "tooluse_grep1",
             "content": "tests/test_cart.py:3:def test_total", "success": True, **sub_ids})
    sub.add({"type": "assistant", "content": "tests/test_cart.py", "operationType": "Say", **sub_ids})

    write_session({
        "schemaVersion": "1.0.0", "dataModelVersion": 1, "id": main_id, "title": "Giảm giá cho giỏ hàng",
        "agentMode": "vibe", "workspacePaths": [CWD], "rootPaths": [CWD],
        "createdAt": "2026-11-30T09:00:00.000Z", "lastModifiedAt": "2026-11-30T09:01:10.000Z",
        "modelId": "claude-sonnet-4.5", "autopilot": True,
    }, log.rows, {sub_id: sub.rows})
    return main_id


def child_session(parent_id):
    """Subagent chạy thành session riêng: chế độ plan, model auto, xóa file bị từ chối."""
    child = Log(120)
    child.add({"type": "user", "content": "Lập kế hoạch tách module thanh toán.", "source": "chat"})
    args = {"targetFile": p("src\\legacy_pay.py"), "explanation": "Không còn dùng"}
    child.add({"type": "tool_call", "toolCallId": "tooluse_del1", "toolName": "delete_file", "args": args,
               "status": "awaiting_approval", "kind": "delete"})
    child.add({"type": "pending_interaction", "interactionType": "tool_approval", "toolCallId": "tooluse_del1",
               "question": "Xóa file?", "options": [], "executionId": "exec_c"})
    child.add({"type": "interaction_resolved", "toolCallId": "tooluse_del1", "outcome": "rejected",
               "executionId": "exec_c", "rejectionReason": "Giữ lại"})
    child.add({"type": "tool_call", "toolCallId": "tooluse_del1", "toolName": "delete_file", "args": args,
               "status": "denied", "kind": "delete"})
    child.add({"type": "assistant", "content": "Kế hoạch: 1) tách payment/ 2) giữ legacy_pay.py.",
               "operationType": "Say"})
    write_session({
        "schemaVersion": "1.0.0", "id": "sess_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        "title": "Kế hoạch thanh toán", "agentMode": "plan", "workspacePaths": [CWD],
        "createdAt": "2026-11-30T09:02:00.000Z", "lastModifiedAt": "2026-11-30T09:02:10.000Z",
        "modelId": "auto", "parentSessionId": parent_id, "createdReason": "subagent",
    }, child.rows)


def global_session():
    """Không mở thư mục nào: nhóm _global, không có cwd."""
    g = Log(200)
    g.add({"type": "user", "content": "Giải thích async trong Python.", "source": "chat"})
    g.add({"type": "assistant", "content": "async/await cho phép...", "operationType": "Say"})
    write_session({
        "schemaVersion": "1.0.0", "id": "sess_global01", "title": "async", "agentMode": "vibe",
        "workspacePaths": [], "createdAt": "2026-11-30T09:03:20.000Z",
        "lastModifiedAt": "2026-11-30T09:03:22.000Z",
    }, g.rows)


def cli_v2_store():
    """Kho V2 riêng của Kiro CLI (`sessions/cli/`): bản V2 của session chính (cùng uuid với
    `sess_7f3a...`), tức session V2 đã được chép sang KAS; adapter phải bỏ bản V2."""
    cli = ROOT / "sessions" / "cli"
    cli.mkdir(parents=True)
    uid = "7f3a9c1e-2b4d-4e6f-8a0b-1c2d3e4f5a6b"
    meta = {"session_id": uid, "cwd": CWD, "created_at": "2026-11-30T08:59:00Z"}
    (cli / f"{uid}.json").write_text(json.dumps(meta, separators=(",", ":")) + "\n", encoding="utf-8",
                                     newline="\n")
    line = {"version": "v1", "kind": "Prompt",
            "data": {"message_id": "p1", "meta": {"timestamp": 1796029140},
                     "content": [{"kind": "text", "data": "Sửa giỏ hàng"}]}}
    (cli / f"{uid}.jsonl").write_text(json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n",
                                      encoding="utf-8", newline="\n")


def main():
    if ROOT.exists():
        shutil.rmtree(ROOT)
    child_session(main_session())
    global_session()
    cli_v2_store()


if __name__ == "__main__":
    main()
