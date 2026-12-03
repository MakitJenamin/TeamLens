# TeamLens — hướng dẫn cho agent và người đóng góp

File này dành cho mọi AI coding agent (Claude Code đọc qua `CLAUDE.md`, Codex đọc trực tiếp) và cho người. Đọc hết trước khi sửa code.

- Đặc tả đầy đủ: [docs/SPEC.md](docs/SPEC.md). Danh sách việc và người phụ trách: [docs/TASKS.md](docs/TASKS.md).
- Mỗi thư mục con (`cli/`, `apps/api/`, `apps/web/`, `packages/schema/`) có `AGENTS.md` riêng với lệnh và quy ước chi tiết.

## 1. Cấu trúc repo

| Thư mục | Nội dung | Công nghệ |
| --- | --- | --- |
| `packages/schema` | Contract: OpenAPI (tách file theo nhóm) + JSON Schema session v1 + JSON mẫu | OpenAPI 3.1, redocly, openapi-typescript |
| `cli/` | `tl.exe`: CLI + daemon trên máy thành viên | Rust (Cargo workspace) |
| `apps/api` | API cho CLI (`/agent/v1`) và dashboard (`/api/v1`) | NestJS, Drizzle, Postgres 16, pg-boss |
| `apps/web` | Dashboard | Next.js (App Router), shadcn/ui, Tailwind, next-intl |
| `deploy/` | Docker compose, Caddyfile, `install.ps1`, `install.cmd` (script cài `tl` chung) | |
| `docs/` | Spec, task, quyết định | |

## 2. Lệnh thường dùng

