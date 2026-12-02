"""Che log `events.jsonl` của Copilot CLI để làm fixture.

Dùng: python sanitize.py <events.jsonl gốc> <file đích> [--map cũ=mới ...]

- Chỉ giữ khóa adapter cần (xem `KEEP`); sự kiện loại khác rút về `{type, timestamp, id,
  parentId, data: {}}` để test vẫn thấy adapter bỏ qua đúng.
- `apiCallId`/`usageId` (chuỗi mờ dài) thay bằng `API_<n>`, giữ khớp giữa các sự kiện.
- Chuỗi dài hơn 400 ký tự bị cắt.
- Thay trên toàn dòng: `C:\\Users\\<tên>` (mọi dạng) → `C:\\Users\\dev`, tên máy → `DEV-PC`,
  email → `dev@example.com`, token (`gh?_`, `github_pat_`, `sk-`) → `[REDACTED]`, rồi các
  cặp `--map` (`/` trong cặp khớp mọi dạng dấu phân cách đường dẫn); cuối cùng mọi chỗ còn
  tên người dùng → `dev`.
- Tự kiểm tra: còn tên người dùng, tên máy, email lạ hay mẫu token thì không ghi, thoát mã 1.
"""

import json
import os
import re
import sys

KEEP = {
    "session.start": ["sessionId", "version", "producer", "copilotVersion", "startTime", "context"],
    "session.context_changed": ["cwd", "gitRoot", "repository", "hostType", "branch"],
    "session.model_change": ["source", "newModel", "reasoningEffort"],
    "user.message": ["content", "interactionId", "turnId"],
    "assistant.turn_start": ["turnId", "interactionId"],
    "assistant.turn_end": ["turnId"],
    "assistant.message": ["apiCallId", "model", "content", "toolRequests", "turnId", "phase"],
    "tool.execution_start": ["toolCallId", "toolName", "arguments", "turnId", "model"],
    "tool.execution_complete": [
        "toolCallId", "model", "success", "result", "error", "shellExecution", "fileEdits", "turnId",
    ],
    "session.usage_record": ["usage"],
    "abort": ["reason"],
    "session.compaction_complete": ["success", "summaryContent"],
    "session.shutdown": ["shutdownType", "currentModel", "codeChanges"],
}
USAGE_KEEP = [
    "model", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens",
    "reasoningTokens", "reasoningEffort", "accounting",
]
TOKEN = re.compile(r"(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}")
ALLOWED_EMAIL = {"dev@example.com", "Copilot@users.noreply.github.com"}


def map_path(text, old, new):
    """Thay `old` bằng `new`; `/` trong hai chuỗi khớp mọi dạng dấu phân cách đường dẫn
    (`/`, dấu gạch ngược đơn hoặc kép trong JSON), kết quả giữ đúng dạng đã gặp."""
    pattern = r"([\\/]+)".join(re.escape(p) for p in old.split("/"))

    def repl(m):
        sep = m.group(1) if m.lastindex else "/"
        return new.replace("/", sep)

    return re.sub(pattern, repl, text)


def main():
    args = sys.argv[1:]
    src, dst = args[0], args[1]
    maps = [args[i + 1].split("=", 1) for i in range(2, len(args) - 1) if args[i] == "--map"]
    user = os.environ.get("USERNAME") or os.environ.get("USER") or ""
    host = os.environ.get("COMPUTERNAME") or ""
    api_ids = {}

    def api(v):
        return api_ids.setdefault(v, f"API_{len(api_ids) + 1}")

    def cut(v):
        if isinstance(v, str):
            return v if len(v) <= 400 else v[:400] + "…[cắt khi làm fixture]"
        if isinstance(v, list):
            return [cut(x) for x in v]
        if isinstance(v, dict):
            return {k: cut(x) for k, x in v.items()}
        return v

    out = []
    for line in open(src, encoding="utf-8"):
        if not line.strip():
            continue
        e = json.loads(line)
        data = e.get("data") or {}
        keep = KEEP.get(e.get("type"), [])
        d = {k: data[k] for k in keep if k in data}
        if "apiCallId" in d:
            d["apiCallId"] = api(d["apiCallId"])
        if "usage" in d:
            u = {k: d["usage"][k] for k in USAGE_KEEP if k in d["usage"]}
            if "accounting" in u:
                u["accounting"] = {"usageId": api(u["accounting"].get("usageId", ""))}
            d["usage"] = u
        if isinstance(d.get("result"), dict):
            d["result"] = {k: d["result"][k] for k in ("content",) if k in d["result"]}
        row = {k: e[k] for k in ("type", "timestamp", "id", "parentId", "agentId") if k in e}
        row["data"] = cut(d)
        text = json.dumps(row, ensure_ascii=False)
        if user:
            for form in (user, user.lower()):
                text = text.replace(f"C:\\\\Users\\\\{form}", "C:\\\\Users\\\\dev")
                text = text.replace(f"C:/Users/{form}", "C:/Users/dev")
                text = text.replace(f"/c/Users/{form}", "/c/Users/dev")
        if host:
            text = text.replace(host, "DEV-PC")
        text = TOKEN.sub("[REDACTED]", text)
        text = EMAIL.sub(lambda m: m.group(0) if m.group(0) in ALLOWED_EMAIL else "dev@example.com", text)
        for old, new in maps:
            text = map_path(text, old, new)
        if user:
            text = re.sub(re.escape(user), "dev", text, flags=re.I)
        out.append(text)

    blob = "\n".join(out)
    bad = [w for w in (user, host) if w and w.lower() in blob.lower()]
    if bad or TOKEN.search(blob):
        print(f"còn thông tin cá nhân: {bad}", file=sys.stderr)
        sys.exit(1)
    os.makedirs(os.path.dirname(dst) or ".", exist_ok=True)
    with open(dst, "w", encoding="utf-8", newline="\n") as f:
        f.write(blob + "\n")


if __name__ == "__main__":
    main()
