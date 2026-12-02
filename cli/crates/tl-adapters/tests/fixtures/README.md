# Fixtures log mẫu

Log mẫu của từng agent, dùng cho snapshot test của adapter. Mỗi agent một thư mục con,
đặt tên theo phiên bản agent đã sinh ra log, ví dụ:

```
fixtures/
├── claude_code/2.1.332/<tên-tình-huống>.jsonl
└── codex/0.50.0/<tên-tình-huống>.jsonl
```

**Bắt buộc trước khi commit** (AGENTS.md gốc, mục 5):

- Che hết secret (API key, token, mật khẩu, connection string...).
- Thay đường dẫn cá nhân (`C:\Users\<tên>`), tên máy, email thật bằng giá trị giả.
- Không đưa log thật chưa che vào repo, kể cả tạm thời.

Fixtures Claude Code thuộc task M1.3, Codex thuộc task M2.5.

## Claude Code (task M1.3)

| File | Nguồn | Tình huống |
| --- | --- | --- |
| `claude_code/2.1.332/teamlens-worker.jsonl` | Session thật làm task M1.2 trong repo TeamLens (repo public) | Bash, Write cập nhật file (diff từ `structuredPatch`), Monitor lỗi (`is_error`), usage lặp theo `message.id`, `task-notification` (role `system`), `bypassPermissions`, nhánh đổi giữa chừng, `cwd` đổi giữa chừng |
| `claude_code/2.1.326/rejected-tool-interrupt.jsonl` | Session thật ở dự án khác, **mọi nội dung tự do đã thay** (`--neutral`) | `/clear` + caveat `isMeta`, người dùng từ chối tool (`is_error`) rồi `[Request interrupted by user for tool use]`, `permissionMode: auto` (→ `unknown`) |
| `claude_code/2.1.219/accept-edits-interrupt.jsonl` | Session thật ở dự án khác, chỉ giữ dòng 0–17, 36–44, 119–152, **mọi nội dung tự do và tên file đã thay** | Bản Claude Code cũ, `acceptEdits`, nhiều tool_use song song trong một message, Write tạo file mới (`type: create`) và ghi đè (`structuredPatch`), `[Request interrupted by user]` ngay sau tool_result, `gitBranch: HEAD` (detached → `null`) |

### Bổ sung ở task M2.4

| File | Nguồn | Tình huống |
| --- | --- | --- |
| `claude_code/2.1.322/subagent-compaction.jsonl` | Session thật ở dự án khác, chỉ giữ dòng 0–12, 1093–1128, 1138–1150, 2296–2313, 3199–3225, **mọi nội dung tự do và tên file đã thay** | Session cha: tool `Agent` gọi subagent, `task-notification`, `[Request interrupted by user]` ngay sau reply, `system`/`compact_boundary` + dòng `isCompactSummary` (→ turn `compaction`), `bypassPermissions` |
| `claude_code/2.1.322/subagent-compaction/subagents/agent-ac4847d3842e4829c.jsonl` | Transcript subagent của chính session trên (cùng cấu trúc thư mục thật), chỉ giữ dòng 0–25, 295–303, đã thay như trên | Mọi dòng có `sessionId` = id session cha, `agentId`, `isSidechain: true`, không có `permissionMode` → session con `claude_code:<sessionId>:<agentId>`, `parent_source_id` = session cha |

```bash
P=~/.claude/projects/<thư-mục>
python sanitize.py "$P/24d35887-....jsonl" 2.1.322/subagent-compaction.jsonl \
  --neutral --map <tên-dự-án>=demo-app --select 0-12,1093-1128,1138-1150,2296-2313,3199-3225
python sanitize.py "$P/24d35887-.../subagents/agent-ac4847d3842e4829c.jsonl" \
  2.1.322/subagent-compaction/subagents/agent-ac4847d3842e4829c.jsonl \
  --neutral --map <tên-dự-án>=demo-app --select 0-25,295-303
```

`sanitize.py` từ M2.4 giữ thêm hai khóa `agentId`, `isCompactSummary` trên dòng `user`/`assistant`.

