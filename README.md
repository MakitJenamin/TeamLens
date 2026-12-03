# TeamLens

Nền tảng tự host giúp leader đánh giá cách thành viên làm việc với AI coding agent.

TeamLens thu thập session của AI coding agent (Claude Code, Codex, GitHub Copilot, Antigravity, Kilo Code, Kiro, Hermes Agent) trên máy từng thành viên, chấm điểm theo năm nhóm kỹ năng và hiển thị trên dashboard. Leader đọc lại từng session, thấy thói quen cần sửa và theo dõi tiến bộ theo tuần. Thành viên xem dữ liệu của chính mình để tự cải thiện.

- **Xem lại session:** prompt, câu trả lời, lệnh agent đã chạy, code đã sửa.
- **Chấm điểm tự động:** chất lượng prompt, cung cấp context, vòng sửa lỗi, quản lý session, kiểm chứng kết quả.
- **Tổng quan nhóm:** prompt gần đây của từng người, điểm theo tuần, hồ sơ từng người, bảng xếp hạng.
- **AI:** tóm tắt session, báo cáo tuần, tạo và gợi ý skill cho project. Chạy khi bấm, bằng API key của người bấm.
- **MCP:** hỏi thẳng agent (Claude Code, Codex, Cursor, Copilot, Kiro...) về dữ liệu của mình.

## Mục lục

