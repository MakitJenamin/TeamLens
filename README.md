# TeamLens

Công cụ open-source, tự host, giúp leader xem thành viên trong team làm việc với AI coding agent (Claude Code, Codex) như thế nào: prompt gì, mắc thói quen nào cần sửa, tiến bộ ra sao theo thời gian.

- **CLI `tl`** (Rust, Windows) chạy nền trên máy thành viên, chỉ lấy session thuộc repo của dự án, che secret rồi gửi lên server.
- **Server** (NestJS + Postgres) chấm điểm bằng quy tắc; tính năng AI chạy khi người dùng bấm, bằng API key của chính họ.
- **Dashboard** (Next.js) cho leader và thành viên.

Đặc tả: [docs/SPEC.md](docs/SPEC.md). License: [AGPL-3.0](LICENSE).

## Dựng server trên VPS

Cần một VPS Linux (Ubuntu 22.04/24.04, 2 vCPU, 4 GB RAM, 40 GB SSD cho team 20 người) và một tên miền.

**1. Trỏ tên miền về VPS.** Trong trang quản lý DNS, tạo bản ghi **A** cho tên miền (vd. `teamlens.congty.com`) với giá trị là IP của VPS. Dùng Cloudflare thì để "DNS only" (đám mây xám).

Chưa có tên miền thì dùng tên miễn phí:
- [DuckDNS](https://www.duckdns.org): đăng nhập, tạo tên (vd. `teamlens-congty.duckdns.org`), điền IP của VPS.
- [sslip.io](https://sslip.io): không cần đăng ký, dùng luôn `<IP nối bằng dấu gạch>.sslip.io` (vd. `203-0-113-5.sslip.io`). Đổi VPS là đổi tên.

Chọn tên dùng lâu dài: đổi tên miền sau này thì cả nhóm phải `tl join` lại.

**2. Mở cổng 80 và 443.** SSH vào VPS:

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

Nếu nhà cung cấp có tường lửa riêng trên web, mở thêm ở đó, mỗi cổng một luật vào (inbound), nguồn `0.0.0.0/0`:

| Nhà cung cấp | Chỗ mở |
| --- | --- |
| AWS EC2 | Instance → Security → Security group → Edit inbound rules → thêm HTTP và HTTPS |
| AWS Lightsail | Instance → Networking → IPv4 Firewall → Add rule → HTTP, rồi HTTPS |
| Google Cloud | VM → Edit → Firewall → tick "Allow HTTP traffic" và "Allow HTTPS traffic" |
| Azure | VM → Networking → Add inbound port rule → cổng 80, rồi 443 |
| DigitalOcean | Networking → Firewalls → firewall đang gắn với droplet → Inbound Rules → thêm HTTP và HTTPS |
| Vultr, Hetzner | Firewall group đang gắn với máy → thêm luật TCP 80 và TCP 443 |

Không thấy mục tường lửa nào (nhiều nhà cung cấp trong nước) thì bỏ qua. Kiểm tra từ máy bạn sau bước 3: `curl -I http://<tên miền>` có trả lời là cổng đã mở.

**3. Cài và chạy.**

```bash
git clone https://github.com/MakitJenamin/TeamLens.git && cd TeamLens && ./setup.sh
```

Nhập tên miền, bấm Enter hai lần để tự sinh mật khẩu Postgres và khóa bí mật. Script cài Docker nếu chưa có, build và chạy server, HTTPS tự có.

**4. Mở `https://<tên miền>`**: tạo tài khoản leader, project, mẫu repo (vd. `github.com/congty/*`). Bước cuối có hai thứ:
- **Máy của bạn:** lệnh cài `tl` và `tl join <tên miền>/d/<mã>`. Chạy trên máy của bạn để session của bạn lên dưới tên leader và agent có quyền leader qua MCP. Link dùng một lần, sống 30 phút; hết hạn thì vào Của tôi > Thêm máy lấy link mới.
- **Link mời** để gửi cho nhóm.

**5. Cập nhật bản mới:** `cd TeamLens && git pull && ./setup.sh`, Enter để giữ tên miền.

Sao lưu DB, xem log, xử lý lỗi: [deploy/README.md](deploy/README.md).

## Thành viên tham gia

Trên máy Windows của mỗi người:

1. Mở link mời, chạy lệnh cài `tl` hiện trên trang (PowerShell):
   ```powershell
   irm https://github.com/MakitJenamin/TeamLens/releases/latest/download/install.ps1 | iex
   ```
2. `tl join <link mời>`, Enter. Bước cuối hiện danh sách agent trên máy (Claude Code, Codex, Claude Desktop, Cursor) đã chọn sẵn: Space để bỏ chọn, Enter để cài TeamLens vào agent.
3. Code bằng Claude Code hoặc Codex như thường. Session trong repo khớp mẫu tự lên dashboard. Hỏi agent về dữ liệu TeamLens ("session hôm qua của tôi mắc vấn đề gì?") cũng được.
4. `tl open` để vào dashboard, `tl status` để xem trạng thái.

Cài thêm agent sau này: `tl mcp install`. Gỡ khỏi agent: `tl mcp uninstall`.

Thêm máy thứ hai: trên máy cũ `tl open`, vào Của tôi > Thêm máy, chạy lệnh hiện ra trên máy mới. Đừng dùng lại link mời, vì nó tạo một người dùng mới.

## Môi trường dev

Cài một lần: Node 22+, pnpm (`corepack enable`), Docker Desktop. Sửa CLI thì thêm [Rust](https://rustup.rs) và Visual Studio Build Tools (C++).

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

**Trước khi mở PR:**

```bash
pnpm lint && pnpm typecheck && pnpm test
cd cli && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

Quy ước, vùng sở hữu, đổi DB và contract: [AGENTS.md](AGENTS.md). Mỗi app có `AGENTS.md` riêng.
