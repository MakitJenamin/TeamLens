`evaluateSession(session, sessionRules)` chấm session gốc theo thứ tự `seq`. Truyền `parentSourceId` và các turn đã chuẩn hóa, đã che secret. Kết quả chứa khóa rule, mức độ, số đếm và bằng chứng để worker M1.11 lưu.

Ba rule M1.10 cùng các ca test nội tuyến nằm trong `session-rules.ts`. Theo RULES.md, `no-test-after-edit` tìm lệnh kiểm chứng trong toàn bộ session. Chạy `pnpm --filter @teamlens/api test` để kiểm tra.

M2.7 bổ sung 10 rule trong `additional-rules.ts` và 3 rule tuần trong `weekly-rules.ts`. Bộ 16 rule high/medium gồm 13 rule chấm từng session và 3 rule tổng hợp session gốc của cùng người, cùng project, từ thứ Hai 00:00 UTC đến trước thứ Hai kế tiếp.

Ví dụ, `lazy-prompting` cần ít nhất 10 prompt có nội dung và chỉ cảnh báo khi hơn 30% ngắn dưới 30 ký tự. Mỗi rule tuần tạo tối đa một finding, gắn vào session có nhiều lượt vi phạm nhất. Bằng chứng lưu tuần, số lượt vi phạm, mẫu số và tỉ lệ để kiểm tra lại. Điểm của từng session chỉ dùng các rule phạm vi session.

API đăng ký worker `session.ingested` sau khi hàng đợi khởi động. Worker và lệnh dev dùng chung giao dịch chấm điểm. Chạy `pnpm --filter @teamlens/api rules:run` để tính lại trên DB đã migrate và seed; thêm `--session <UUID>` để chọn một session. Session con không có điểm. Khi retention đã xóa turn, các điểm đã tính được giữ lại.

Truy vấn findings nằm ở `FindingsService` (M6.15, tách khỏi controller để tool MCP `get_findings` dùng lại cùng quyền và audit); rule đọc qua `RulesQueryService` (chỉ đọc, rule riêng của project ghi đè rule mặc định cùng khóa; M4.4 dùng lại cho danh sách rule). `RulesWriteService` (M6.16, `rules-write.service.ts` và `rule-definition.ts`) là **đường ghi rule duy nhất**, dùng chung cho dashboard (M4.4) và tool MCP của leader: soạn thử, chạy thử trên 50 session, lưu bản riêng của project, bật/tắt; chỉ chỉnh ngưỡng, mức độ, thông điệp, lời khuyên của rule **session có sẵn** (không đổi `match`, không tạo rule mới), từ chối khi `tests` nội tuyến không còn đúng, audit kèm giá trị cũ và mới, phát job `project.rescore`. Chi tiết ở `mcp/README.md`; M4.4 dùng lại hoặc mở rộng. Các service này được export cho module `mcp`.

`GET /api/v1/sessions/{sessionId}/findings` dùng cookie dashboard và cùng quyền xem với trang session. Đoạn trích lấy từ turn còn được lưu; khi turn hết hạn, trường `evidenceExcerpt` trả về `null`.

### Dữ liệu mẫu để thử chấm điểm (M2.6)

Trên DB dev đã migrate, chạy lần lượt:

```sh
pnpm --filter @teamlens/api db:seed
pnpm --filter @teamlens/api rules:seed
pnpm --filter @teamlens/api rules:run
```

`rules:seed` dùng hai tài khoản member của seed chung trong project TeamLens. Lọc các session bằng nhánh `demo/scoring` hoặc tiền tố source ID `scoring-demo:v1:`. Có 6 session mỗi người mỗi tuần, trong 3 tuần UTC đã kết thúc. Member 1 chuyển sang phiên đối chứng ở tuần cuối; member 2 có chiều ngược lại. Chạy lại giữ nguyên ID, thay các turn mẫu và căn lại ngày theo tuần đang chạy.