Snapshot kỳ vọng ở `../snapshots/` (crate `insta`); test ở `../claude_code.rs` còn kiểm tra
output với `packages/schema/session.v1.schema.json`.

### Cách đã che

Cả ba file sinh bằng [`claude_code/sanitize.py`](claude_code/sanitize.py) (Python 3.9+, không
cần thư viện ngoài), chạy trên máy có log gốc:

```bash
P=~/.claude/projects
cd cli/crates/tl-adapters/tests/fixtures/claude_code
python sanitize.py "$P/<thư-mục>/87bb336f-....jsonl" 2.1.332/teamlens-worker.jsonl \
  --replace-text "4=Làm task M1.2: viết struct serde cho session v1 trong cli/crates/tl-core/src/session.rs, kèm test so với packages/schema/examples. Xong thì mở PR."
python sanitize.py "$P/<thư-mục>/69d67677-....jsonl" 2.1.326/rejected-tool-interrupt.jsonl \
  --neutral --map <tên-dự-án>=demo-app
python sanitize.py "$P/<thư-mục>/bb54c3a6-....jsonl" 2.1.219/accept-edits-interrupt.jsonl \
  --neutral --select 0-17,36-44,119-152 --map <tên-dự-án>=demo-app
```

Script làm các bước sau (chi tiết trong docstring):

1. **Dòng meta** (`api-request*`, `attachment`, `session-owner`, `queue-operation`...) rút
   về khung `{type, sessionId, timestamp?}`: bỏ prompt hệ thống, account/organization id,
   nội dung đính kèm. Test vẫn thấy các dòng này để kiểm tra adapter bỏ qua đúng.
2. **Dòng `user`/`assistant`** chỉ giữ khóa adapter cần; `usage` chỉ giữ 4 số token;
   `thinking` xóa nội dung, chữ ký thay bằng `SIG_FIXTURE`; ảnh thay bằng base64 giả;
   `toolUseResult` chỉ giữ `type`, `filePath`, tối đa 3 hunk × 12 dòng của
   `structuredPatch`, và 12 dòng đầu của `content` khi tạo file mới (bỏ `originalFile`,
   `stdout`...). Header hunk giữ nguyên nên số dòng trong header có thể lớn hơn số dòng
   còn lại; adapter đếm `added`/`removed` từ chính các dòng, không từ header.
3. **Cắt** mọi chuỗi dài hơn 300 ký tự (thêm đuôi `…[cắt khi làm fixture]`).
4. **`--neutral`** (log của dự án ngoài TeamLens): thay prompt, reply, mọi giá trị chuỗi
   trong input tool, output tool, dòng diff bằng chuỗi giữ chỗ
   `(… đã thay khi làm fixture #n)`; đổi tên file thành `file<n>.<đuôi>`. Chỉ giữ nguyên
   các chuỗi do chính Claude Code sinh (`[Request interrupted…`,
   `The user doesn't want to proceed…`, `<command-name>`, `<local-command-caveat>`).
5. **Thay trên toàn dòng**: `C:\Users\<tên>` (mọi dạng: `\\`, `/`, `/c/Users/<tên>`,
   `C--Users-<tên>`) → `C:\Users\dev`; tên máy (`COMPUTERNAME`) → `DEV-PC`; email →
   `dev@example.com`; token (`sk-`, `ghp_`/`gho_`/..., `github_pat_`, `AKIA`, `xox?-`, JWT)
   → `[REDACTED]`; các cặp `--map`. Tên người dùng và tên máy lấy từ biến môi trường.
6. **Tự kiểm tra** trước khi ghi: còn tên người dùng, tên máy, email lạ hay mẫu token thì
   không ghi file và thoát mã 1.
7. **Thay tay**: prompt đầu của `teamlens-worker` (lời dặn của công cụ điều phối, có id
   phiên làm việc) thay bằng một câu mô tả task (`--replace-text`).

Sau khi sinh, đã grep lại toàn bộ `tests/` với tên người dùng Windows thật, email, tên máy,
`sk-`, `ghp_`, `gho_`, `AKIA` và tên các dự án khác: không còn kết quả nào (ngoài chính
danh sách mẫu trong `sanitize.py`).

