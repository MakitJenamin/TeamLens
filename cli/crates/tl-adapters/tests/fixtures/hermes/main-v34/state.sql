-- DDL bảng system_prompts, sessions, messages chép từ NousResearch/hermes-agent@90f5ed2c
-- persistence/sqlite/_schema_ddl.py (schema v34). Dữ liệu bên dưới dựng tay (không phải log thật).
CREATE TABLE IF NOT EXISTS system_prompts (
    hash TEXT PRIMARY KEY,
    prompt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    runtime_revision INTEGER NOT NULL DEFAULT 0,
    runtime_generation INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    created_source TEXT,
    user_id TEXT,
    session_key TEXT,
    chat_id TEXT,
    chat_type TEXT,
    thread_id TEXT,
    display_name TEXT,
    origin_json TEXT,
    expiry_finalized INTEGER DEFAULT 0,
    model TEXT,
    model_config TEXT,
    system_prompt TEXT,
    system_prompt_hash TEXT,
    parent_session_id TEXT,
    started_at REAL NOT NULL,
    ended_at REAL,
    end_reason TEXT,
    message_count INTEGER DEFAULT 0,
    tool_call_count INTEGER DEFAULT 0,
    input_tokens INTEGER DEFAULT 0,
    output_tokens INTEGER DEFAULT 0,
    cache_read_tokens INTEGER DEFAULT 0,
    cache_write_tokens INTEGER DEFAULT 0,
    reasoning_tokens INTEGER DEFAULT 0,
    cwd TEXT,
    git_branch TEXT,
    git_repo_root TEXT,
    git_metadata_generation INTEGER NOT NULL DEFAULT 0,
    billing_provider TEXT,
    billing_base_url TEXT,
    billing_mode TEXT,
    estimated_cost_usd REAL,
    actual_cost_usd REAL,
    cost_status TEXT,
    cost_source TEXT,
    pricing_version TEXT,
    title TEXT,
    title_source TEXT,
    last_activity_at REAL,
    last_activity_description TEXT,
    last_activity_provenance TEXT,
    api_call_count INTEGER DEFAULT 0,
    handoff_state TEXT,
    handoff_platform TEXT,
    handoff_error TEXT,
    compression_failure_cooldown_until REAL,
    compression_failure_error TEXT,
    compression_fallback_streak INTEGER NOT NULL DEFAULT 0,
    compression_ineffective_count INTEGER NOT NULL DEFAULT 0,
    compression_recovery_deadline REAL,
    compression_overload_streak INTEGER NOT NULL DEFAULT 0,
    profile_name TEXT,
    transport_profile TEXT,
    rewind_count INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    auto_archived INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    last_read_at REAL,
    tool_names TEXT,
    transcript_revision INTEGER NOT NULL DEFAULT 0,
    prompt_cache_clock TEXT,
    FOREIGN KEY (parent_session_id) REFERENCES sessions(id),
    FOREIGN KEY (system_prompt_hash) REFERENCES system_prompts(hash)
);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    role TEXT NOT NULL,
    content TEXT,
    tool_call_id TEXT,
    tool_calls TEXT,
    tool_name TEXT,
    effect_disposition TEXT,
    timestamp REAL NOT NULL,
    token_count INTEGER,
    finish_reason TEXT,
    reasoning TEXT,
    reasoning_content TEXT,
    reasoning_details TEXT,
    codex_reasoning_items TEXT,
    codex_message_items TEXT,
    platform_message_id TEXT,
    observed INTEGER DEFAULT 0,
    _compressed_summary INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    compacted INTEGER NOT NULL DEFAULT 0,
    api_content TEXT,
    display_kind TEXT,
    display_metadata TEXT,
    display_identity BLOB,
    display_order INTEGER,
    message_uid TEXT,
    absorbed_message_uids TEXT,
    tool_call_uids TEXT,
    tool_call_uid TEXT
);

-- Session 1: CLI, nén ngữ cảnh rồi tiếp ở session 2 (end_reason = compression).
INSERT INTO sessions (id, source, model, parent_session_id, started_at, ended_at, end_reason, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cwd, git_branch)
VALUES ('20261201_090000_a1b2c3', 'cli', 'anthropic/claude-sonnet-5', NULL, 1796115600.0, 1796116500.0, 'compression', 15000, 900, 12000, 3000, 'C:\Users\dev\work\shop', 'feat/cart');
-- Session 2: phần tiếp sau khi nén (parent_session_id = session 1).
INSERT INTO sessions (id, source, model, parent_session_id, started_at, ended_at, end_reason, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cwd, git_branch)
VALUES ('20261201_091500_d4e5f6', 'cli', 'anthropic/claude-sonnet-5', '20261201_090000_a1b2c3', 1796116500.0, NULL, NULL, 2000, 100, 0, 0, 'C:\Users\dev\work\shop', 'feat/cart');
-- Session 3: gateway Telegram, không có cwd: không được đọc.
INSERT INTO sessions (id, source, model, started_at, cwd) VALUES ('20261201_100000_0a0b0c', 'telegram', 'anthropic/claude-sonnet-5', 1796119200.0, NULL);