| Kiểu phiên | Số phiên | Tín hiệu có thể kiểm tra |
| --- | ---: | --- |
| Phiên dài | 3 | Prompt ngắn, lặp, phản bác liên tiếp, ngắt lượt, câu hỏi tra cứu, log dài, file hướng dẫn lớn, lệnh test lỗi lặp lại, vòng tool dài, diff đảo ngược, compaction và shell ở chế độ bypass. |
| Sửa thiếu kiểm chứng | 15 | Thiếu hướng dẫn, prompt đầu mơ hồ, ít prompt nhưng diff cuối 500 dòng, phản hồi nhanh sau diff và thiếu test. |
| Phiên đối chứng | 18 | Có file hướng dẫn, prompt nhắc spec, nêu tiêu chí, chạy test và xem lại kết quả. |

Với ba rule M1.10 mặc định, riêng bộ mẫu cho **3** finding `mega-session`, **3** `repeated-correction` và **15** `no-test-after-edit`. Các tín hiệu khác dùng cho rule ở mốc sau. Với rule chi phí, dùng `claude-opus-4-6` làm model cao cấp khi thử.

### Điểm tuần và chạy lại (M2.8)

Sau mỗi lần chấm một session (kể cả session con, vì token của nó cộng vào tuần), `scoreSession` cập nhật `user_weekly_stats` của tuần đó; cách tính nằm ở `modules/stats/README.md`. Finding tuần trừ vào điểm tuần theo nhóm của rule.

`POST /api/v1/projects/{projectId}/rules/rerun` (chỉ leader, ghi audit `rules.rerun`) trả `202 { "status": "queued" }` rồi chấm lại **mọi session của project ở nền** bằng job pg-boss `project.rescore` (`rescoreProject` trong `score-session.ts`, duyệt theo lô 100 session). Chạy lại nhiều lần không tạo bản ghi trùng. Nút "Chạy lại" trên UI (M4.4) gọi chính endpoint này. Lệnh dev tương đương cho cả DB: `pnpm --filter @teamlens/api rules:run`.

## Quản lý rule theo project (M4.4, contract `rules.yaml`)

`rule-config.controller.ts`, `rule-config.service.ts`, `rescore.service.ts`; mọi route chỉ leader.

| Route | Việc |
| --- | --- |
| `GET /api/v1/projects/{id}/rules` | Rule hiệu lực (bản riêng ghi đè bản mặc định), kèm `needsRerun` |
| `PATCH /rules/{key}` | Bật/tắt, mức độ, ngưỡng qua `RulesWriteService.update` (cùng đường với MCP); audit `rule.save`/`rule.set_enabled` (cột `details`) |
| `DELETE /rules/{key}/override` | Khôi phục mặc định rồi chấm lại (202); finding cũ chuyển sang rule mặc định, không bị xóa; audit `rule.restore` |
| `POST /rules/{key}/test` | Thử trên 50 session gốc gần nhất; audit `rules.test` |
| `POST /rules/rerun`, `GET /rules/rerun/status` | Chạy lại có theo dõi, xem tiến độ |