## Codex (task M2.5)

| File | Nguồn | Tình huống |
| --- | --- | --- |
| `codex/0.142.0/fork-rollback-abort-compaction.jsonl` | Session thật (extension VS Code) ở dự án khác, chỉ giữ dòng 0–16, 226–262, 966–990, 1094–1110, **mọi nội dung tự do và tên file đã thay** | Session **fork**: `session_meta` của chính nó rồi lịch sử chép từ session cha (adapter bỏ), `thread_rolled_back`; lượt mới có `shell_command` chạy song song, `reasoning`, `token_count` (kể cả event lặp), `apply_patch` có diff thật từ `patch_apply_end`, `turn_aborted` khi lệnh shell đang chạy, `compacted` + `context_compacted`, `approval_policy: never` + `danger-full-access` (→ `bypass`) |
| `codex/0.130.0-alpha.5/ide-add-file.jsonl` | Session thật (extension VS Code, bản cũ) ở dự án khác, cả file, **mọi nội dung tự do và tên file đã thay** | `session_meta` lặp lại mỗi lượt, prompt có khối `# Context from my IDE setup`, `token_count` lặp, `apply_patch` tạo file mới (`patch_apply_end` kiểu `add`), output dạng JSON cũ `{"output", "metadata": {"exit_code"}}`, `on-request` + `workspace-write` (→ `default`) |
| `codex/0.142.0-alpha.1/exec-script-error.jsonl` | Session thật (Codex Desktop) ngoài repo nào, cả file, **mọi nội dung tự do đã thay** | Tool `exec` (`custom_tool_call`) có output dạng mảng `input_text`, ba lần `Script failed` (→ `status: error`), `mcp_tool_call_end` |
| `codex/0.172.0/teamlens-exec-list-cli.jsonl` | Session thật `codex exec "liệt kê file trong cli/ và tóm tắt"` chạy trong worktree repo TeamLens, cả file, **mọi nội dung tự do đã thay** | Bản 0.172: không còn event `user_message` (prompt ở `item_completed`/`UserMessage`), `token_usage_record`, `additional_tools`, tool `exec` song song với `token_count`, `reasoning` |

Test ở `../codex.rs` (snapshot + JSON Schema); test tích hợp `tl preview` với fixture
`ide-add-file` ở `cli/crates/teamlens/tests/codex_preview.rs`.

### Cách đã che

Sinh bằng [`codex/sanitize.py`](codex/sanitize.py) (Python 3.9+, không cần thư viện ngoài),
chạy trên máy có log gốc:

```bash
S=~/.codex/sessions/2026
cd cli/crates/tl-adapters/tests/fixtures/codex
python sanitize.py $S/06/25/rollout-...-019efe2b-....jsonl 0.142.0/fork-rollback-abort-compaction.jsonl \
  --select 0-16,226-262,966-990,1094-1110 --map <tên-dự-án>=demo-app --map <tên-sản-phẩm>=demo --map <tên-thư-mục-plan>=plan-a
python sanitize.py $S/05/12/rollout-...-019e1b5f-....jsonl 0.130.0-alpha.5/ide-add-file.jsonl --map <tên-dự-án>=demo-app
python sanitize.py $S/06/20/rollout-...-019ee3ce-....jsonl 0.142.0-alpha.1/exec-script-error.jsonl --map <tên-thư-mục>=demo-app
python sanitize.py $S/11/27/rollout-...-01a219a9-....jsonl 0.172.0/teamlens-exec-list-cli.jsonl
```

## Copilot CLI (W1)

Hai log **thật** của Copilot CLI 1.0.118 (`copilot -p "..." --allow-all-tools`, model `auto` →
`gpt-6-luna`), chạy trong một repo git giả ở thư mục tạm với `COPILOT_HOME` riêng (không đụng
cấu hình thật). Prompt, lệnh và file đều thuộc repo giả nên giữ nguyên.