INSERT INTO messages (id, session_id, role, content, tool_call_id, tool_calls, tool_name, timestamp) VALUES
 (1, '20261201_090000_a1b2c3', 'system', 'Bạn là Hermes.', NULL, NULL, NULL, 1796115600.0),
 (2, '20261201_090000_a1b2c3', 'user', char(0) || 'json:[{"type": "text", "text": "Ảnh chụp lỗi giỏ hàng, sửa giúp"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]', NULL, NULL, NULL, 1796115601.25),
 (3, '20261201_090000_a1b2c3', 'assistant', 'Xem file trước.', NULL, '[{"id": "call_a", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\": \"src/cart.py\"}"}}]', NULL, 1796115605.5),
 (4, '20261201_090000_a1b2c3', 'tool', '{"content": "1|def total(items):\n2|    return sum(items)", "total_lines": 2}', 'call_a', NULL, 'read_file', 1796115606.0),
 (5, '20261201_090000_a1b2c3', 'assistant', '', NULL, '[{"id": "call_b|fc_1", "call_id": "call_b", "type": "function", "function": {"name": "patch", "arguments": "{\"patch\": \"*** Begin Patch\\n*** Update File: src/cart.py\\n@@ def total(items):\\n-    return sum(items)\\n+    return round(sum(items), 2)\\n*** End Patch\"}"}}, {"id": "call_c", "type": "function", "function": {"name": "write_file", "arguments": "{\"path\": \"C:\\\\Users\\\\dev\\\\work\\\\shop\\\\README.md\", \"content\": \"# Shop\\n\"}"}}]', NULL, 1796115610.0),
 (6, '20261201_090000_a1b2c3', 'tool', '{"success": true, "diff": "--- a/src/cart.py\n+++ b/src/cart.py"}', 'call_b', NULL, 'patch', 1796115611.0),
 (7, '20261201_090000_a1b2c3', 'tool', '{"error": "Permission denied"}', 'call_c', NULL, 'write_file', 1796115611.5),
 (8, '20261201_090000_a1b2c3', 'tool', '{"output": "lạc"}', 'call_zzz', NULL, 'terminal', 1796115612.0),
 (9, '20261201_090000_a1b2c3', 'assistant', '', NULL, '{không phải JSON', NULL, 1796115613.0),
 (10, '20261201_090000_a1b2c3', 'developer', 'vai trò lạ', NULL, NULL, NULL, 1796115614.0),
 (11, '20261201_090000_a1b2c3', 'assistant', 'Đã sửa total() và thử ghi README nhưng bị từ chối.', NULL, NULL, NULL, 1796115620.0),
 (12, '20261201_091500_d4e5f6', 'user', '[CONTEXT COMPACTION] Đã sửa total() làm tròn 2 chữ số; README chưa ghi được.', NULL, NULL, NULL, 1796116500.0),
 (13, '20261201_091500_d4e5f6', 'user', 'Thêm test cho giỏ rỗng', NULL, NULL, NULL, 1796116510.0),
 (14, '20261201_091500_d4e5f6', 'assistant', NULL, NULL, '[{"id": "call_d", "type": "function", "function": {"name": "terminal", "arguments": "{\"command\": \"pytest -q\", \"workdir\": \"C:\\\\Users\\\\dev\\\\work\\\\shop\"}"}}]', NULL, 1796116520.0),
 (15, '20261201_091500_d4e5f6', 'tool', '{"output": "1 failed, 1 passed", "exit_code": 1, "error": null}', 'call_d', NULL, 'terminal', 1796116530.0),
 (16, '20261201_091500_d4e5f6', 'assistant', 'Một test hỏng, cần sửa tiếp.', NULL, NULL, NULL, 1796116540.0),
 (17, '20261201_100000_0a0b0c', 'user', 'chào', NULL, NULL, NULL, 1796119200.0);
-- Message 9 bị /undo (active = 0) vẫn được đọc; message 12 là tóm tắt khi nén.
UPDATE messages SET active = 0 WHERE id = 9;
UPDATE messages SET _compressed_summary = 1 WHERE id = 12;
