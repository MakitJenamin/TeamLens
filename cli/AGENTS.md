# cli/ — hướng dẫn cho agent và người đóng góp

`tl.exe`: CLI + daemon chạy trên máy thành viên. Đọc [AGENTS.md gốc](../AGENTS.md) và [docs/SPEC.md](../docs/SPEC.md) mục 4–6 trước.

## Lệnh

Chạy trong thư mục `cli/`:

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
cargo build --release          # ra target/release/tl.exe
```

Chạy thử: `cargo run -p teamlens -- status`. Đổi thư mục config/state (thử nhiều server trên một máy): `TL_DATA_DIR=<thư mục>`; token vẫn nằm trong Credential Manager, khóa theo địa chỉ server. Bật log chi tiết: `TL_LOG=debug` (PowerShell: `$env:TL_LOG='debug'`).

Nếu shell không thấy `cargo`, dùng `%USERPROFILE%\.cargo\bin\cargo.exe`. Cần toolchain MSVC (VS Build Tools).

## Cấu trúc

| Crate | Nội dung | Ghi chú |
| --- | --- | --- |
| `crates/tl-core` | Logic thuần: `session` (M1.2), `scope` (M1.4), `redact` (M1.5, M2.1), `truncate` (M1.5) | **Không** phụ thuộc tokio, reqwest, không đọc/ghi file |
| `crates/tl-adapters` | Trait `Adapter` (spec 5.2), `AgentKind`, `SourceFile`, `Offset`, `RawEvent`, `ParseError`; `claude_code/` (M1.3, M2.3, M2.4), `codex/` (M2.5), `antigravity/`, `copilot_vscode/`, `copilot_cli/` (W1), `hermes/` (W2, đọc SQLite `state.db`), `kilo_code/` (W3, đọc SQLite `kilo.db`), `kiro/` (K1, kho `~/.kiro/sessions` chung của Kiro IDE và CLI; K2, kho V2 `sessions\cli\` của Kiro CLI ở `kiro/cli_v2.rs`) | Fixtures ở `tests/fixtures/`, phải che trước khi commit |
| `crates/tl-platform` | Trait `Platform` (thư mục dữ liệu, credential store, named mutex, Task Scheduler) + impl Windows; OS khác trả "chưa hỗ trợ" | Task Scheduler qua COM (`scheduler.rs`, M3.8); test chạm Task Scheduler thật là `#[ignore]` (chạy tay `cargo test -p tl-platform -- --ignored`) |
| `crates/teamlens` | Binary `tl` + thư viện: `cli`, `commands/` (mỗi lệnh một file), `api_client`, `config`, `context`, `error`; khung `pipeline/` (M1.7), `state/` (`state.db`, M2.3), `queue/` (M3.1), `daemon/` (M3.2), `sync/` (M1.7), `update/` (tự cập nhật, M5.3), `mcp/` (cầu nối MCP, M6.4) | Test tích hợp ở `tests/` |

Thêm thư viện: mọi dependency đã khai báo sẵn trong `[workspace.dependencies]` của `Cargo.toml` gốc. Crate con chỉ thêm dòng `ten = { workspace = true }` cho thứ nó dùng. Cần thư viện mới ngoài danh sách thì sửa `Cargo.toml` gốc bằng PR riêng (vùng nền).

## Vùng file

Vùng sở hữu của Người 1, 2, 3 trong `cli/` (Người 3 từ Mốc 6: `crates/teamlens/src/mcp/` và lệnh `tl mcp`, cầu nối stdio ↔ `/api/v1/mcp` bằng device token, xem [docs/AI_PLAN.md](../docs/AI_PLAN.md) mục 4): bảng ở `AGENTS.md` gốc, mục 3. Module `crates/teamlens/src/consent/` lưu trạng thái đồng ý cục bộ (bảng `[consent]` trong `config.toml`, ghi bởi `tl join` và `tl consent`; có `revoked_at` khi đã `tl consent revoke`); pipeline gửi hỏi nó qua `sync::consent_gate::may_send()`.

**Vùng nền** (đã làm ở F8, sửa thì PR riêng nhỏ): `Cargo.toml` workspace, `rust-toolchain.toml`, lệnh `logout`, `api_client`, `config`, `context`, `error`, `cli.rs`, `main.rs`.

## Phát hành CLI