| File | Tình huống |
| --- | --- |
| `copilot_cli/1.0.118/session-state/b75953d0-.../events.jsonl` | Hai lệnh `powershell` song song, `apply_patch` tạo `hello.py` và sửa `README.md` (`fileEdits`), bốn `session.usage_record`, `session.shutdown` |
| `copilot_cli/1.0.118/session-state/0d4adea4-.../events.jsonl` | Hai `apply_patch` liên tiếp, lệnh `python missing_script.py` thoát mã 2 mà vẫn `success: true` |

Sinh bằng [`copilot_cli/sanitize.py`](copilot_cli/sanitize.py):

```bash
S=<COPILOT_HOME tạm>/session-state
cd cli/crates/tl-adapters/tests/fixtures/copilot_cli
python sanitize.py $S/<uuid>/events.jsonl 1.0.118/session-state/<uuid>/events.jsonl \
  --map AppData/Local/Temp/<thư-mục-tạm>/repo=work/shop --map <org>/<repo>=acme/shop
```

Script chỉ giữ khóa adapter dùng (bỏ `reasoningText`, `reasoningOpaque`, `transformedContent`,
nội dung `system.message`, `copilotUsage`, `toolTelemetry`...), thay `apiCallId`/`usageId` bằng
`API_<n>`, cắt chuỗi dài hơn 400 ký tự, thay đường dẫn người dùng, tên máy, email, token và các
cặp `--map` (`/` khớp mọi dạng dấu phân cách), rồi tự kiểm tra như script Claude Code. Đã grep
lại `copilot_cli/` với tên người dùng, tên máy và thư mục tạm: không còn kết quả nào.

## Copilot VS Code (W1)

Ba cuộc chat **tổng hợp**, viết tay theo cấu trúc thư mục và định dạng trong mã nguồn VS Code
(`microsoft/vscode` commit `9ae533a5ef3a`: `chatModel.ts`, `objectMutationLog.ts`,
`toolCallingLoop.ts`); máy làm task chưa có chat Copilot thật nào. Đường dẫn giả
`c:\Users\dev\work\shop`, không có secret.

| File | Tình huống |
| --- | --- |
| `copilot_vscode/Code/User/workspaceStorage/9f8e.../chatSessions/7c1e2d3f-....jsonl` | Log biến đổi `kind` 0/1/2 (có `i` cắt mảng), một dòng hỏng; chế độ agent với `toolCallRounds` (đọc file, lệnh terminal thoát mã 1, `replace_string_in_file`, `create_file`, `multi_replace_string_in_file` có `.env`), token cả lượt; request thứ hai `apply_patch` bị hủy (`modelState` 2). Cạnh đó là `.json` cùng tên (phải bị bỏ) và `workspace.json` |
| `copilot_vscode/Code - Insiders/User/workspaceStorage/0a1b.../chatSessions/2b3c4d5e-....json` | Bản `.json` cũ (version 2), chế độ hỏi: markdown trần `{value}`, `inlineReference`, lệnh terminal trong phần UI, một request thiếu `timestamp` |
| `copilot_vscode/Code/User/globalStorage/emptyWindowChatSessions/3c4d5e6f-....json` | Cửa sổ trống: không có thư mục làm việc |

Test tích hợp `tl preview` với fixture hai agent ở `cli/crates/teamlens/tests/copilot_preview.rs`.

Khác với script của Claude Code, script Codex **luôn** thay mọi nội dung tự do (log nguồn
đều là dự án cá nhân): prompt, câu trả lời, giá trị trong `arguments`, output tool (chỉ giữ
dòng `Exit code`/`Wall time`/`Output:` và các tiền tố lỗi do Codex sinh như `Script
failed`), dòng diff/patch (giữ dấu `+`/`-`/`@@`), tên file (`file<n>.<đuôi>`). `session_meta`
và `turn_context` chỉ giữ khóa adapter dùng (bỏ `base_instructions`, `dynamic_tools`,
`permission_profile`, commit, URL repo); `token_count` bỏ `rate_limits`; reasoning chỉ còn
khung (`ENC_FIXTURE`); tin nhắn hệ thống Codex tự chèn chỉ giữ dòng đầu
(`<environment_context>`, `# AGENTS.md instructions`...). Sau đó thay đường dẫn người
dùng, tên máy, email, token và các cặp `--map` trên toàn dòng, rồi tự kiểm tra như script
Claude Code. Đã grep lại thư mục `codex/` với tên người dùng Windows thật, tên các dự án
nguồn và `@`: không còn kết quả nào.

