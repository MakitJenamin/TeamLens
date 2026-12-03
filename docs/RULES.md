# TeamLens — danh mục rule anti-pattern

Tài liệu này chốt bộ rule chấm điểm của TeamLens (mục 9 của [SPEC.md](SPEC.md)). Người làm task B6–B8 code theo đây; người làm A1/A3 cần bổ sung các trường schema ở mục 4.

**Nguồn:** phần lớn ý tưởng, ngưỡng và lời khuyên được chuyển thể từ 45 rule của [microsoft/ai-engineering-coach](https://github.com/microsoft/ai-engineering-coach) (`src/core/rules/*.md`, license MIT, Copyright (c) Microsoft Corporation), cộng với các rule đã có trong spec. Mỗi rule ghi rõ nguồn ở cột "Nguồn".

## 0. Bảng tra nhanh: rule hiện hành (cập nhật 2026-12-03)

**37 rule**: 27 bật sẵn, 10 tắt sẵn. 29 rule có gốc từ microsoft/ai-engineering-coach, 8 rule TeamLens tự đặt. Bảng sinh từ mã trong `apps/api/src/modules/rules/`.

- Rule tự chạy khi session được gửi lên. **Session**: mỗi session vi phạm một finding. **Tuần**: tính trên các session của một người trong tuần.
- Điểm trừ vào đúng nhóm: cao −20, trung bình −10, thấp −5.
- Leader bật/tắt, đổi mức, ngưỡng, lời khuyên ở trang **Quy tắc** (riêng từng project), rồi bấm **Chấm lại**.
- Cột "Nguồn": MS = chuyển thể từ Microsoft; MS mới = 13 rule thêm ngày 03/12; TL = TeamLens tự đặt.

### Chất lượng prompt (`prompt_quality`): 10 rule

| Rule | Tên trên web | Mức | Phạm vi | Mặc định | Nguồn | Giới hạn theo agent |
| --- | --- | --- | --- | --- | --- | --- |
| `lazy-prompting` | Prompt quá ngắn | trung bình (−10) | tuần | bật | MS |  |
| `no-acceptance-criteria` | Thiếu tiêu chí hoàn thành | trung bình (−10) | tuần | bật | MS |  |
| `vague-first-prompt` | Prompt đầu mơ hồ | trung bình (−10) | session | bật | TL |  |
| `low-constraint-usage` | Prompt thiếu ràng buộc | thấp (−5) | tuần | bật | MS |  |
| `low-markdown-ratio` | Gần như không viết tài liệu | thấp (−5) | tuần | bật | MS mới |  |
| `no-spec-first` | Không nhắc spec hay kế hoạch | thấp (−5) | tuần | bật | MS |  |
| `vague-followup` | Prompt tiếp theo mơ hồ | thấp (−5) | session | bật | TL |  |
| `agent-mode-for-asks` | Dùng agent chỉ để hỏi | thấp (−5) | tuần | tắt | MS mới |  |
| `no-plan-mode` | Không lập kế hoạch | thấp (−5) | tuần | tắt | MS mới | Chỉ Claude Code, Codex, Kiro |
| `verbose-output` | Câu hỏi ngắn, trả lời rất dài | thấp (−5) | tuần | tắt | MS mới | Cần agent ghi số token |

### Cung cấp context (`context`): 8 rule

| Rule | Tên trên web | Mức | Phạm vi | Mặc định | Nguồn | Giới hạn theo agent |
| --- | --- | --- | --- | --- | --- | --- |
| `no-instruction-file` | Thiếu file hướng dẫn | trung bình (−10) | session | bật | MS |  |
| `instruction-bloat` | File hướng dẫn quá dài | thấp (−5) | session | bật | MS |  |
| `mcp-tool-bloat` | Quá nhiều loại tool | thấp (−5) | session | bật | MS mới |  |
| `no-file-context` | Không chỉ file liên quan | thấp (−5) | tuần | bật | MS |  |
| `pasted-long-log` | Dán log quá dài | thấp (−5) | session | bật | TL |  |
| `excessive-file-context` | Nhắc quá nhiều file | thấp (−5) | tuần | tắt | MS mới |  |
| `no-skills` | Không dùng skill | thấp (−5) | tuần | tắt | MS mới | Chỉ Claude Code |
| `no-slash-commands` | Ít dùng lệnh slash | thấp (−5) | tuần | tắt | MS mới | Chỉ Claude Code |

### Vòng sửa lỗi (`correction_loop`): 5 rule

| Rule | Tên trên web | Mức | Phạm vi | Mặc định | Nguồn | Giới hạn theo agent |
| --- | --- | --- | --- | --- | --- | --- |
| `repeated-correction` | Phải sửa lại nhiều lần | cao (−20) | session | bật | TL |  |
| `runaway-agent-loop` | Agent chạy vòng lặp dài | cao (−20) | session | bật | MS |  |
| `edit-churn` | Sửa đi sửa lại cùng chỗ | trung bình (−10) | session | bật | TL |  |
| `repeated-prompts` | Lặp lại cùng một prompt | trung bình (−10) | session | bật | MS |  |
| `same-test-failing` | Một test lỗi mãi | trung bình (−10) | session | bật | TL |  |

### Quản lý session (`session_management`): 9 rule

| Rule | Tên trên web | Mức | Phạm vi | Mặc định | Nguồn | Giới hạn theo agent |
| --- | --- | --- | --- | --- | --- | --- |
| `mega-session` | Session quá dài | trung bình (−10) | session | bật | MS |  |
| `repeated-compaction` | Nén ngữ cảnh nhiều lần | trung bình (−10) | session | bật | TL |  |
| `high-interruption` | Hay ngắt agent giữa chừng | thấp (−5) | tuần | bật | MS |  |
| `premium-for-trivial` | Dùng model đắt cho câu hỏi dễ | thấp (−5) | tuần | bật | MS |  |
| `session-drift` | Một session làm quá nhiều loại việc | thấp (−5) | session | bật | MS mới |  |
| `abandon-sessions` | Nhiều session chỉ một prompt | thấp (−5) | tuần | tắt | MS mới |  |
| `cache-hit-starvation` | Gần như không dùng cache | thấp (−5) | tuần | tắt | MS mới | Cần agent ghi cache |
| `model-overreliance` | Chỉ dùng một model | thấp (−5) | tuần | tắt | MS mới |  |
| `reasoning-effort-overuse` | Lạm dụng mức suy luận cao | thấp (−5) | tuần | tắt | MS mới | Chỉ agent ghi mức suy luận |

### Kiểm chứng kết quả (`verification`): 5 rule

| Rule | Tên trên web | Mức | Phạm vi | Mặc định | Nguồn | Giới hạn theo agent |
| --- | --- | --- | --- | --- | --- | --- |
| `large-diff-unreviewed` | Thay đổi lớn chưa xem lại | cao (−20) | session | bật | MS |  |
| `no-test-after-edit` | Không test sau khi sửa | cao (−20) | session | bật | TL |  |
| `vibe-coding` | Code theo cảm tính | cao (−20) | session | bật | MS |  |
| `yolo-mode` | Bỏ qua mọi xác nhận | cao (−20) | session | bật | MS | Chỉ Claude Code, Codex |
| `speed-accept` | Chấp nhận thay đổi quá nhanh | trung bình (−10) | tuần | bật | MS |  |

## 1. Khác biệt cần biết khi chuyển thể

| ai-engineering-coach | TeamLens |
| --- | --- |
| Người dùng tự xem dữ liệu của mình | Leader xem dữ liệu thành viên, có leaderboard → rule phải công bằng và giải thích được |
| Đọc log VS Code Copilot (mode ask/edit/agent, auto-approve, slash command, auto model) | Claude Code và Codex: luôn là agent, không có mode ask/edit, không có auto model routing |
| Rule tổng hợp trên toàn bộ lịch sử (tỉ lệ trên mọi request) | Hai phạm vi: `session` (finding gắn vào một session) và `user_week` (tỉ lệ trên các session của một người trong một tuần) |
| Từ khóa tiếng Anh | Từ khóa phải có **cả tiếng Việt và tiếng Anh** |
| Rule viết bằng Markdown + DSL `detect` + khối `test` | Rule là JSON trong DB (spec 9.2); **giữ ý tưởng test nội tuyến** (mục 5) |

Chỉ tính **prompt do người gõ**: `role = user`, `kind = prompt`, session gốc (không tính session con của subagent, không tính tool_result, không tính tin nhắn hệ thống hay harness tự chèn).

## 2. Phân loại 45 rule gốc

**Áp dụng ở MVP** (19 rule gốc, gộp với rule của spec thành 24 rule ở mục 3.1–3.5):
`lazy-prompting`, `no-spec-structure`, `no-spec-driven-development`, `low-constraint-usage`, `no-file-context`, `no-custom-instructions` + `context-engineering-gaps` (gộp), `instruction-bloat`, `repeated-prompts`, `runaway-agent-loops`, `mega-sessions`, `high-cancellation`, `premium-waste` + `premium-for-lookup-questions` (gộp), `copy-paste-blindness`, `speed-accept`, `vibe-coding`, `yolo-mode`, `auto-approve-terminal` (gộp vào `yolo-mode`).

**Chuyển thể thêm sau MVP** (13 rule, mục 3.6): `session-drift`, `low-markdown-ratio`, `mcp-tool-bloat`, `verbose-output`, `cache-hit-starvation`, `model-overreliance`, `excessive-file-context`, `agent-mode-for-asks`, `abandon-sessions`, `no-plan-mode`, `reasoning-effort-overuse`, `no-slash-commands`, `no-skills`. Số liệu chi phí tương ứng vẫn hiện ở màn hình tổng quan.

**Không làm:**

| Rule gốc | Lý do |
| --- | --- |
| `agentic-no-tools`, `auto-avoidance` | Khái niệm riêng của Copilot hoặc không phản ánh kỹ năng với Claude Code/Codex |
| `no-devcontainer`, `no-language-exploration`, `tunnel-vision` | Ngoài mục tiêu: TeamLens đánh giá trong phạm vi một project |
| `slow-responses` | Đo tốc độ của model, không phải người |
| `verbose-prompt-no-compression` | Từ lịch sự ("làm ơn", "giúp mình", "nhé", "ạ") là bình thường trong tiếng Việt |
| `late-night-coding`, `weekend-overwork`, `broken-flow-state` | Là **giám sát giờ làm việc**, không phải kỹ năng prompt. Trái với non-goal của spec (mục 1) và rủi ro pháp lý (mục 12.1) |
| `profanity`, `caps-lock`, `frustration-signals` | Đo **cảm xúc** của người dùng; không được dùng để đánh giá hay xếp hạng. Phần có ích (người dùng phải sửa đi sửa lại) đã có ở rule `repeated-correction` |

## 3. Bộ rule (37 rule: 24 rule MVP và 13 rule thêm)

Cột "Phạm vi": `session` = mỗi session vi phạm tạo một finding; `user_week` = tính tỉ lệ trên các session của người đó trong tuần, vượt ngưỡng thì tạo một finding cho tuần (gắn vào session tiêu biểu nhất làm ví dụ). Mức: low 5, medium 10, high 20 điểm trừ (spec 9.1).

### 3.1 Chất lượng prompt (`prompt_quality`)

| Key | Mức | Phạm vi | Phát hiện | Ngưỡng mặc định | Nguồn |
| --- | --- | --- | --- | --- | --- |
| `lazy-prompting` | medium | user_week | Tỉ lệ prompt có `0 < độ dài < minChars` | `minChars: 30`, `maxRatio: 0.3`, `minSample: 10` | coach `lazy-prompting` |
| `vague-first-prompt` | medium | session | Prompt đầu session dưới `minWords` từ **và** không nhắc tới file/đường dẫn (regex đường dẫn hoặc `@file`) | `minWords: 15` | spec 9.1 |
| `vague-followup` | low | session | Prompt chỉ gồm từ mơ hồ: `fix`, `làm tiếp`, `tiếp đi`, `sai rồi`, `continue`, `again`, `sửa đi` (sau khi bỏ dấu câu) | `minCount: 3` trong session | spec 9.1 |
| `no-acceptance-criteria` | medium | user_week | Session có ≥ 3 prompt mà prompt đầu không có cấu trúc (gạch đầu dòng, đánh số) **và** không có từ chỉ tiêu chí (`tiêu chí`, `yêu cầu`, `phải`, `kết quả mong muốn`, `acceptance`, `must`, `expected`, `should return`) | `structuredRate: 0.15`, `minSessions: 5` | coach `no-spec-structure` + spec 9.1 |
| `no-spec-first` | low | user_week | Tỉ lệ session ≥ 3 prompt mà prompt đầu không nhắc tới spec/plan (`spec`, `plan`, `kế hoạch`, `đặc tả`, `thiết kế`, file `*.md` trong `docs/`) | `specRate: 0.2`, `minSessions: 5` | coach `no-spec-driven-development` |
| `low-constraint-usage` | low | user_week | Tỉ lệ prompt dài ≥ 40 ký tự **không** có từ ràng buộc. Tiếng Việt: `không được`, `đừng`, `chỉ`, `phải`, `tránh`, `tối đa`, `ít nhất`, `bắt buộc`, `giữ nguyên`, `không dùng`, `không sửa`; tiếng Anh: `do not`, `don't`, `must`, `never`, `only`, `avoid`, `at most`, `at least`, `without`, `ensure` | `constraintRate: 0.08`, `minReqs: 30` | coach `low-constraint-usage` |

### 3.2 Cung cấp context (`context`)

| Key | Mức | Phạm vi | Phát hiện | Ngưỡng mặc định | Nguồn |
| --- | --- | --- | --- | --- | --- |
| `no-instruction-file` | medium | session | `session.instruction_files` rỗng (repo không có `CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`) | – | spec 9.1 + coach `no-custom-instructions`, `context-engineering-gaps` |
| `instruction-bloat` | low | session | Tổng `bytes` của `session.instruction_files` vượt ngưỡng | `maxBytes: 4000` | coach `instruction-bloat` |
| `no-file-context` | low | user_week | Tỉ lệ prompt không nhắc tới file nào (không có đường dẫn, `@file`, tên file có đuôi) | `maxNoContextRate: 0.7`, `minSample: 10` | coach `no-file-context` + spec 9.1 |
| `pasted-long-log` | low | session | Prompt có khối text dài (≥ `minLines` dòng) giống log/stack trace (`at `, `Error`, `Traceback`, `panicked at`, `npm ERR!`) | `minLines: 40` | spec 9.1 |

### 3.3 Vòng sửa lỗi (`correction_loop`)

| Key | Mức | Phạm vi | Phát hiện | Ngưỡng mặc định | Nguồn |
| --- | --- | --- | --- | --- | --- |
| `repeated-correction` | high | session | ≥ `min` prompt **liên tiếp** chứa từ phản bác: `không đúng`, `vẫn lỗi`, `vẫn sai`, `sai rồi`, `chưa được`, `still (broken\|wrong\|failing)`, `doesn't work`, `not working` | `min: 3` | spec 9.2 |
| `repeated-prompts` | medium | session | ≥ `minDuplicates` prompt gần trùng nhau (chuẩn hóa: chữ thường, bỏ dấu câu và khoảng trắng thừa; so trùng tuyệt đối sau chuẩn hóa) | `minDuplicates: 3` | coach `repeated-prompts` |
| `same-test-failing` | medium | session | Cùng một lệnh test/build (tool Bash/shell, chuẩn hóa lệnh) có `status = error` ≥ `min` lần | `min: 3` | spec 9.1 |
| `edit-churn` | medium | session | Cùng một file bị sửa ≥ `minEdits` lần, trong đó có diff đảo ngược diff trước (dòng thêm của lần trước bị xóa lại) | `minEdits: 4` | spec 9.1 |
| `runaway-agent-loop` | high | session | Một prompt kéo theo ≥ `minTools` tool call **và** ≥ `minErrors` tool lỗi trước prompt kế tiếp | `minTools: 40`, `minErrors: 5` (ngưỡng gốc 15 tool quá thấp với Claude Code) | coach `runaway-agent-loops` |

### 3.4 Quản lý session (`session_management`)

| Key | Mức | Phạm vi | Phát hiện | Ngưỡng mặc định | Nguồn |
| --- | --- | --- | --- | --- | --- |
| `mega-session` | medium | session | Số prompt người gõ trong session ≥ ngưỡng | `maxPrompts: 50` | coach `mega-sessions` |
| `repeated-compaction` | medium | session | Số turn `kind = compaction` ≥ ngưỡng | `min: 2` | spec 9.1 |
| `high-interruption` | low | user_week | Tỉ lệ prompt bị người dùng ngắt: prompt hoặc turn trả lời nó (trước prompt kế tiếp) có `turn.interrupted = true` | `maxRate: 0.15`, `minSample: 20` | coach `high-cancellation` |
| `premium-for-trivial` | low | user_week | Tỉ lệ prompt ngắn (< 120 ký tự), không tạo diff, không gọi tool, dạng hỏi tra cứu (`là gì`, `ở đâu`, `làm sao`, `tại sao`, `giải thích`, `what is`, `how do i`, `explain`) mà chạy trên model đắt nhất (danh sách model "cao cấp" cấu hình được) | `maxRatio: 0.1`, `minSample: 10` | coach `premium-waste`, `premium-for-lookup-questions` + spec 9.1 |

### 3.5 Kiểm chứng kết quả (`verification`)

| Key | Mức | Phạm vi | Phát hiện | Ngưỡng mặc định | Nguồn |
| --- | --- | --- | --- | --- | --- |
| `no-test-after-edit` | high | session | Session có diff (tổng `added + removed ≥ minLoc`) nhưng không có tool call chạy test/build/lint (regex lệnh: `test`, `build`, `lint`, `cargo`, `pytest`, `vitest`, `jest`, `tsc`, `go test`, `mvn`, `gradle`) | `minLoc: 20` | spec 9.1 |
| `large-diff-unreviewed` | high | session | Tổng diff ≥ `minLoc` mà sau diff lớn cuối cùng không còn prompt nào (không có lượt review/hỏi lại) | `minLoc: 500` | spec 9.1 + coach `copy-paste-blindness` |
| `speed-accept` | medium | user_week | Prompt kế tiếp được gửi trong vòng `maxGapSec` giây sau một turn tạo diff ≥ `minLoc` dòng | `minLoc: 20`, `maxGapSec: 15`, `minOccurrences: 5` | coach `speed-accept` |
| `vibe-coding` | high | session | Diff ≥ `minLoc` dòng từ ≤ `maxPrompts` prompt, và không prompt nào nhắc spec/tiêu chí (như `no-acceptance-criteria`) | `minLoc: 300`, `maxPrompts: 5` | coach `vibe-coding` |
| `yolo-mode` | high | session | `session.permission_mode = bypass` (Claude Code `bypassPermissions`/`--dangerously-skip-permissions`; Codex `approval_policy: never` + sandbox `danger-full-access`) và session có chạy lệnh shell | – | coach `yolo-mode`, `auto-approve-terminal` |

> Thứ tự làm ở B7: 16 rule mức high/medium trước, 8 rule mức low sau.

### 3.6 Rule chuyển thể thêm (13 rule, mức thấp)

Ngưỡng theo bản gốc. Chỉ 3 rule bật sẵn; 10 rule còn lại **cài ở trạng thái tắt**, leader tự bật ở trang Quy tắc. Mã ở `rules/coach-session-rules.ts` và `rules/coach-weekly-rules.ts`.

| Key | Mặc định | Phạm vi | Nhóm | Phát hiện | Ngưỡng mặc định | Lưu ý |
| --- | --- | --- | --- | --- | --- | --- |
| `session-drift` | bật | session | `session_management` | Từ `minPrompts` prompt mà có từ `min` loại việc (heuristic B4, không tính câu hỏi và việc không rõ) | `minPrompts: 5`, `min: 4` | Phân loại bằng từ khóa nên có thể nhầm |
| `mcp-tool-bloat` | bật | session | `context` | Số tên tool khác nhau trong session ≥ `min` | `min: 41` | Agent gọi MCP qua một tool chung (Antigravity) bị đếm thiếu |
| `low-markdown-ratio` | bật | tuần | `prompt_quality` | Dòng thêm ≥ `minTotalLoc` mà tỉ lệ ở file `.md/.mdx/.txt/.rst/.adoc` dưới `markdownRatio` | `100`, `0.05` | Bản gốc tính theo workspace, ở đây theo người trong tuần |
| `verbose-output` | tắt | tuần | `prompt_quality` | Tỉ lệ prompt ngắn nhận hơn `minCompletionTokens` token trả lời | `5000`, `200` ký tự, `minSample: 10`, `maxRatio: 0.1` | Cần số token; một số agent không ghi |
| `cache-hit-starvation` | tắt | tuần | `session_management` | Nhiều lượt ngữ cảnh lớn mà tỉ lệ đọc cache thấp | `minPromptTokens: 5000`, `minSample: 20`, `minCacheRate: 0.1` | Agent ghi cache bằng 0 khi không biết sẽ bị tính nhầm; bỏ số ước tính |
| `model-overreliance` | tắt | tuần | `session_management` | Một model chiếm quá `maxTopModelRate` và dùng ít hơn `minModels` model | `0.8`, `3`, `minSample: 10` | Nhiều người không được chọn model |
| `excessive-file-context` | tắt | tuần | `context` | Số prompt nhắc ≥ `minFiles` file đạt `minOutliers` và `maxRatio` | `30`, `10`, `0.005` | Hiếm khi bắt được |
| `agent-mode-for-asks` | tắt | tuần | `prompt_quality` | Tỉ lệ prompt ngắn không nhắc file, không kéo theo tool hay diff | `80` ký tự, `minSample: 10`, `maxRatio: 0.15` | Trùng một phần `premium-for-trivial` |
| `abandon-sessions` | tắt | tuần | `session_management` | Tỉ lệ session chỉ có một prompt | `minSample: 10`, `maxAbandonRate: 0.4` | Dễ phạt oan |
| `no-plan-mode` | tắt | tuần | `prompt_quality` | Từ `minPrompts` prompt mà không lần nào lập kế hoạch | `30` | Chỉ xét Claude Code, Codex, Kiro khi biết chế độ |
| `reasoning-effort-overuse` | tắt | tuần | `session_management` | Tỉ lệ prompt dùng mức suy luận high/xhigh/max | `minSample: 20`, `maxRatio: 0.5` | Chỉ agent ghi `reasoning_effort` |
| `no-slash-commands` | tắt | tuần | `context` | Tỉ lệ lệnh slash dưới `minRate` | `minReqs: 20`, `minRate: 0.02` | Chỉ Claude Code |
| `no-skills` | tắt | tuần | `context` | Từ `minReqs` prompt mà không gọi tool `Skill` | `50` | Chỉ Claude Code |

## 4. Trường cần bổ sung vào schema session v1

Thêm dạng **tùy chọn** (tương thích ngược) vào `packages/schema/session.v1.schema.json`, làm cùng task A1 (kiểu dữ liệu) và A3/A9 (adapter điền giá trị):

| Trường | Kiểu | Lấy từ đâu | Dùng cho rule |
| --- | --- | --- | --- |
| `session.permission_mode` | `default \| accept_edits \| plan \| bypass \| unknown` | Claude Code: `permissionMode` trên dòng user; Codex: `turn_context.approval_policy` + `sandbox_policy` | `yolo-mode` |
| `session.instruction_files` | `[{ path, bytes }]` (chỉ đường dẫn tương đối và kích thước, **không gửi nội dung**) | CLI đọc thư mục gốc repo: `CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`, `.claude/CLAUDE.md` | `no-instruction-file`, `instruction-bloat` |
| `turn.interrupted` | boolean | Gắn cho turn assistant đang trả lời (Codex: gắn vào prompt nếu lượt chưa có turn assistant). Claude Code: tin nhắn `[Request interrupted by user]`; Codex: event `turn_aborted` | `high-interruption` |
| `turn.reasoning_effort` | string \| null | Codex: `turn_context.effort`; Claude Code: để null | thống kê `reasoning-effort-overuse` |

## 5. Định nghĩa rule và test nội tuyến

Giữ định dạng JSON của spec 9.2, bổ sung:

- `scope`: `session` hoặc `user_week`.
- Với `user_week`: `aggregate: "ratio"`, `min_sample` (dưới ngưỡng này không kết luận).
- `thresholds`: tách riêng để leader chỉnh trên UI mà không sửa logic.
- `tests`: mảng ca kiểm thử nằm ngay trong rule (ý tưởng từ khối `test` của ai-engineering-coach), ví dụ `{ "input": { "turns": [...] }, "expect": "triggered" | "clean" }`. Unit test của rule engine (B6) chạy mọi `tests` của mọi rule seed; nút "Thử trên 50 session" (B10) dùng cùng engine.
- `message` và `advice`: tiếng Việt, có biến `{{count}}`, `{{ratio}}`, `{{threshold}}`; nên có thêm bản tiếng Anh (`message_en`, `advice_en`) cho i18n.

## 6. Nguyên tắc công bằng

- Rule `user_week` chỉ chạy khi đủ `min_sample`. Leaderboard xếp mọi người có điểm trong kỳ (bỏ ngưỡng 5 session ở #249) và hiện số session cạnh điểm để người xem tự cân nhắc.
- Mỗi finding phải có bằng chứng: số thứ tự turn và đoạn trích ngắn, để người bị chấm kiểm tra được.
- Không có rule nào dựa trên giờ làm việc, ngày trong tuần hay cảm xúc trong câu chữ.
- Ngưỡng ở trên là điểm khởi đầu; chỉnh sau khi chạy trên log thật của team (spec 12.2).