Workflow `.github/workflows/release.yml` (M5.1) build `tl.exe` và đưa lên GitHub Releases của `MakitJenamin/TeamLens`.

1. **Bump version:** sửa `version` ở `[workspace.package]` của `cli/Cargo.toml` (mọi crate dùng chung), chạy `cargo build` để cập nhật `Cargo.lock`, PR vào `main` như thường.
2. **Tạo tag** trên commit đã merge: `git tag v<version>` rồi `git push origin v<version>` (vd `v0.2.0`; bản thử `v0.1.1-rc.1`). Tag bỏ `v` phải bằng đúng version trong `Cargo.toml`, sai thì workflow fail ngay và nói rõ lệch gì.
3. **Workflow làm:** kiểm tag khớp version → `cargo build --release --locked --target x86_64-pc-windows-msvc -p teamlens` trên `windows-latest` → `scripts/package-release.ps1` smoke test `tl.exe --version` (phải in `tl <version>`), tạo zip và `SHA256SUMS` → job `release` kiểm lại checksum rồi `gh release create --verify-tag --generate-notes` (tag có `-` thì là prerelease). Chạy lại trên cùng tag thì ghi đè asset (`--clobber`), không lỗi.
4. **Chạy tay** (Actions → Release CLI → Run workflow): nhập `tag` đã có để build lại release của tag đó; để trống thì chỉ build và upload artifact `tl-x86_64-pc-windows-msvc` của workflow, không tạo release (dùng để thử).

Asset của mỗi release (tên không chứa phiên bản, tải được qua `releases/latest/download/<asset>` hoặc `releases/download/<tag>/<asset>`):
- `tl-x86_64-pc-windows-msvc.zip`: đúng một file `tl.exe` ở gốc zip.
- `SHA256SUMS`: mỗi dòng `<sha256 hex thường>  <tên file>` (kiểu `sha256sum`), hiện chỉ có dòng của zip. Bộ cài (`install.ps1`, `tl update`) chỉ tìm dòng của zip và luôn kiểm SHA-256 trước khi giải nén; sai thì dừng.
- `install.ps1`, `install.cmd`: script cài chung, chép nguyên từ `deploy/install.ps1` và `deploy/install.cmd` của commit được tag.

**Cài `tl` lên máy thành viên** (một lệnh chung, không phụ thuộc server, không kèm mã mời):

```powershell
# PowerShell (Windows PowerShell 5.1 hoặc 7)
irm https://github.com/MakitJenamin/TeamLens/releases/latest/download/install.ps1 | iex
```

```bat
:: CMD
curl -fsSL https://github.com/MakitJenamin/TeamLens/releases/latest/download/install.cmd -o install.cmd && install.cmd && del install.cmd
```

Script tải zip + `SHA256SUMS` từ `releases/latest/download`, kiểm SHA-256 rồi cài `%LOCALAPPDATA%\teamlens\bin\tl.exe`, thêm thư mục đó vào PATH của user (registry `HKCU\Environment`, giữ `REG_EXPAND_SZ`) và cửa sổ đang mở dùng được `tl` ngay. Máy đã có `tl.exe` thì không tải đè (daemon có thể đang giữ file), chỉ in phiên bản và gợi ý `tl update`. Tham gia nhóm là bước riêng: `tl join https://<server>/i/<mã>`.

Sửa `deploy/install.ps1`: file phải là **ASCII thuần** (GitHub trả asset dạng `application/octet-stream`, `irm | iex` trên PowerShell 5.1 giải mã bằng Latin-1, chữ có dấu và BOM đều làm hỏng script), nên comment viết không dấu, còn thông báo tiếng Việt ghi bằng mã `\uXXXX` qua hàm `Write-Vi`; workflow release kiểm ASCII và cú pháp. Thử trên máy: phục vụ thư mục chứa zip, `SHA256SUMS`, `install.ps1`, `install.cmd` bằng `python -m http.server 8766 --bind 127.0.0.1`, đặt `TEAMLENS_INSTALL_BASE_URL=http://127.0.0.1:8766` và `TEAMLENS_INSTALL_TEST_ENV_KEY=Software\TeamLensInstallTest` (ghi PATH vào khóa test thay cho PATH thật), trỏ `LOCALAPPDATA`/`TEMP` sang thư mục tạm, rồi chạy `irm http://127.0.0.1:8766/install.ps1 | iex`. Xong thì xóa khóa `HKCU\Software\TeamLensInstallTest`.