- **Theo dõi lần chạy:** bảng `project_rescore_runs` (migration `0009`) với trạng thái `queued` → `running` → `succeeded`/`failed`. Unique index một phần đảm bảo mỗi project chỉ có một lần đang chạy, chạy trùng trả 409. Khi chạy, `execute` cập nhật `updated_at` mỗi 30 giây; lần chạy `queued`/`running` quá 5 phút không cập nhật (tiến trình chết) được đánh `failed` (`rescore_stale`) ngay khi đọc trạng thái hoặc xếp lần chạy mới, nên UI mở lại nút. Nút "Chạy lại", "Khôi phục mặc định" và tool MCP `save_rule`/`set_rule_enabled` đều tạo dòng này (`RescoreService.createRun`); job `project.rescore` không có `runId` chỉ còn ở lệnh dev.
- **`needsRerun`:** bản riêng sửa từ lúc **bắt đầu** lần chạy thành công gần nhất trở đi (lần chạy đọc rule ở từng session trong lúc chạy).
- **Sửa rule (dashboard và MCP):** khóa rule mặc định cùng khóa rồi bản riêng (`FOR UPDATE`), áp thay đổi lên rule hiện hành, chạy `tests` nội tuyến trên kết quả (422 `rule_tests_failed`), kiểm ngưỡng theo kiểu của rule dựng sẵn (nguyên/thực, tỉ lệ trong [0, 1]; 400 `validation_error`), tăng phiên bản khi định nghĩa hoặc mức độ đổi.
- **8 rule mức low:**
  - Session: `vague-followup`, `instruction-bloat`, `pasted-long-log` (`additional-rules.ts`).
  - Tuần: `no-spec-first`, `low-constraint-usage`, `no-file-context`, `high-interruption`, `premium-for-trivial` (`weekly-rules.ts`).
  - `high-interruption` đếm prompt bị ngắt: prompt có cờ `interrupted` ở chính nó hoặc ở turn bất kỳ trước prompt kế tiếp. Adapter CLI gắn cờ cho turn assistant đang trả lời (Claude Code: turn assistant gần nhất trước `[Request interrupted by user]`; Codex: turn assistant cuối của lượt, hoặc chính prompt khi lượt chưa có turn assistant).

## Phân loại việc B4 (M6.7)

`work-type.ts` (`classifyWorkType`, thuần, test ở `work-type.spec.ts`) gán nhãn `sessions.work_type` bằng heuristic, **không gọi LLM**. `scoreSession` gọi nó cho **session gốc**, ngay sau kiểm tra thiếu turn do retention, nên mỗi lần nhận thêm turn hay "Chạy lại" đều tính lại và chấm lại project cũng gán nhãn cho session cũ. Session con và session không có prompt của người dùng thì `null`; session đã mất turn do retention giữ nhãn cũ (không chấm lại trên dữ liệu thiếu).

Thứ tự tín hiệu:

1. **Đường dẫn file bị sửa** (diff, tính theo số dòng đổi, hoặc số file nếu diff không có số dòng): từ 70% là file test (`*.test.*`, `*.spec.*`, `__tests__/`, `test/`, `*_test.go`, `test_*.py`...) thì `test`; từ 90% là tài liệu (`.md`, `docs/`...) thì `docs`; từ 70% là hạ tầng (Dockerfile, compose, `.github/workflows`, `*.tf`, `k8s/`, `deploy/`, `.env`...) thì `ops`.
2. **Từ khóa tiếng Việt và tiếng Anh** trong các prompt của người dùng (khớp nguyên từ, hiểu chữ có dấu, NFC). Prompt đầu nặng gấp 3 các prompt sau, mỗi prompt đếm tối đa 3 lần cho mỗi loại để một từ lặp lại không lấn át. Hòa điểm thì theo thứ tự `bugfix` > `refactor` > `feature` > `ops` > `test` > `docs`.
3. **Hỏi đáp:** session không sửa file nào mà prompt đầu có dấu hỏi hoặc từ để hỏi thì `question`. Có sửa file thì không bao giờ là `question`.
4. Không có tín hiệu nào thì `other`.

**Giới hạn đã biết:** đây là heuristic nên chỉ gần đúng (ví dụ prompt kiểu "làm như hôm qua" thành `other`, prompt dài có nhiều ý có thể về loại có từ khóa nhiều nhất). Nhãn B4 độc lập với loại việc LLM tự nêu trong tóm tắt A1. Muốn đổi từ khóa hay ngưỡng thì sửa `work-type.ts` rồi bấm "Chạy lại" để gán lại cho session cũ.

## Đề xuất bổ sung CLAUDE.md/AGENTS.md từ lỗi lặp lại (C3, M6.10)

`GET|POST /api/v1/projects/{projectId}/ai/context-suggestions` (contract `rules.yaml`; code: `context-suggestions.service.ts`, `context-suggestions-prompts.ts` thuần có test, `context-suggestions.controller.ts`). **Chỉ leader** (member 403, project không có 404). Key BYO của leader qua `LlmService` (kind `context_suggestions`, subjectType `project`, subjectId là `projectId`).