## Antigravity

Hai transcript **tổng hợp**, viết tay theo đúng cấu trúc thư mục và định dạng từng bước của
Antigravity (không chép gì từ log thật): đường dẫn giả `C:\Users\dev\work\shop`, không có
secret, tên máy hay người dùng thật. Thư mục giữ nguyên dạng thật
`<app>/brain/<uuid>/.system_generated/logs/transcript_full.jsonl` để test đi qua `discover`.

| File | Tình huống |
| --- | --- |
| `antigravity/antigravity-ide/brain/3f1c9a2e-.../transcript_full.jsonl` | Bản IDE, không có `conversation_summaries.db` (thư mục làm việc lấy từ `Cwd` của `run_command` đầu tiên); prompt có `<USER_REQUEST>`, `<ADDITIONAL_METADATA>` (có "Active Document" ngoài repo, không được dùng làm cwd), đổi model sang `Gemini 4 Neon (High)`; `view_file`, `run_command` lỗi (`exit_code: 1`), `write_to_file`, `replace_file_content` hỏng bằng `ERROR_MESSAGE` rồi làm lại, `list_dir` không có kết quả, `CHECKPOINT`, các bước `SYSTEM` bị bỏ, `step_index` nhảy số, kết quả `write_to_file` ghi trước bước gọi nó (như log thật) |
| `antigravity/antigravity-cli/brain/8d2e4f60-.../transcript_full.jsonl` | Bản CLI: token trên bước planner (`input_tokens` gồm `cache_read_tokens`), `grep_search`, `call_mcp_tool`, một dòng bị cắt giữa chừng; thư mục làm việc chỉ có trong `conversation_summaries.db`, test tạo DB đó trong thư mục tạm |

## Hermes Agent

Hermes lưu session trong SQLite `state.db`, nên fixture là script SQL (đọc được, review được);
test dựng lại DB trong thư mục tạm bằng `execute_batch`.

| File | Nguồn | Tình huống |
| --- | --- | --- |
| `hermes/0.19.0/state.sql` | Dump bảng `sessions`, `messages` (DDL nguyên bản) từ `state.db` **thật** của hermes-agent 0.19.0 (PyPI) chạy native trên Windows, `HERMES_HOME` tạm, model là server OpenAI-compatible giả trên `127.0.0.1` (không có API key thật). Đường dẫn thư mục làm việc và venv đã thay bằng `C:\Users\dev\...`; `system_prompt`, `model_config`, `origin_json` đặt `NULL` | Ba session: `write_file` + `patch` (thay chuỗi) + `terminal` thành công; `terminal` thoát mã 1 và `patch` dạng V4A bị bản 0.19.0 từ chối (`path required`); session chỉ có prompt (server LLM không trả lời) |
| `hermes/main-v34/state.sql` | DDL `system_prompts`, `sessions`, `messages` chép từ `NousResearch/hermes-agent@90f5ed2c` (`persistence/sqlite/_schema_ddl.py`, schema v34); dữ liệu **dựng tay** | Prompt có ảnh (`\0json:` + mảng phần), `read_file`, hai tool call trong một message (id dạng `call|item`), `patch` V4A thành công, `write_file` lỗi (bỏ diff), kết quả tool không ghép được, `tool_calls` hỏng, role lạ, message `active = 0`, session con sau khi nén (`parent_session_id`, `_compressed_summary` → `compaction`), session Telegram không có `cwd` (không đọc) |

Đã grep lại `hermes/` với tên người dùng Windows thật, `Temp`, `scratchpad` và key giả của
server LLM: không còn kết quả nào.

## Kilo Code