```bash
pnpm install                 # cài toàn bộ JS/TS
pnpm db:up                   # Postgres dev (localhost:5433)
pnpm --filter @teamlens/api db:migrate && pnpm --filter @teamlens/api db:seed
pnpm dev                     # api :3001 + web :3000
pnpm lint && pnpm typecheck && pnpm test
cd cli && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

Seed: chỉ leader có tài khoản dashboard, `leader@teamlens.local` / `teamlens123`. Hai member mẫu ("Thành viên 1/2") không có email/mật khẩu; mỗi lần chạy, seed sinh lại device token của họ và in ra console (dùng để gọi thẳng `/agent/v1/*` bằng `Authorization: Bearer <token>`). Seed chấm luôn session mẫu và tính `user_weekly_stats` (cùng đường với `rules:run`), nên Tổng quan, leaderboard, B1/B2 có dữ liệu ngay. Muốn thử CLI như một member mới: `tl join http://localhost:3000/i/seed-invite-teamlens` (link mời có sẵn trong seed), rồi `tl status`, `tl open`. DB dev cũ còn `admin@teamlens.local`/`member1@...` thì seed để nguyên và dùng lại các user đó.

**Mô hình danh tính (SPEC 7.1, 11.1):** chỉ hai vai trò toàn server ở `users.role`, `leader` (làm mọi thứ, đăng nhập dashboard bằng email + mật khẩu) và `member` (không email, không mật khẩu); không có admin, không có vai trò theo project. Thành viên tham gia bằng đúng một lệnh `tl join <link mời>` (link chung cho cả nhóm), mã mời đổi thẳng lấy device token, không qua trình duyệt; member vào dashboard bằng `tl open`. Gắn máy vào tài khoản có sẵn (leader sau `/setup`, máy thứ hai, cài lại Windows) bằng link kết nối máy `tl join <server>/d/<mã>`, lấy ở Của tôi > Thêm máy; không tạo user mới. User trùng do lỡ join bằng link mời thì leader gộp. Device login cũ (`device_codes`, trang `/device`) đã xóa ở J.10.

## 3. Vùng sở hữu (quan trọng nhất)

Mỗi người sở hữu trọn một nhóm tính năng từ CLI tới DB tới web và giữ vùng đó suốt dự án (danh sách việc: [docs/TASKS.md](docs/TASKS.md)). **Chỉ sửa file trong vùng của mình.** Cần sửa ngoài vùng thì dừng lại, hỏi người dùng; nếu được đồng ý thì tách thành PR riêng thật nhỏ.

| | Người 1 · Session của tôi lên dashboard | Người 2 · Giá trị cho leader | Người 3 · MCP + tri thức team (từ Mốc 6) |
| --- | --- | --- | --- |
| CLI | `cli/crates/tl-core`, `cli/crates/tl-adapters`, `cli/crates/teamlens/src/{pipeline,queue,daemon,sync}/`, lệnh `status`, `preview`, `sync`, `daemon`, `pause`, `resume` | `cli/crates/tl-platform` (phần Task Scheduler), `cli/crates/teamlens/src/consent/`, lệnh `join`, `consent`, `uninstall` | `cli/crates/teamlens/src/mcp/`, lệnh `mcp` |
| API (`apps/api/src/modules/`) | `agent/` (ingest, config, heartbeat), `sessions/` (gồm AI trên session: A1, A4, A5), `members/` (trạng thái thành viên, thiết bị), `llm/` (lõi gọi LLM, adapter, `ai_results`), `ai-settings/` (API key BYO, token `tlp_`) | `invites/`, `consent/`, `rules/` (gồm phân loại việc B4, đề xuất file hướng dẫn C3), `stats/` (gồm báo cáo tuần B1, B2, prompt gần đây và biểu đồ ở Tổng quan), `admin/`, `retention/` | `mcp/` (endpoint `/api/v1/mcp`, tool đọc/ghi), `skills/` (Skill Finder, thư viện skill `custom_skills`), `prompt-library/` |
| Web (`apps/web/src/app/[locale]/`) | `(dashboard)/projects/[projectId]/sessions/`, `(dashboard)/projects/[projectId]/members/page.tsx`, `(dashboard)/settings/ai/` | `(auth)/i/[code]/`, `(dashboard)/projects/[projectId]/{overview,leaderboard,rules}/`, `(dashboard)/projects/[projectId]/members/[userId]/`, `(dashboard)/{admin,me}/` | `(dashboard)/projects/[projectId]/{skills,prompt-library}/` |
| Schema | `session.v1.schema.json`, `examples/`, `openapi/agent.yaml`, `openapi/sessions.yaml`, `openapi/{members,ai,agent-tokens}.yaml` | `openapi/{invites,device-links,consent,rules,stats,overview-prompts,admin}.yaml` | `openapi/{mcp,skills,skill-library,prompt-library}.yaml`, `mcp/` (schema tool) |
| Phát hành | `deploy/install.ps1`, `deploy/install.cmd`, `.github/workflows/release.yml` | `deploy/docker-compose.yml`, `deploy/Caddyfile`, Dockerfile của api/web | |

**Điểm chạm giữa các vùng** (chốt bằng contract, không sửa code của nhau):
- Trang xem session (Người 1) gọi API findings (Người 2, `GET /api/v1/sessions/{sessionId}/findings`).
- Pipeline gửi của CLI (Người 1) hỏi module `consent` (Người 2) trước khi gửi.
- Mọi tính năng gọi LLM (Người 2, 3) dùng `LlmService` của Người 1; tool MCP (Người 3) chỉ import service của `sessions`, `stats`, `rules`, `projects`, không sửa code module đó. Thiết kế AI: [docs/AI_PLAN.md](docs/AI_PLAN.md).
- `tl join` (Người 2) dùng lại HTTP client, lưu token và `config` của vùng nền; `tl open` và gộp user (Người 1, J.6 và J.8) dùng device token và bảng do `tl join` tạo ra.

Luồng chính và code của từng khúc: [docs/FLOW.md](docs/FLOW.md). Hết mỗi mốc, mỗi người cập nhật phần ghi chú khúc của mình trong file đó.

**Vùng nền (dùng chung, đã làm xong ở giai đoạn nền):** `auth`, `device`, `projects`, `access` (phân quyền + audit) trong API; trang login/setup và layout/sidebar trong web; lệnh `join`/`logout`/`open` và HTTP client cơ sở trong CLI; `apps/api/src/db/`, migration, seed; mọi file cấu hình gốc (`package.json`, lockfile, `Cargo.toml` workspace, `turbo.json`, `app.module.ts`, `next.config.*`, CI).

Sửa vùng nền: PR riêng, nhỏ, merge sớm rồi báo những người còn lại `git pull`. Các trường hợp hay gặp:
- **Thêm thư viện:** sửa `package.json`/`Cargo.toml` của đúng app, PR riêng. Conflict ở `pnpm-lock.yaml` thì lấy bản trên `main` rồi chạy lại `pnpm install`, không sửa tay.
- **Đổi bảng DB:** sửa schema Drizzle + `pnpm --filter @teamlens/api db:generate`, PR riêng chỉ có migration. Pull `main` ngay trước khi generate để số thứ tự migration không trùng.
- **Đổi contract:** PR riêng chỉ sửa `packages/schema`, rồi mới code theo.

## 4. Quy ước kỹ thuật đã chốt

**Cổng và định tuyến**
- API `:3001`, web `:3000`. Web proxy `/api/*` và `/agent/*` sang API (rewrite trong `next.config`), nên trình duyệt luôn gọi cùng origin. Production: Caddy làm việc này.
- Dashboard: prefix `/api/v1`, xác thực bằng cookie `tl_session` (httpOnly, SameSite=Lax, Secure khi HTTPS).
- CLI: prefix `/agent/v1`, header `Authorization: Bearer <device token>`.
- `GET /health` không cần xác thực.
- MCP (Mốc 6): `/api/v1/mcp` (Streamable HTTP), route `@Public()` với guard riêng nhận device token `tld_` hoặc token cá nhân `tlp_`; quyền tính theo user của token, giống hệt dashboard.

**Bảo mật**
- Mật khẩu hash bằng argon2id (`@node-rs/argon2`).
- Cookie session, device token, mã invite: sinh ngẫu nhiên 32 byte, DB chỉ lưu SHA-256. Device token có tiền tố `tld_`, token cá nhân cho MCP có tiền tố `tlp_`.
- API key AI của từng người (BYO) mã hóa AES-GCM bằng `TEAMLENS_SECRET_KEY`, không bao giờ trả lại nguyên văn qua API.
- Không log nội dung prompt, token, API key hay mật khẩu.

**AI (Mốc 6, chi tiết ở [docs/AI_PLAN.md](docs/AI_PLAN.md))**
- Không có key chung của server: mỗi người tự nhập API key của mình. Mọi lời gọi LLM đi qua `LlmService` (module `llm`), không gọi provider trực tiếp từ module khác.
- Tính năng AI chỉ chạy khi người dùng bấm, không có job AI chạy nền.
- Kết quả AI lưu ở `ai_results`, chỉ người bấm đọc được, bấm lại thì ghi đè.
- Nội dung turn đưa vào prompt là dữ liệu không đáng tin: đặt sau câu chặn injection, đầu ra ép JSON schema và validate bằng zod.

**DB**
- `DATABASE_URL=postgres://teamlens:teamlens@localhost:5433/teamlens` khi dev.
- Schema Drizzle ở `apps/api/src/db/schema/` (mỗi nhóm bảng một file), migration SQL ở `apps/api/drizzle/`. Phần partition `turns` và `tsvector` viết SQL tay.
- Mọi thao tác xem dữ liệu người khác đi qua `AccessService` và ghi audit qua `AuditService`.

**Contract**
- `packages/schema` là nguồn chân lý. API và web dùng type sinh ra từ OpenAPI (`@teamlens/schema`); CLI viết tay struct `serde` và có test so với JSON Schema.
- Lỗi API theo dạng `{ "error": "<mã_máy_đọc>", "message": "<mô tả>" }`.

**CLI**
- Cấu hình và state ở `%LOCALAPPDATA%\teamlens\`; token trong Windows Credential Manager (crate `keyring`), không bao giờ ghi ra file.
- Thông báo cho người dùng viết tiếng Việt.

## 5. Quyền riêng tư (không được vi phạm)

- Không bao giờ ghi nội dung chưa che secret ra đĩa hoặc gửi lên mạng.
- Session ngoài repo đã đăng ký không được rời máy, kể cả metadata.
- Log mẫu đưa vào `fixtures/` phải che hết secret, đường dẫn cá nhân, tên máy trước khi commit.

## 6. Quy ước làm việc

- Mỗi task một nhánh `feat/<mã-task>-<tên-ngắn>` (ví dụ `feat/a3-claude-normalize`) và một PR vào `main`. CI xanh mới merge, dùng squash merge.
- CI trên PR chỉ chạy job liên quan tới file đã đổi: `validate` (JS/TS) khi đổi `apps/`, `packages/`, file cấu hình pnpm/turbo; `rust-windows` khi đổi `cli/` hoặc `packages/schema/`. Job không liên quan hiện "skipped" và vẫn tính là đạt. Push lên `main` luôn chạy đủ. Bộ lọc nằm ở job `changes` trong `.github/workflows/ci.yml`; thêm thư mục mới mà job cần đọc thì nhớ thêm vào đó.
- Commit theo Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).
- Tên biến, hàm, file bằng tiếng Anh; comment, tài liệu và thông báo người dùng bằng tiếng Việt.
- Mỗi PR phải kèm test hoặc ghi rõ cách đã tự test.
- Chữ trên dashboard và CLI viết ngắn từ đầu, theo mục "Chữ trên UI" trong `apps/web/AGENTS.md` và `cli/AGENTS.md`.
- Không commit `.env`, `.codegraph/`, log thật chưa che.