- [Bối cảnh](#bối-cảnh)
- [Cài đặt](#cài-đặt)
  - [Leader: dựng server](#leader-dựng-server)
  - [Thành viên: tham gia](#thành-viên-tham-gia)
  - [Cập nhật](#cập-nhật)
- [Sử dụng](#sử-dụng)
- [Phát triển](#phát-triển)
- [Đóng góp](#đóng-góp)
- [Thành phần, thư viện và công cụ AI](#thành-phần-thư-viện-và-công-cụ-ai)
- [Giấy phép](#giấy-phép)

## Bối cảnh

AI coding agent đã thành công cụ làm việc hằng ngày, nhưng hiệu quả giữa các thành viên chênh lệch lớn. Leader thấy task trễ hoặc code kém chất lượng, nhưng không thấy nguyên nhân: prompt mơ hồ, thiếu context, sa vào vòng sửa lỗi, nhận code mà không kiểm tra. TeamLens làm quá trình đó hiện ra, để leader kèm cặp đúng chỗ và mỗi người tự biết cần cải thiện gì.

Dữ liệu là công việc của thành viên, nên quyền riêng tư được đặt lên đầu:

- Chỉ lấy session trong repo của dự án đã khai báo. Session ngoài phạm vi không rời máy, kể cả metadata.
- Mật khẩu, key, đường dẫn cá nhân được che ngay trên máy trước khi gửi. `tl preview` cho xem đúng nội dung sẽ gửi.
- Mỗi lần leader mở session của người khác đều được ghi lại, và người đó xem được.
- Thành viên tạm dừng hoặc rút đồng ý bất cứ lúc nào.
- Dữ liệu nằm trên server của chính nhóm.

Hiện hỗ trợ Windows 10/11 với Claude Code, Codex, GitHub Copilot (VS Code, CLI), Antigravity, Kilo Code, Kiro và Hermes Agent. Adapter Kilo Code và Kiro viết theo mã nguồn của agent, chưa kiểm trên log thật. Đặc tả đầy đủ: [docs/SPEC.md](docs/SPEC.md).

## Cài đặt

### Leader: dựng server

Cần một VPS Ubuntu 22.04 hoặc 24.04 (2 vCPU, 4 GB RAM, 40 GB SSD đủ cho 20 người) và một tên miền.

**1. Trỏ tên miền về VPS.** Tạo bản ghi **A**, giá trị là IP của VPS. Dùng Cloudflare thì chọn "DNS only".

Chưa có tên miền thì tạo miễn phí ở [DuckDNS](https://www.duckdns.org). Chọn tên dùng lâu dài: đổi tên thì cả nhóm phải cài lại.

**2. Mở cổng.** SSH vào VPS bằng root:

```bash
apt update && apt install -y ufw
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable
```

Không dùng `snap install ufw`: bản snap chặn Docker ra mạng.

Nhà cung cấp có tường lửa trên web (AWS, Google Cloud, Azure...) thì mở thêm TCP 80 và 443 ở đó.

**3. Cài server.**

```bash
git clone https://github.com/MakitJenamin/TeamLens.git && cd TeamLens && ./setup.sh
```

Nhập tên miền, Enter hai lần.

**4. Mở `https://<tên miền>`.** Tạo tài khoản, project và mẫu repo (vd. `github.com/congty/*`).

**5. Nối máy bạn vào server.** Để session của chính bạn cũng lên dashboard. Trên máy Windows của bạn, mở PowerShell:

```powershell
irm https://github.com/MakitJenamin/TeamLens/releases/latest/download/install.ps1 | iex
tl join https://<tên miền>/d/<mã>
```

Lệnh `tl join` đầy đủ hiện ở bước cuối trên web, bấm để chép. Lệnh hết hạn sau 30 phút; lấy lại ở **Của tôi > Thêm máy**.

**6. Gửi link mời cho nhóm.** Link nằm ở bước cuối trên web.

Sao lưu, xem log, sửa lỗi: [deploy/README.md](deploy/README.md).

### Thành viên: tham gia

Trên máy Windows, mở PowerShell:

```powershell
irm https://github.com/MakitJenamin/TeamLens/releases/latest/download/install.ps1 | iex
tl join <link mời>
```

Enter tới hết.

### Cập nhật

Server, trên VPS:

```bash
cd TeamLens && git pull && ./setup.sh
```

`tl`, khi được nhắc có bản mới:

```powershell
tl update
```

## Sử dụng

Code bằng agent như thường. Session tự lên dashboard. Hỏi thẳng agent cũng được, vd. "session hôm qua của tôi có lỗi gì?".

```powershell
tl open           # mở dashboard
tl status         # xem trạng thái
tl mcp install    # nối thêm agent mới cài
```

**Thêm máy thứ hai:** trên máy cũ chạy `tl open`, vào **Của tôi > Thêm máy**, làm theo trên máy mới. Đừng dùng lại link mời: nó tạo ra một người mới.

## Phát triển

Cần Node 22+, pnpm (`corepack enable`), Docker Desktop. Sửa CLI thì thêm [Rust](https://rustup.rs) và Visual Studio Build Tools (C++).

**Lần đầu:**

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm db:up                                  # Postgres dev ở localhost:5433
pnpm --filter @teamlens/api db:migrate
pnpm --filter @teamlens/api db:seed         # dữ liệu mẫu, in device token của member mẫu
```

**Mỗi lần dev:**

```bash
pnpm db:up      # nếu Docker vừa khởi động lại
pnpm dev        # api :3001, web :3000
```

Mở http://localhost:3000, đăng nhập `leader@teamlens.local` / `teamlens123`.

**Chạy CLI với server dev** (trong `cli/`, PowerShell):

```powershell
$env:TL_DATA_DIR = "$env:TEMP\tl-dev"      # tách khỏi tl thật đang cài trên máy
cargo run -p teamlens -- join http://localhost:3000/i/seed-invite-teamlens
cargo run -p teamlens -- status
cargo run -p teamlens -- sync              # có TL_DATA_DIR thì không chạy nền, gửi bằng lệnh này
cargo run -p teamlens -- open
```

Seed có sẵn mẫu repo `github.com/makitjenamin/teamlens`, nên session Claude Code mở trong chính repo này sẽ được gửi. `cargo build --release` ra `cli/target/release/tl.exe`.

Quy ước, vùng sở hữu, đổi DB và contract: [AGENTS.md](AGENTS.md).

## Đóng góp

Hỏi đáp và báo lỗi ở [GitHub Issues](https://github.com/MakitJenamin/TeamLens/issues). Nhận pull request.

Mỗi PR một nhánh `feat/<mã-task>-<tên-ngắn>`, commit theo [Conventional Commits](https://www.conventionalcommits.org), kèm test hoặc ghi cách đã tự test. Chạy trước khi mở PR:

```bash
pnpm lint && pnpm typecheck && pnpm test
cd cli && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

## Thành phần, thư viện và công cụ AI

### Công nghệ

| Thành phần | Công nghệ |
| --- | --- |
| CLI `tl` (Windows) | Rust: clap, tokio, reqwest, rusqlite, notify, serde, regex, keyring, self_update |
| Server API | NestJS, TypeScript, Drizzle ORM, Postgres 16, pg-boss (hàng đợi), zod, Ajv, argon2id (`@node-rs/argon2`) |
| Dashboard | Next.js (App Router), React, Tailwind CSS, shadcn/ui, Base UI, TanStack Query, next-intl, Recharts |
| Contract | OpenAPI 3.1 (Redocly, openapi-typescript), JSON Schema |
| Cổng MCP | `@modelcontextprotocol/sdk` (Streamable HTTP) |
| Triển khai | Docker Compose, Caddy (HTTPS tự động) |
| Kiểm thử | Vitest, Testing Library, supertest (JS/TS); `cargo test`, insta, wiremock (Rust) |

Danh sách thư viện đầy đủ và phiên bản nằm ở `package.json` của từng app, `pnpm-lock.yaml` và `cli/Cargo.lock`. Tất cả đều là phần mềm mã nguồn mở.

### Tài sản có sẵn

- **Bộ quy tắc chấm điểm** (`docs/RULES.md`) chuyển thể từ [microsoft/ai-engineering-coach](https://github.com/microsoft/ai-engineering-coach) (giấy phép MIT): ý tưởng, ngưỡng và lời khuyên của các rule, được viết lại cho TeamLens. Thiết kế tính năng AI (`docs/AI_PLAN.md`) cũng ghi rõ chỗ nào lấy ý từ đó.
- **Giao diện:** [shadcn/ui](https://ui.shadcn.com) (kiểu `base-nova`, dựng trên [Base UI](https://base-ui.com)), biểu tượng [lucide](https://lucide.dev), phông Inter và Geist Mono qua `next/font/google`.
- Không có bộ dữ liệu, mô hình AI hay mã nguồn nào khác được đưa vào kho này.

### Công cụ AI

**Dùng để phát triển:** đội dùng Claude Code (Anthropic) để viết mã, test và tài liệu. Các commit có sự tham gia của công cụ này ghi `Co-authored-by: Claude` ở cuối nội dung commit. Người trong đội xem lại và chịu trách nhiệm về mã đã merge.

**Dùng trong sản phẩm:** các nút AI (tóm tắt session, tóm tắt prompt, báo cáo tuần, đề xuất file hướng dẫn cho agent, Skill Finder, tạo skill, thư viện prompt) gọi mô hình ngôn ngữ qua một lớp duy nhất là `LlmService`.

- **Mỗi người tự nhập API key của mình.** Server không có key chung. Key được mã hóa AES-GCM và không bao giờ trả lại nguyên văn qua API.
- **Nhà cung cấp hỗ trợ:** Anthropic, và mọi dịch vụ theo chuẩn OpenAI Chat Completions (OpenAI, DeepSeek có sẵn mục chọn, OpenRouter, Ollama, LM Studio).
- **Chỉ chạy khi người dùng bấm**, không có tác vụ AI chạy nền. Kết quả chỉ người bấm xem được.
- **Dữ liệu đưa cho mô hình** là phần prompt đã che bí mật, đặt sau câu chặn prompt injection. Đầu ra bị ép theo JSON schema và kiểm lại bằng zod. Khi leader gửi nội dung của thành viên khác cho mô hình, hệ thống ghi nhật ký truy cập.

### Nguồn dữ liệu và dữ liệu cá nhân

- **Dữ liệu của sản phẩm** là session làm việc với AI coding agent do chính thành viên tạo trên máy của họ. Chỉ thu thập sau khi họ **đồng ý rõ ràng** trong `tl join` (đọc văn bản đồng ý, trả lời xong là đồng ý), chỉ lấy session trong repo đã đăng ký, và che bí mật (khóa, token, mật khẩu, chuỗi kết nối) ngay trên máy trước khi gửi. Thành viên có thể tạm dừng (`tl pause`), rút đồng ý (`tl consent revoke`) hoặc gỡ (`tl uninstall`) bất cứ lúc nào, và nhờ leader xóa toàn bộ dữ liệu của mình.
- **Nơi lưu:** server do chính nhóm tự dựng, không gửi về bên thứ ba nào ngoài nhà cung cấp AI mà người dùng chủ động chọn khi bấm nút AI. Thời hạn lưu cấu hình được, có tác vụ xóa tự động.
- **Dữ liệu mẫu** (`pnpm db:seed`, `packages/schema/examples/`) do đội tự tạo, không lấy từ người dùng thật. Log mẫu dùng cho kiểm thử đã che bí mật, đường dẫn cá nhân và tên máy trước khi đưa vào kho.
- **Bảo vệ dữ liệu cá nhân:** sản phẩm xử lý nội dung làm việc của thành viên nên chỉ hoạt động khi có sự đồng ý, ghi nhật ký mỗi lần leader xem dữ liệu của người khác, và cho phép xóa. Người triển khai chịu trách nhiệm về tính hợp pháp của dữ liệu trên server của mình.

## Giấy phép

[AGPL-3.0-only](LICENSE) © MakitJenamin