- **Server không có nội dung repo** nên AI chỉ thấy: (1) rule bị vi phạm **lặp lại** của các session gốc trong khoảng (mặc định 30 ngày, tối đa 90): từ `3` finding và `2` session trở lên, tối đa 8 rule, mã `r1`... kèm nhóm, mức nặng nhất, số finding, số session, số người, lời khuyên của rule; (2) mỗi rule trong 4 rule đầu tối đa 2 đoạn trích **prompt người dùng** (turn mà finding trỏ tới, chỉ khi đó là prompt; mỗi đoạn tối đa 300 ký tự, mỗi session một lần cho mỗi rule), mã `e1`...; (3) thống kê file hướng dẫn từ `sessions.instruction_files` (chỉ đường dẫn và kích thước): số session gốc, số có file, số không có (`null` là CLI không thu thập, tính là "không rõ"), đường dẫn thường gặp, số session theo agent. Không gửi id session, id người hay tên người.
- **AI chỉ trả đoạn Markdown nên thêm** (`text`, tối đa 1500 ký tự), tiêu đề, file đích (`CLAUDE.md`, `AGENTS.md` hoặc `both`), lý do và mã rule. Chỉ dẫn hệ thống cấm bịa lệnh, đường dẫn hay quy ước: chỗ chưa biết dùng chỗ giữ chỗ như `<lệnh test của project>`. Server bỏ đề xuất không còn rule hợp lệ hoặc rỗng (tối đa 5), tự điền số liệu rule, thống kê file hướng dẫn và các đoạn trích (kèm `sessionId`, `turnSeq`) rồi mới lưu `ai_results`. **Server không ghi file nào.**
- Chưa có key thì 409 `llm_key_missing` trước khi đụng dữ liệu; chưa có rule nào lặp lại thì 409 `no_findings` (không gọi AI, không audit). Khoảng sai thì 400.
- **Audit `context_suggestions.ai`** (target project) vì đoạn trích là prompt của thành viên gửi cho nhà cung cấp LLM (chỉ ghi khi có đoạn trích của người khác).
- **Chủ dữ liệu là `null`** nhưng bản lưu có `sessionId` của các session làm bằng chứng, nên **M5.6 xóa các kết quả `context_suggestions` nhắc tới session của người bị xóa** (xem README `admin`; có test e2e).
- **Áp dụng qua MCP:** prompt `improve-agents-md` (chỉ leader) dẫn agent gọi `get_my_ai_results` (subjectType `project`, kind `context_suggestions`), đọc file hướng dẫn thật trong repo, thay chỗ giữ chỗ bằng thông tin thật, đưa diff và **chỉ ghi file sau khi leader đồng ý**.
- Web: thẻ "Đề xuất file hướng dẫn cho agent (AI)" ở trang Tổng quan (chọn khoảng 7, 30, 90 ngày, sao chép từng đề xuất, xem bằng chứng).

**Giới hạn đã biết:** vì không đọc được file hướng dẫn thật nên AI không biết file đã có sẵn nội dung gì (có thể đề xuất điều đã có); agent áp dụng qua MCP là bước đối chiếu với file thật.

Test: `context-suggestions-prompts.spec.ts` (đầu vào không có id, chuẩn hóa), `test/context-suggestions.e2e-spec.ts` (ngưỡng lặp lại, chỉ session gốc trong khoảng, đoạn trích chỉ từ prompt người dùng, thống kê file, audit, ghi đè, lỗi, xóa người).

## Rule chuyển thể thêm (13)

`coach-session-rules.ts` (2 rule session, dùng signal `workDrift`, `toolSprawl`) và `coach-weekly-rules.ts` (11 rule tuần, mỗi `metric` một hàm trong `evaluators`). Rule có `enabled: false` được `installDefaultRules` cài ở trạng thái tắt; DB đã có rule thì giữ nguyên. Sau khi triển khai, session cũ chỉ có finding mới khi leader bấm **Chấm lại**. Danh mục và giới hạn ở `docs/RULES.md` mục 3.6.