Máy dev chưa có Kilo Code, nên fixture là dữ liệu **tổng hợp** dựng theo tên trường trong mã
nguồn [Kilo-Org/kilocode@7c44bcc](https://github.com/Kilo-Org/kilocode/tree/7c44bcc13dec1b7e04470da33e66284eaa30c6f9) (không chép gì từ log thật; đường dẫn giả `C:\Users\dev\work\shop`). Test
dựng `kilo.db` thật trong thư mục tạm từ hai file:

| File | Nội dung |
| --- | --- |
| `kilo_code/schema.sql` | Bảng `session`, `message`, `part` và index, chép theo `packages/core/src/session/sql.ts` và migration `20260127222353_familiar_lady_ursula` |
| `kilo_code/7.8.36/kilo.json` | Các dòng của hai session. Session cha (extension): prompt có part `synthetic` và ảnh, `read`, `edit` có `metadata.filediff`, `bash` lỗi, `apply_patch` hai file (`metadata.files`), token kèm `reasoning` và cache, người dùng dừng lúc `bash` đang chạy (`MessageAbortedError`). Session con (CLI, có `parent_id`, `directory` trống): part `compaction` + message assistant `summary`, part loại lạ, part và message có `data` không phải JSON |

## Kiro

Máy dev chưa có Kiro, nên fixture là dữ liệu **tổng hợp**, sinh bằng
[`kiro/make_fixture.py`](kiro/make_fixture.py) (`python make_fixture.py`, ghi đè `kiro/1.4.154/`)
theo tên trường trong mã extension `kiro.kiroAgent` 1.1.873 đóng gói trong Kiro IDE 1.4.154
(bản cài chính thức `kiro-ide-1.4.154-stable-linux-x64.tar.gz` từ `prod.download.desktop.kiro.dev`,
`extensions/kiro.kiro-agent/dist/extension.js`: lớp `SessionPersistence`, schema zod của
`session.json` và dòng `messages.jsonl`). Không chép gì từ log thật; đường dẫn giả
`C:\Users\dev\work\shop`, key trong `.env` là chuỗi giả. Tên nhóm `de948e6922903ee8` tính đúng
như `computeWorkspaceHash` của Kiro.

| File | Tình huống |
| --- | --- |
| `kiro/1.4.154/sessions/de948e69.../sess_7f3a.../messages.jsonl` | Chế độ vibe, Autopilot: prompt có ảnh, suy luận (bỏ), `read_file`, `str_replace` ghi lại hai lần khi đổi trạng thái, `fs_write` tạo `.env`, `model_route` đổi model, `execute_pwsh` lỗi, `invoke_sub_agent` và dòng có `subExecutionId` (bỏ), `usage_summary` (credit), dòng hỏng, thông báo hook do hệ thống chèn (bỏ), `turn_end` `cancelled`, `Summary` thành `compaction`, `tool_result` không có tool call |
| `.../sess_7f3a.../sub-executions/subexec_5d6e7f80.jsonl` | Log subagent: session con `kiro:<id>:<sub>` |
| `.../sess_0a1b.../` | Subagent chạy thành session riêng (`parentSessionId`), chế độ `plan`, model `auto` (bỏ), `delete_file` bị từ chối (`denied`) |
| `kiro/1.4.154/sessions/_global/sess_global01/` | Không mở thư mục nào: không có `cwd` |
| `kiro/1.4.154/sessions/cli/` | Kho V2 riêng của Kiro CLI: bản V2 của session chính (cùng uuid với `sess_7f3a...`, tức đã chép sang KAS), `discover` phải bỏ; chuẩn hóa tay thì ra cùng `source_id` với bản KAS |
| `kiro/cli-v2/sessions/cli/5b2c8e1a-....jsonl` + `.json` | Kho V2 của Kiro CLI, dữ liệu **tổng hợp** sinh bằng `kiro/make_cli_v2_fixture.py` theo tên trường trong chuỗi serde của `kiro-cli.exe` 3.8.1 (MSI Windows chính thức), mã tiền thân `aws/amazon-q-developer-cli@15cc8f3` và parser `getagentseal/codeburn`; không chép gì từ log thật. Prompt có ảnh, khối `thinking` (bỏ), `fs_write` `create` đường dẫn tương đối, `shell` lỗi (kết quả dạng `json`), dòng bị cắt, `fs_write` `strReplace`, kết quả không có lời gọi, `Compaction`, `CancelledPrompt`, `Clear`; token hai lượt trong `session_state` (ghép theo `message_ids`) |