Thử đóng gói trên máy (PowerShell, trong `cli/`):

```powershell
cargo build --release --locked --target x86_64-pc-windows-msvc -p teamlens
./scripts/package-release.ps1 -BinaryPath target/x86_64-pc-windows-msvc/release/tl.exe -OutDir ../dist -ExpectedVersion 0.1.0
```

Chưa ký số (code signing) `tl.exe`; SmartScreen có thể cảnh báo khi chạy lần đầu.

## Tự cập nhật và dòng nhắc bản mới

Module `crates/teamlens/src/update/` (M5.3): `tl update` cập nhật tay, daemon tự kiểm mỗi 24 giờ (`update::auto`), kết quả lưu ở bảng `meta` của `state.db` (`update_latest_version`, `update_last_check_at`, `update_last_attempt_at`...).

Dòng nhắc (`update::notice`, gọi trong `main.rs` sau khi lệnh chạy xong, kể cả khi lệnh lỗi): in ra **stderr** `` Có bản tl <mới> (đang dùng <cũ>). Chạy `tl update`. `` khi bản đã lưu mới hơn bản đang chạy.
- Không nhắc ở `update`, `daemon`, `uninstall`, `mcp` (tiến trình sống lâu, stdio thuộc về agent), `status` (có dòng "Phiên bản" riêng); không nhắc khi stderr không phải terminal; tắt bằng `TL_NO_UPDATE_NOTIFIER=1` hoặc khi biến `CI` được đặt.
- Bình thường chỉ đọc `state.db`. Kết quả cũ hơn 24 giờ (hoặc chưa có) **và** lần thử gần nhất cách hơn 1 giờ thì kiểm nhẹ trên thread riêng, chạy song song với lệnh; lệnh xong chờ thêm tối đa 2 giây, HTTP timeout 3 giây. Mốc thử ghi trước khi gọi mạng. Kiểm thành công thì dùng kết quả mới; lỗi, timeout hoặc hết giờ chờ thì dùng bản đã lưu (máy đã biết có bản mới thì vẫn nhắc), chỉ im lặng khi chưa lưu gì. Lỗi không ghi `update_last_error` (để `tl status` chỉ báo lỗi của daemon/`tl update`).
- Mọi lỗi bị nuốt, không đổi kết quả hay mã thoát của lệnh. Tôn trọng `TL_UPDATE_BASE_URL`/`TL_UPDATE_VERSION`/`TL_UPDATE_API_URL`.
- Test cần stderr là terminal: `NoticeOptions { stderr_is_terminal: true, .. }` (xem `tests/update_notice.rs`). Chạy thật thì chạy trong cửa sổ terminal, không qua pipe.

## `tl mcp` — cầu nối MCP cho agent (M6.4); `tl mcp install`

Module `crates/teamlens/src/mcp/` (Người 3), lệnh ở `commands/mcp.rs`. Server MCP của TeamLens là `POST /api/v1/mcp` (HTTP, không giữ phiên); agent nói MCP qua stdio. `tl mcp` đọc từng dòng JSON-RPC 2.0 từ stdin, chuyển nguyên văn lên server bằng device token trong Credential Manager (`ApiClient::mcp_post`), in phản hồi ra stdout mỗi message một dòng. Không có logic tool ở CLI (tool nằm ở `apps/api/src/modules/mcp/`).

- **stdout chỉ chứa message giao thức.** Thông báo cho người đọc đi ra stderr (`tracing`). Lệnh không in dòng nhắc bản mới.
- Lỗi mạng, token hỏng, server báo lỗi: trả **lỗi JSON-RPC (`-32000`) cho đúng request** (có `id`, tiếng Việt, kèm cách sửa) để agent đọc được lý do. Notification lỗi thì chỉ log. Dòng không phải JSON: `-32700`, `id: null`. Batch lỗi: một lỗi cho mỗi request.
- Chưa `tl join` hoặc mất token: thoát mã 1 trước khi đọc stdin, in `Máy này chưa tham gia TeamLens` và gợi ý `tl join <link mời>` ra stderr.
- Xử lý tuần tự từng message. Server luôn trả JSON; nếu gặp `text/event-stream` thì lấy từng sự kiện `data:`.
- Người gõ tay `tl mcp` (stdin là terminal): in 2 dòng nhắc ra **stderr** (`tl mcp install`) rồi thoát mã 0, không chờ stdin.
- Leader cũng dùng `tl mcp`: gắn máy vào tài khoản leader bằng `tl join <server>/d/<mã>` (Của tôi > Thêm máy) là có quyền leader qua MCP. Token `tlp_` gọi thẳng HTTP vẫn còn ở API nhưng web không còn giao diện tạo, xem `apps/api/src/modules/mcp/README.md`.

### Cài vào agent: `tl join` (bước cuối), `tl mcp install`, `tl mcp uninstall`

Module `crates/teamlens/src/mcp/install.rs`. Bảng `CLIENTS` là nguồn duy nhất của agent hỗ trợ (thêm agent mới: thêm một dòng):

| `--agent` | File cấu hình | Mục ghi | Có trên máy khi có |
| --- | --- | --- | --- |
| `claude-code` (CLI + app desktop) | `~/.claude.json` (hoặc `$CLAUDE_CONFIG_DIR/.claude.json`) | `mcpServers.teamlens` = `{"type":"stdio","command":<tl.exe>,"args":["mcp"]}` (scope user) | `~/.claude.json` hoặc `~/.claude/` |
| `codex` (CLI + app) | `~/.codex/config.toml` (hoặc `$CODEX_HOME`) | `[mcp_servers.teamlens]` `command`, `args = ["mcp"]` | `~/.codex/` |
| `claude-desktop` | `%APPDATA%\Claude\claude_desktop_config.json` | `mcpServers.teamlens` = `{command,args}` | `%APPDATA%\Claude\` |
| `cursor` | `~/.cursor/mcp.json` | `mcpServers.teamlens` = `{command,args}` | `~/.cursor/` |
| `copilot-cli` (Copilot CLI + Copilot trong VS Code, harness Copilot) | `~/.copilot/mcp-config.json` (hoặc `$COPILOT_HOME`) | `mcpServers.teamlens` = `{"type":"local",command,args,"tools":["*"]}` (`tools` chỉ thêm khi mục chưa có) | `~/.copilot/` |
| `vscode` (VS Code, harness Local cũ) | `%APPDATA%\Code\User\mcp.json` (profile mặc định) | `servers.teamlens` = `{"type":"stdio",command,args}` | `%APPDATA%\Code\User\` |
| `kilo-code` (Kilo bản 7: CLI `kilo` + extension) | `~/.config/kilo/kilo.jsonc` (hoặc `$XDG_CONFIG_HOME/kilo/`); chỉ có `kilo.json` thì sửa `kilo.json` | `mcp.teamlens` = `{"type":"local","command":[<tl.exe>,"mcp"]}`, biến môi trường ở `environment` | `~/.config/kilo/`, `~/.local/share/kilo/` hoặc `%APPDATA%\Code\User\globalStorage\kilocode.kilo-code\` |
| `kiro` (Kiro IDE + Kiro CLI) | `~/.kiro/settings/mcp.json` (hoặc `$KIRO_HOME/settings/mcp.json`) | `mcpServers.teamlens` = `{command,args}` (không có `type`; `disabled`, `autoApprove` người dùng tự thêm thì giữ) | `~/.kiro/` (hoặc `$KIRO_HOME`) hoặc `%APPDATA%\Kiro\` |
| `hermes` (Hermes Agent chạy thẳng trên Windows) | `~/.hermes/config.yaml` (hoặc `$HERMES_HOME`) | `mcp_servers.teamlens` có `command` (nháy đơn), `args: ["mcp"]`, `env` | `~/.hermes/` |

Nguồn định dạng (kiểm 12/2026): Copilot CLI theo [docs.github.com, Adding MCP servers](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers) và [VS Code MCP configuration](https://code.visualstudio.com/docs/copilot/reference/mcp-configuration) (harness Copilot của VS Code đọc thẳng `$COPILOT_HOME/mcp-config.json`; `mcp.json` của profile là định dạng `servers` của harness Local, bỏ từ 02/2027). Kilo theo [kilo.ai, Using MCP in the CLI](https://kilo.ai/docs/automate/mcp/using-in-cli) và mã nguồn `Kilo-Org/kilocode` (`packages/core/src/global.ts`: thư mục `xdgConfig/kilo`; `packages/opencode/src/config/config.ts`: `globalConfigFile()` chọn `kilo.jsonc` rồi `kilo.json`); `mcp_settings.json` của Kilo bản 5 được bản 7 tự chuyển (`kilocode/mcp-migrator.ts`) nên không ghi vào đó. Hermes theo [hermes-agent.nousresearch.com, MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp). Kiro theo [kiro.dev, MCP configuration](https://kiro.dev/docs/mcp/configuration/) (IDE và CLI đọc chung file user `~/.kiro/settings/mcp.json`; file `.kiro/settings/mcp.json` của workspace ưu tiên hơn nhưng không ghi vào đó); `KIRO_HOME` lấy từ chuỗi trong `kiro-cli.exe` 3.8.1 (`crates/chat-cli/src/util/paths.rs` dựng thư mục `.kiro` theo `KIRO_HOME`), tài liệu chưa nhắc. Chưa làm: VS Code Insiders, profile VS Code khác profile mặc định; Hermes chạy trong WSL (file cấu hình nằm trong WSL, không chạy được `tl.exe` theo đường dẫn Windows).

- `command` là **đường dẫn tuyệt đối của `tl.exe` đang chạy** (app desktop không thấy PATH mới). Bản cài thật: `%LOCALAPPDATA%	eamlensin	l.exe`; chạy bằng `cargo run` thì là `target\debug	l.exe` (chỉ hợp khi dev). Đang đặt `TL_DATA_DIR` thì mục ghi kèm `env.TL_DATA_DIR` để `tl mcp` đọc đúng thư mục dữ liệu.
- Chỉ đụng mục `teamlens`: JSON giữ nguyên thứ tự khóa và nguyên văn các khóa khác (`IndexMap<String, Box<RawValue>>`, không bật `preserve_order` vì làm đổi snapshot adapter); TOML sửa bằng `toml_edit`, giữ comment. YAML của Hermes (`mcp/install/yaml.rs`) không có thư viện giữ comment nên sửa văn bản theo dòng: khối `mcp_servers:` ở cột 0, mục `teamlens:` ở đúng độ thụt của mục con, chỉ thay các dòng của mục đó, giữ CRLF/LF; gặp dạng lạ (tab, `mcp_servers` viết một dòng hoặc lặp, mục con dạng danh sách, dòng cột 0 không phải khóa) thì coi là hỏng và bỏ qua. Mục `teamlens` trong YAML luôn ghi lại nguyên dạng chuẩn (trường người dùng tự thêm vào mục này bị thay). JSONC có comment (`kilo.jsonc`, `mcp.json` của VS Code) cũng bị coi là hỏng, không ghi. Mục đã đúng thì không ghi (chạy lại không đổi file); đường dẫn cũ thì sửa (`đã cập nhật`).
- Sao lưu `<file>.teamlens.bak` một lần, trước lần sửa đầu tiên. Đọc file ngay trước khi ghi (Claude Code ghi `~/.claude.json` liên tục), ghi file tạm cùng thư mục rồi đổi tên. JSON/TOML hỏng thì bỏ qua agent đó (`chưa làm được (... lỗi cú pháp ...)`), không ghi đè.
- `tl join`: sau khi lưu token và bật chạy nền, stdin và stdout đều là terminal thì hiện danh sách đánh dấu (`dialoguer::MultiSelect`, Space chọn, Enter cài), agent có trên máy được chọn sẵn, agent không thấy hiện `(không thấy trên máy)`. Không phải terminal thì chỉ in `` Cài TeamLens vào agent: `tl mcp install`. ``. Bước này nằm ở `join::run` (không ở `run_with`), lỗi không làm `join` thất bại.
- `tl mcp install [--agent <id>]...`: không có `--agent` thì hiện cùng danh sách (không phải terminal thì báo lỗi kèm cách dùng `--agent`); có thì cài luôn. `tl mcp uninstall` và `tl uninstall` gỡ mục `teamlens` ở mọi agent, giữ mục khác.
- Test: `tests/mcp_install.rs` (thư mục tạm qua `AgentDirs::under`, không đụng home thật; chọn giả qua trait `Chooser`).
- Có từ bản `tl` 0.4.0; `tl mcp install` và bước cài trong `tl join` từ 0.5.0.
- Test cầu nối: `tests/mcp_bridge.rs` (wiremock). Thử thật: `TL_DATA_DIR=<thư mục tạm> tl join <link>` rồi `tl mcp install --agent ...` cùng `TL_DATA_DIR` (mục ghi kèm `env`).

## Quy ước

- **Lỗi cho người dùng:** dùng `AppError` (`crates/teamlens/src/error.rs`). Thông điệp tiếng Việt, ngắn, kèm gợi ý cách sửa (`AppError::user(message, hint)`). `main` in `Lỗi: ...` và `Gợi ý: ...`; chỉ in chi tiết/nguyên nhân khi `TL_LOG=debug`. Không `unwrap()`/`panic!` trên đường chạy thật.
- **Mã thoát:** 0 thành công, 1 lỗi, 2 lệnh chưa làm (`AppError::NotImplemented { command, task }` in `Chưa làm: lệnh <x> thuộc task <mã>`).
- **Lỗi API:** server luôn trả `{ "error": "<mã>", "message": "<mô tả>" }`; `api_client` chuyển thành `ApiError::Api { status, code: ApiErrorCode, message }`. Mã mới chưa có biến thể thì rơi vào `ApiErrorCode::Other`.
- **JSON:** REST `/agent/v1` dùng camelCase (`#[serde(rename_all = "camelCase")]`); payload session ingest theo schema v1 snake_case.
- **Token:** chỉ nằm trong Credential Manager (`tl_platform::CredentialStore`, service `teamlens`, account = server URL). Không ghi vào `config.toml`, không in ra log (`Debug` của kiểu chứa token phải che).
- **Config/state:** `%LOCALAPPDATA%\teamlens\` (`config.toml`, `state.db`; `state.db` nằm cạnh `config.toml` nên theo `TL_DATA_DIR`), lấy qua `Platform::data_dir()`.
- **Test:** lệnh nhận `&AppContext` và `&mut dyn Write` để test thay được: `MemoryCredentialStore` thay Credential Manager, config trong `tempfile`, `poll_unit` 1 ms, mock server bằng `wiremock`. Test không bao giờ đụng Credential Manager thật hay mở trình duyệt.
- **Màu:** lệnh chỉ ghi chữ thường; `main` bọc stdout bằng `style::Painter` và tô dòng `Lỗi:`/`Gợi ý:` trên stderr bằng `style::write_line` (`crates/teamlens/src/style.rs`) để tô màu theo dạng dòng: khung `══`/`──`, nhãn `Nhãn:`, lệnh trong dấu backtick (tô màu, bỏ dấu backtick), dòng `Đã ...`, câu hỏi chờ nhập, `Lỗi:`/`Gợi ý:`. Dòng JSON giữ nguyên. Màu tắt khi không phải terminal hoặc có `NO_COLOR`; test ghi vào buffer nên luôn là chữ thường.
- **Chữ hiển thị:** xem mục "Chữ trên UI" bên dưới.
- Comment và thông báo tiếng Việt; tên biến, hàm, file tiếng Anh.

## Chữ trên UI

Theo [stop-describing-ui](https://github.com/artouc/stop-describing-ui) và [unslop-ui](https://github.com/felipebasurto/unslop-ui): in ra việc người dùng cần biết hoặc cần làm, không giải thích lệnh. Mỗi chuỗi mới, hỏi lần lượt:

1. Kể lại việc nội bộ (hàng đợi, heartbeat, Task Scheduler, state.db) hay lặp lại điều lệnh vừa nói? Xóa.
2. Mỗi ý một dòng ngắn. Không dùng `->`, `→`, `|`, `!` hay `:` nối hai ý; dạng nhãn `Trạng thái: Đang chạy` vẫn được.
3. Bước tiếp theo là một lệnh trong backtick (``Tiếp tục: `tl resume` ``), không mô tả cách làm bằng lời.
4. Luôn giữ: lỗi kèm `Gợi ý:` cần làm gì; hệ quả không hoàn tác được; dữ liệu nào rời máy và khi nào không gửi (đồng ý, tạm dừng, repo ngoài project).
5. Từ đời thường, trùng tên với dashboard (xem "Chữ trên UI" trong `apps/web/AGENTS.md`).
