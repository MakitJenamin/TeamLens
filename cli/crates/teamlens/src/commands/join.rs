//! `tl join <link mời>` (tên gọi khác: `tl login <link mời>`) — lệnh duy nhất thành viên
//! cần chạy (SPEC 4.3, 7.1).
//!
//! 1. Tách địa chỉ server và mã mời từ link `https://<server>/i/<mã>`.
//! 2. `GET /agent/v1/invites/{code}` → màn hình đồng ý trong terminal: server, project,
//!    repo sẽ thu thập, văn bản đồng ý; hỏi tên hiển thị, hỏi backfill (Enter: có). Trả lời xong là đồng ý.
//!    Từ chối thì thoát, không gọi `join`, không lưu gì.
//! 3. `POST /agent/v1/join` (kèm Bearer nếu máy đã có token còn hiệu lực cho server đó).
//!    `409 consent_outdated` → xem trước lại và hỏi lại.
//! 4. Lưu token (chỉ khi server trả token mới) vào Credential Manager, lưu server và bản
//!    đồng ý vào config.
//!
//! 5. Đăng ký `tl daemon` chạy nền khi đăng nhập Windows (Task Scheduler, M3.8) và chạy ngay.
//!    Việc này nằm ở [`run`], không ở [`run_with`], để test không đụng Task Scheduler thật.
//!    Đăng ký lỗi thì chỉ cảnh báo: người dùng vẫn đã tham gia và dùng được `tl sync`.
//! 6. Cài TeamLens MCP vào agent trên máy: danh sách đánh dấu, agent tìm thấy được chọn sẵn
//!    ([`crate::mcp::install::offer`]). Cũng nằm ở [`run`]; không phải terminal thì chỉ in gợi ý
//!    `tl mcp install`.
//!
//! Link kết nối máy `https://<server>/d/<mã>` ([`connect_device`]) đi cùng các bước 5–6 nhưng gắn
//! máy vào tài khoản có sẵn của link: không hỏi tên, xem trước bằng `GET /agent/v1/device-links/{code}`,
//! gửi `POST /agent/v1/device-links/redeem`, ghi đồng ý cho mọi project của tài khoản. Máy đang có
//! token của tài khoản khác thì hỏi chuyển; có thì đăng xuất tài khoản cũ rồi mới gửi.

use std::io::{BufRead, Write};
use std::path::Path;
use std::time::SystemTime;

use chrono::{DateTime, Local, Utc};
use clap::Args;
use tl_adapters::Adapter;
use tl_platform::Platform;

use crate::api_client::{
    ApiClient, ApiError, ApiErrorCode, ConsentText, DeviceLinkPreview, InvitePreview, JoinConsent,
    JoinRequest, JoinResult, RedeemDeviceLinkRequest,
};
use crate::config::normalize_server_url;
use crate::consent::{self, ProjectConsent};
use crate::context::{AppContext, DATA_DIR_ENV};
use crate::error::AppError;
use crate::sync::Sources;

/// Số lần tối đa xem lại văn bản đồng ý khi server báo `consent_outdated`.
const MAX_CONSENT_ATTEMPTS: u32 = 3;
/// Độ dài tối đa của tên hiển thị (contract: `maxLength: 100`).
const MAX_NAME_CHARS: usize = 100;
/// Số lần hỏi lại tên khi nhập sai.
const MAX_NAME_PROMPTS: u32 = 3;

#[derive(Debug, Args)]
pub struct JoinArgs {
    /// Link mời (https://teamlens.congty.com/i/<mã>) hoặc link kết nối máy (.../d/<mã>)
    pub invite_url: Option<String>,

    /// Tên hiển thị trên dashboard
    #[arg(long, value_name = "TÊN")]
    pub name: Option<String>,

    /// Đồng ý luôn, không hỏi xác nhận
    #[arg(long)]
    pub yes: bool,

    /// Gửi cả session cũ trên máy
    #[arg(long, conflicts_with = "no_backfill")]
    pub backfill: bool,

    /// Chỉ gửi session từ bây giờ
    #[arg(long)]
    pub no_backfill: bool,
}

/// Kết quả tham gia, trả ra để test kiểm tra.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JoinOutcome {
    pub server_url: String,
    pub user_id: String,
    pub device_id: String,
    /// Project máy được gửi session: một với link mời, mọi project của tài khoản với link kết nối.
    pub project_slugs: Vec<String>,
    /// `true` khi server cấp token mới (máy mới, `201`).
    pub new_token: bool,
    pub backfill: bool,
    pub text_version: String,
}

/// Loại link `tl join` nhận, suy ra từ đường dẫn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JoinLinkKind {
    /// `/i/<mã>`: link mời nhóm, vào project và có thể tạo user mới.
    Invite,
    /// `/d/<mã>`: link kết nối máy vào một tài khoản có sẵn.
    Device,
}

/// Link đã tách.
#[derive(Clone, PartialEq, Eq)]
pub struct JoinLink {
    pub server_url: String,
    pub code: String,
    pub kind: JoinLinkKind,
}

// Mã là bí mật: không in ra log debug.
impl std::fmt::Debug for JoinLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("JoinLink")
            .field("server_url", &self.server_url)
            .field("code", &"<ẩn>")
            .field("kind", &self.kind)
            .finish()
    }
}

/// Tách `https://<server>[/đường-dẫn]/{i,d}/<mã>[/][?...][#...]` thành địa chỉ server, mã và loại.
pub fn parse_join_link(input: &str) -> Result<JoinLink, AppError> {
    let invalid = || {
        AppError::user(
            format!("Link mời không đúng định dạng: \"{}\"", input.trim()),
            "Chép nguyên link leader gửi, dạng https://<server>/i/<mã>, rồi chạy `tl join <link>`.",
        )
    };
    let trimmed = input.trim();
    let without_extra = trimmed
        .split(['?', '#'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('/');
    let (prefix, code) = without_extra.rsplit_once('/').ok_or_else(invalid)?;
    let (base, kind) = if let Some(base) = prefix.strip_suffix("/i") {
        (base, JoinLinkKind::Invite)
    } else if let Some(base) = prefix.strip_suffix("/d") {
        (base, JoinLinkKind::Device)
    } else {
        return Err(invalid());
    };
    let valid_code = (10..=100).contains(&code.len())
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !valid_code {
        return Err(invalid());
    }
    let server_url = normalize_server_url(base).map_err(|_| invalid())?;
    Ok(JoinLink {
        server_url,
        code: code.to_owned(),
        kind,
    })
}

pub async fn run(ctx: &AppContext, args: JoinArgs, out: &mut dyn Write) -> Result<(), AppError> {
    let sources = Sources::from_env();
    let stdin = std::io::stdin();
    let mut input = stdin.lock();
    run_with(ctx, args, &sources.adapter_refs(), &mut input, out).await?;
    drop(input);
    setup_background(out);
    setup_mcp(out);
    Ok(())
}

/// Bước cuối: cài TeamLens MCP vào agent trên máy (danh sách đánh dấu). Không phải terminal thì chỉ
/// in gợi ý `tl mcp install`. Lỗi không làm `join` thất bại.
fn setup_mcp(out: &mut dyn Write) {
    use crate::mcp::install::{self, AgentDirs, Launch, TerminalChooser};
    let (Some(dirs), Ok(launch)) = (AgentDirs::from_env(), Launch::current()) else {
        say(out, install::INSTALL_HINT);
        return;
    };
    let _ = writeln!(out);
    let mut chooser = TerminalChooser;
    let chooser: Option<&mut dyn install::Chooser> = if install::interactive() {
        Some(&mut chooser)
    } else {
        None
    };
    install::offer(&dirs, &launch, chooser, out);
}

/// Kết quả đăng ký chạy nền sau khi tham gia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackgroundSetup {
    /// Đã đăng ký và khởi động daemon ngay.
    Started,
    /// Đã đăng ký nhưng chưa khởi động ngay được (sẽ chạy ở lần đăng nhập sau).
    Registered,
    /// Không đăng ký được.
    Failed,
}

/// Đăng ký daemon chạy nền cho `tl.exe` đang chạy. Dùng thư mục dữ liệu riêng (`TL_DATA_DIR`)
/// thì bỏ qua: task chạy với thư mục dữ liệu mặc định nên sẽ không khớp.
fn setup_background(out: &mut dyn Write) {
    if std::env::var_os(DATA_DIR_ENV).is_some_and(|v| !v.is_empty()) {
        say(out, "Không đăng ký chạy nền vì đang dùng TL_DATA_DIR.");
        say(out, "Chạy tay: `tl daemon`.");
        return;
    }
    match std::env::current_exe() {
        Ok(exe) => {
            register_background(tl_platform::current().as_ref(), &exe, out);
        }
        Err(e) => {
            say(
                out,
                &format!("Chưa đăng ký chạy nền vì không tìm thấy tl.exe ({e})."),
            );
            say(out, "Gửi tay: `tl sync`.");
        }
    }
}

/// Đăng ký rồi khởi động daemon nền; không bao giờ làm lệnh `join` thất bại.
pub fn register_background(
    platform: &dyn Platform,
    exe: &Path,
    out: &mut dyn Write,
) -> BackgroundSetup {
    if let Err(e) = platform.register_autostart(exe) {
        tracing::debug!(error = ?e, "đăng ký chạy nền thất bại");
        say(out, &format!("Chưa đăng ký được chạy nền ({e})."));
        say(out, "Gửi tay: `tl sync`.");
        return BackgroundSetup::Failed;
    }
    match platform.start_autostart() {
        Ok(()) => {
            say(out, "Đã bật chạy nền.");
            say(out, "tl tự chạy mỗi khi bạn đăng nhập Windows.");
            BackgroundSetup::Started
        }
        Err(e) => {
            tracing::debug!(error = ?e, "chưa khởi động ngay được daemon nền");
            say(
                out,
                &format!("Đã bật chạy nền nhưng chưa khởi động được ({e})."),
            );
            say(out, "Chạy ngay: `tl daemon`, hoặc đăng nhập lại Windows.");
            BackgroundSetup::Registered
        }
    }
}

/// Như [`run`] nhưng nhận adapter (để đếm session cũ) và nguồn nhập (để test).
pub async fn run_with(
    ctx: &AppContext,
    args: JoinArgs,
    adapters: &[&dyn Adapter],
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<JoinOutcome, AppError> {
    let Some(url) = args.invite_url.as_deref() else {
        return Err(AppError::user(
            "Thiếu link mời.",
            "Chạy `tl join https://<server>/i/<mã>` với link leader gửi.",
        ));
    };
    let link = parse_join_link(url)?;
    match link.kind {
        JoinLinkKind::Invite => join_invite(ctx, args, link, adapters, input, out).await,
        JoinLinkKind::Device => connect_device(ctx, args, link, adapters, input, out).await,
    }
}

/// `tl join <link mời>`: vào project của link, máy mới thì tạo user member.
async fn join_invite(
    ctx: &AppContext,
    args: JoinArgs,
    link: JoinLink,
    adapters: &[&dyn Adapter],
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<JoinOutcome, AppError> {
    let server_url = link.server_url.clone();
    let public = ApiClient::new(&server_url, None)?;

    // Máy đã tham gia server này: dùng lại token nếu còn hiệu lực (server chỉ thêm project).
    let existing = existing_account(ctx, &server_url).await?;

    let mut name: Option<String> = existing.as_ref().map(|e| e.name.clone());
    let mut backfill: Option<bool> = if args.backfill {
        Some(true)
    } else if args.no_backfill {
        Some(false)
    } else {
        None
    };

    let mut attempt = 0;
    // Người dùng đã trả lời ít nhất một câu hỏi (tên hoặc backfill) chưa.
    let mut answered = false;
    let (preview, result) = loop {
        attempt += 1;
        let preview = public
            .preview_invite(&link.code)
            .await
            .map_err(invite_error)?;
        show_preview(out, &preview);

        if let Some(e) = &existing {
            say(
                out,
                &format!("Máy này đã tham gia {server_url} với tên \"{}\".", e.name),
            );
        }
        let chosen_name = match &name {
            Some(n) => n.clone(),
            None => {
                let n = match args.name.as_deref() {
                    Some(n) => validate_name(n)?,
                    None => {
                        answered = true;
                        ask_name(input, out)?
                    }
                };
                name = Some(n.clone());
                n
            }
        };
        let chosen_backfill = match backfill {
            Some(b) => b,
            None => {
                answered |= local_history(adapters).0 > 0;
                let b = ask_backfill(input, out, adapters, true)?;
                backfill = Some(b);
                b
            }
        };
        // Trả lời câu hỏi tên/backfill là đồng ý. Không có câu nào để trả lời, hoặc văn bản
        // đổi giữa chừng, thì hỏi xác nhận để luôn có một thao tác đồng ý của người dùng.
        let question = if attempt > 1 {
            Some("Đồng ý bản mới? (Enter: có, no: hủy): ")
        } else if !answered {
            Some("Tham gia? (Enter: có, no: hủy): ")
        } else {
            None
        };
        if let Some(q) = question.filter(|_| !args.yes) {
            if !ask_accept(input, out, q)? {
                return Err(AppError::user(
                    "Đã hủy tham gia. Không gửi gì.",
                    "Tham gia lại: `tl join <link mời>`.",
                ));
            }
        }

        let body = JoinRequest {
            code: link.code.clone(),
            name: chosen_name,
            device_name: super::device_name(),
            os: super::OS_NAME.to_owned(),
            cli_version: crate::CLI_VERSION.to_owned(),
            consent: JoinConsent {
                text_version: preview.consent.version.clone(),
                backfill: chosen_backfill,
            },
        };
        let client = match &existing {
            Some(e) => ApiClient::new(&server_url, Some(e.token.clone()))?,
            None => public.clone(),
        };
        match client.join(&body).await {
            Ok(result) => break (preview, result),
            Err(e) if e.code() == Some(&ApiErrorCode::ConsentOutdated) => {
                if attempt >= MAX_CONSENT_ATTEMPTS {
                    return Err(AppError::user(
                        "Văn bản đồng ý trên server liên tục thay đổi.",
                        "Đợi vài phút rồi chạy lại `tl join <link mời>`.",
                    ));
                }
                say(out, "\nVăn bản đồng ý vừa thay đổi.");
            }
            Err(e) => return Err(invite_error(e)),
        }
    };

    let new_token = match (&result.access_token, &existing) {
        (Some(token), _) => {
            ctx.credentials.set_token(&server_url, token)?;
            true
        }
        (None, Some(_)) => false,
        (None, None) => {
            return Err(AppError::Api(ApiError::InvalidResponse {
                status: 200,
                detail: "server không trả token cho máy mới".into(),
            }))
        }
    };

    let backfill = backfill.unwrap_or(false);
    let mut config = ctx.load_config()?;
    config.server_url = Some(server_url.clone());
    consent::record(
        &mut config,
        &server_url,
        ProjectConsent {
            project_id: result.project.id.clone(),
            project_slug: result.project.slug.clone(),
            project_name: result.project.name.clone(),
            text_version: preview.consent.version.clone(),
            backfill,
            accepted_at: Utc::now(),
        },
    );
    ctx.save_config(&config)?;

    print_done(
        out,
        &server_url,
        &result,
        name.as_deref().unwrap_or(""),
        backfill,
    );

    Ok(JoinOutcome {
        server_url,
        user_id: result.user_id,
        device_id: result.device_id,
        project_slugs: vec![result.project.slug],
        new_token,
        backfill,
        text_version: preview.consent.version,
    })
}

/// Tài khoản của máy so với tài khoản của link kết nối.
enum Machine {
    /// Chưa có token còn hiệu lực cho server này.
    New,
    /// Token đang có thuộc đúng tài khoản của link: gửi kèm, server chỉ ghi bản đồng ý.
    Same(Existing),
    /// Token thuộc tài khoản khác, người dùng đã chọn chuyển: đăng xuất ngay trước khi gửi.
    Switch(Existing),
}

/// `tl join <link kết nối>`: gắn máy vào tài khoản có sẵn của link. Không hỏi tên.
async fn connect_device(
    ctx: &AppContext,
    args: JoinArgs,
    link: JoinLink,
    adapters: &[&dyn Adapter],
    input: &mut dyn BufRead,
    out: &mut dyn Write,
) -> Result<JoinOutcome, AppError> {
    if args.name.is_some() {
        return Err(AppError::user(
            "Link kết nối dùng tên tài khoản có sẵn.",
            "Bỏ `--name` rồi chạy lại `tl join <link>`.",
        ));
    }
    let cancelled = || {
        AppError::user(
            "Đã hủy kết nối. Không gửi gì.",
            "Kết nối lại: `tl join <link>`.",
        )
    };
    let server_url = link.server_url.clone();
    let public = ApiClient::new(&server_url, None)?;
    let mut existing = existing_account(ctx, &server_url).await?;

    let mut backfill: Option<bool> = if args.backfill {
        Some(true)
    } else if args.no_backfill {
        Some(false)
    } else {
        None
    };
    let mut machine: Option<Machine> = None;
    let mut switched = false;
    let mut attempt = 0;
    // Người dùng đã trả lời ít nhất một câu hỏi (chuyển tài khoản hoặc backfill) chưa.
    let mut answered = false;
    let (preview, result) = loop {
        attempt += 1;
        let preview = public
            .preview_device_link(&link.code)
            .await
            .map_err(device_link_error)?;
        show_device_preview(out, &preview);

        if machine.is_none() {
            machine = Some(match existing.take() {
                None => Machine::New,
                Some(e) if e.user_id == preview.account.id => Machine::Same(e),
                Some(e) => {
                    if !args.yes {
                        answered = true;
                        let question = format!(
                            "Máy đang dùng tài khoản \"{}\". Chuyển sang \"{}\"? (Enter: có, no: hủy): ",
                            e.name, preview.account.name
                        );
                        if !ask_accept(input, out, &question)? {
                            return Err(cancelled());
                        }
                    }
                    Machine::Switch(e)
                }
            });
        }
        let chosen_backfill = match backfill {
            Some(b) => b,
            None => {
                answered |= local_history(adapters).0 > 0;
                let b = ask_backfill(input, out, adapters, true)?;
                backfill = Some(b);
                b
            }
        };
        let question = if attempt > 1 {
            Some("Đồng ý bản mới? (Enter: có, no: hủy): ")
        } else if !answered {
            Some("Kết nối? (Enter: có, no: hủy): ")
        } else {
            None
        };
        if let Some(q) = question.filter(|_| !args.yes) {
            if !ask_accept(input, out, q)? {
                return Err(cancelled());
            }
        }

        if let Some(Machine::Switch(old)) = &machine {
            sign_out(ctx, &server_url, &old.token, out).await?;
            machine = Some(Machine::New);
            switched = true;
        }
        let body = RedeemDeviceLinkRequest {
            code: link.code.clone(),
            device_name: super::device_name(),
            os: super::OS_NAME.to_owned(),
            cli_version: crate::CLI_VERSION.to_owned(),
            consent: JoinConsent {
                text_version: preview.consent.version.clone(),
                backfill: chosen_backfill,
            },
        };
        let client = match &machine {
            Some(Machine::Same(e)) => ApiClient::new(&server_url, Some(e.token.clone()))?,
            _ => public.clone(),
        };
        match client.redeem_device_link(&body).await {
            Ok(result) => break (preview, result),
            Err(e) if e.code() == Some(&ApiErrorCode::ConsentOutdated) => {
                if attempt >= MAX_CONSENT_ATTEMPTS {
                    return Err(AppError::user(
                        "Văn bản đồng ý trên server liên tục thay đổi.",
                        "Đợi vài phút rồi chạy lại `tl join <link>`.",
                    ));
                }
                say(out, "\nVăn bản đồng ý vừa thay đổi.");
            }
            Err(e) => return Err(device_link_error(e)),
        }
    };

    let new_token = match (&result.access_token, &machine) {
        (Some(token), _) => {
            ctx.credentials.set_token(&server_url, token)?;
            true
        }
        (None, Some(Machine::Same(_))) => false,
        (None, _) => {
            return Err(AppError::Api(ApiError::InvalidResponse {
                status: 200,
                detail: "server không trả token cho máy mới".into(),
            }))
        }
    };

    let backfill = backfill.unwrap_or(false);
    let mut config = ctx.load_config()?;
    if switched {
        // Bản đồng ý cũ thuộc tài khoản vừa đăng xuất.
        config.consent = None;
    }
    config.server_url = Some(server_url.clone());
    for project in &result.projects {
        consent::record(
            &mut config,
            &server_url,
            ProjectConsent {
                project_id: project.id.clone(),
                project_slug: project.slug.clone(),
                project_name: project.name.clone(),
                text_version: preview.consent.version.clone(),
                backfill,
                accepted_at: Utc::now(),
            },
        );
    }
    ctx.save_config(&config)?;

    let _ = writeln!(out);
    if new_token {
        say(out, &format!("Đã kết nối máy này vào \"{}\".", result.name));
    } else {
        say(out, &format!("Máy này đã kết nối \"{}\" rồi.", result.name));
    }
    if result.projects.is_empty() {
        say(out, "Chưa có project nào.");
    } else {
        say(
            out,
            if backfill {
                "Sẽ gửi cả session cũ thuộc các repo của project."
            } else {
                "Chỉ gửi session từ bây giờ."
            },
        );
        say(out, "Gửi ngay: `tl sync`.");
    }
    say(out, "Mở dashboard: `tl open`.");

    Ok(JoinOutcome {
        server_url,
        user_id: result.user_id,
        device_id: result.device_id,
        project_slugs: result.projects.into_iter().map(|p| p.slug).collect(),
        new_token,
        backfill,
        text_version: preview.consent.version,
    })
}

/// Đăng xuất tài khoản cũ trước khi chuyển: báo server thu hồi token rồi xóa khỏi Credential
/// Manager. Server không nhận được thì vẫn xóa trên máy, như `tl logout`.
async fn sign_out(
    ctx: &AppContext,
    server_url: &str,
    token: &str,
    out: &mut dyn Write,
) -> Result<(), AppError> {
    let client = ApiClient::new(server_url, Some(token.to_owned()))?;
    if let Err(e) = client.logout().await {
        tracing::debug!(error = ?e, "báo logout tài khoản cũ thất bại");
        say(out, &format!("Cảnh báo: chưa báo được server ({e})."));
        say(
            out,
            "Thu hồi máy này ở tài khoản cũ trên dashboard nếu cần.",
        );
    }
    ctx.credentials.delete_token(server_url)?;
    Ok(())
}

/// Tài khoản đã có trên máy cho server này.
struct Existing {
    token: String,
    user_id: String,
    name: String,
}

/// Token đã lưu cho server và còn hiệu lực (`whoami` thành công). Token bị thu hồi thì
/// coi như máy mới; lỗi khác (mạng...) thì dừng để không tạo user trùng.
async fn existing_account(
    ctx: &AppContext,
    server_url: &str,
) -> Result<Option<Existing>, AppError> {
    let Some(token) = ctx.credentials.get_token(server_url)? else {
        return Ok(None);
    };
    let client = ApiClient::new(server_url, Some(token.clone()))?;
    match client.whoami().await {
        Ok(me) => Ok(Some(Existing {
            token,
            user_id: me.user.id,
            name: me.user.name,
        })),
        Err(e)
            if matches!(
                e.code(),
                Some(ApiErrorCode::InvalidToken | ApiErrorCode::Unauthenticated)
            ) || matches!(e, ApiError::Api { status: 401, .. }) =>
        {
            tracing::debug!("token cũ không còn hiệu lực, tham gia như máy mới");
            Ok(None)
        }
        Err(e) => Err(AppError::Api(e)),
    }
}

/// Lỗi của hai endpoint mời → thông báo tiếng Việt kèm gợi ý.
fn invite_error(e: ApiError) -> AppError {
    let new_link = "Xin leader một link mời mới rồi chạy lại `tl join <link mới>`.";
    let Some(code) = e.code() else {
        return AppError::Api(e);
    };
    match code {
        ApiErrorCode::InviteNotFound | ApiErrorCode::NotFound => {
            AppError::user("Không tìm thấy link mời này.", new_link)
        }
        ApiErrorCode::InviteExpired => AppError::user("Link mời đã hết hạn.", new_link),
        ApiErrorCode::InviteUsedUp => AppError::user("Link mời đã hết lượt dùng.", new_link),
        ApiErrorCode::InviteRevoked => AppError::user("Link mời đã bị leader thu hồi.", new_link),
        ApiErrorCode::RateLimited => AppError::user(
            "Server đang giới hạn số lần thử từ máy này.",
            "Đợi vài phút rồi chạy lại `tl join <link mời>`.",
        ),
        ApiErrorCode::Other(_) if matches!(e, ApiError::Api { status: 410, .. }) => {
            AppError::user("Link mời không còn dùng được.", new_link)
        }
        _ => AppError::Api(e),
    }
}

/// Lỗi của hai endpoint link kết nối → thông báo tiếng Việt kèm gợi ý.
fn device_link_error(e: ApiError) -> AppError {
    let new_link = "Tạo link mới ở trang Của tôi > Thêm máy.";
    let Some(code) = e.code() else {
        return AppError::Api(e);
    };
    match code {
        ApiErrorCode::DeviceLinkNotFound | ApiErrorCode::NotFound => {
            AppError::user("Không tìm thấy link kết nối.", new_link)
        }
        ApiErrorCode::DeviceLinkUsed => AppError::user("Link kết nối đã dùng rồi.", new_link),
        ApiErrorCode::DeviceLinkExpired => AppError::user("Link kết nối đã hết hạn.", new_link),
        // Lưới an toàn: CLI đã đăng xuất tài khoản cũ trước khi gửi, chỉ gặp khi máy đổi token giữa chừng.
        ApiErrorCode::DeviceHasOtherAccount => AppError::user(
            "Máy này đang dùng tài khoản khác.",
            "Chạy lại `tl join <link>` và chọn chuyển tài khoản.",
        ),
        ApiErrorCode::RateLimited => AppError::user(
            "Server đang giới hạn số lần thử từ máy này.",
            "Đợi vài phút rồi chạy lại `tl join <link>`.",
        ),
        ApiErrorCode::Other(_) if matches!(e, ApiError::Api { status: 410, .. }) => {
            AppError::user("Link kết nối không còn dùng được.", new_link)
        }
        _ => AppError::Api(e),
    }
}

fn show_device_preview(out: &mut dyn Write, p: &DeviceLinkPreview) {
    let _ = writeln!(out);
    let _ = writeln!(out, "══ Kết nối máy ══");
    let _ = writeln!(out, "Server:     {}", p.server_url);
    let _ = writeln!(out, "Tài khoản:  {} ({})", p.account.name, p.account.role);
    let _ = writeln!(out, "Hết hạn:    {}", format_time(&p.expires_at));
    let _ = writeln!(out);
    let _ = writeln!(out, "Repo được gửi:");
    if p.projects.is_empty() {
        let _ = writeln!(out, "  (chưa có project nào)");
    }
    for project in &p.projects {
        let _ = writeln!(out, "  {} ({})", project.name, project.slug);
        if project.repo_patterns.is_empty() {
            let _ = writeln!(out, "    (chưa có repo nào)");
        }
        for pattern in &project.repo_patterns {
            let _ = writeln!(out, "    - {pattern}");
        }
    }
    let _ = writeln!(out);
    show_consent(out, &p.consent);
}

/// Văn bản đồng ý, dùng chung cho link mời và link kết nối.
fn show_consent(out: &mut dyn Write, consent: &ConsentText) {
    let _ = writeln!(out, "── Văn bản đồng ý (phiên bản {}) ──", consent.version);
    for line in consent.text.lines() {
        let _ = writeln!(out, "{}", line.trim_end());
    }
    let _ = writeln!(out, "──");
    let _ = writeln!(out);
    let _ = out.flush();
}

fn show_preview(out: &mut dyn Write, p: &InvitePreview) {
    let _ = writeln!(out);
    let _ = writeln!(out, "══ Tham gia TeamLens ══");
    let _ = writeln!(out, "Server:   {}", p.server_url);
    let _ = writeln!(out, "Project:  {} ({})", p.project.name, p.project.slug);
    let _ = writeln!(out, "Hết hạn:  {}", format_time(&p.expires_at));
    let _ = writeln!(out);
    let _ = writeln!(out, "Repo được gửi:");
    if p.repo_patterns.is_empty() {
        let _ = writeln!(out, "  (chưa có repo nào)");
    }
    for pattern in &p.repo_patterns {
        let _ = writeln!(out, "  - {pattern}");
    }
    let _ = writeln!(out);
    show_consent(out, &p.consent);
}

/// Đổi chuỗi thời gian RFC 3339 sang giờ máy cho dễ đọc; không parse được thì giữ nguyên.
pub(super) fn format_time(s: &str) -> String {
    DateTime::parse_from_rfc3339(s)
        .map(|t| t.with_timezone(&Local).format("%d/%m/%Y %H:%M").to_string())
        .unwrap_or_else(|_| s.to_owned())
}

/// Tên user Windows (gợi ý tên hiển thị).
fn default_display_name() -> Option<String> {
    ["USERNAME", "USER"]
        .iter()
        .filter_map(|k| std::env::var(k).ok())
        .map(|v| v.trim().to_owned())
        .find(|v| !v.is_empty())
}

fn validate_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::user(
            "Tên hiển thị phải có từ 1 tới 100 ký tự.",
            "Nhập lại tên, ví dụ `--name \"Nguyễn Văn A\"`.",
        ));
    }
    Ok(name.to_owned())
}

/// Đọc một dòng; hết input (EOF) → `None`.
pub(super) fn read_line(input: &mut dyn BufRead) -> Result<Option<String>, AppError> {
    let mut line = String::new();
    match input.read_line(&mut line) {
        Ok(0) => Ok(None),
        Ok(_) => Ok(Some(line.trim().to_owned())),
        Err(e) => Err(AppError::user(
            format!("Không đọc được câu trả lời từ bàn phím: {e}"),
            NO_INPUT_HINT,
        )),
    }
}

/// Gợi ý khi không đọc được câu trả lời (dùng chung cho `tl join` và `tl consent`).
const NO_INPUT_HINT: &str =
    "Chạy lại trong cửa sổ terminal, hoặc trả lời bằng cờ `--name`, `--yes`, `--backfill`, `--no-backfill`.";

pub(super) fn no_input() -> AppError {
    AppError::user("Không đọc được câu trả lời từ bàn phím.", NO_INPUT_HINT)
}

fn ask_name(input: &mut dyn BufRead, out: &mut dyn Write) -> Result<String, AppError> {
    let suggestion = default_display_name();
    for _ in 0..MAX_NAME_PROMPTS {
        match &suggestion {
            Some(s) => prompt(out, &format!("Tên hiển thị (Enter để dùng \"{s}\"): ")),
            None => prompt(out, "Tên hiển thị: "),
        }
        let answer = read_line(input)?.ok_or_else(no_input)?;
        let raw = if answer.is_empty() {
            suggestion.clone().unwrap_or_default()
        } else {
            answer
        };
        match validate_name(&raw) {
            Ok(name) => return Ok(name),
            Err(e) => say(out, &e.to_string()),
        }
    }
    Err(AppError::user(
        "Tên hiển thị không hợp lệ.",
        "Chạy lại `tl join <link mời>` hoặc dùng `--name \"Tên của bạn\"`.",
    ))
}

/// Session cũ trên máy: số file log và khoảng ngày (theo thời điểm sửa file). Chỉ đọc
/// danh sách file, không đọc nội dung.
fn local_history(adapters: &[&dyn Adapter]) -> (usize, Option<(SystemTime, SystemTime)>) {
    let mut count = 0;
    let mut range: Option<(SystemTime, SystemTime)> = None;
    for adapter in adapters {
        for file in adapter.discover() {
            count += 1;
            if let Some(m) = file.modified {
                range = Some(match range {
                    None => (m, m),
                    Some((lo, hi)) => (lo.min(m), hi.max(m)),
                });
            }
        }
    }
    (count, range)
}

pub(super) fn ask_backfill(
    input: &mut dyn BufRead,
    out: &mut dyn Write,
    adapters: &[&dyn Adapter],
    default_yes: bool,
) -> Result<bool, AppError> {
    let (count, range) = local_history(adapters);
    if count == 0 {
        return Ok(false);
    }
    let day = |t: SystemTime| DateTime::<Local>::from(t).format("%d/%m/%Y").to_string();
    let span = range
        .map(|(lo, hi)| format!(", từ {} tới {}", day(lo), day(hi)))
        .unwrap_or_default();
    say(
        out,
        &format!("Máy này có {count} file session cũ{span}, tính cả repo ngoài project."),
    );
    if default_yes {
        prompt(
            out,
            "Gửi cả session cũ thuộc các repo trên? (Enter: có, no: không): ",
        );
    } else {
        prompt(
            out,
            "Gửi cả session cũ thuộc các repo trên? (c: có, Enter: không): ",
        );
    }
    let answer = read_line(input)?.ok_or_else(no_input)?;
    Ok(match answer.to_lowercase().as_str() {
        "c" | "có" | "co" | "y" | "yes" => true,
        "" => default_yes,
        // Gõ gì khác thì coi là không, cho an toàn.
        _ => false,
    })
}

/// Hỏi xác nhận tham gia, Enter là đồng ý. Hết input thì lỗi, không coi là đồng ý.
fn ask_accept(
    input: &mut dyn BufRead,
    out: &mut dyn Write,
    question: &str,
) -> Result<bool, AppError> {
    prompt(out, question);
    let answer = read_line(input)?.ok_or_else(no_input)?;
    Ok(matches!(
        answer.to_lowercase().as_str(),
        "" | "c" | "có" | "co" | "y" | "yes"
    ))
}

/// Hỏi một câu và chỉ coi là đồng ý khi người dùng gõ đúng `yes` (không phân biệt hoa thường).
pub(super) fn ask_confirmation(
    input: &mut dyn BufRead,
    out: &mut dyn Write,
    question: &str,
) -> Result<bool, AppError> {
    prompt(out, question);
    Ok(read_line(input)?.is_some_and(|a| a.eq_ignore_ascii_case("yes")))
}

fn print_done(
    out: &mut dyn Write,
    server_url: &str,
    result: &JoinResult,
    name: &str,
    backfill: bool,
) {
    let _ = writeln!(out);
    let _ = writeln!(
        out,
        "Đã tham gia project {} trên {server_url} với tên \"{name}\".",
        result.project.name
    );
    let _ = writeln!(
        out,
        "{}",
        if backfill {
            "Sẽ gửi cả session cũ thuộc các repo của project."
        } else {
            "Chỉ gửi session từ bây giờ."
        }
    );
    let _ = writeln!(out, "Gửi ngay: `tl sync`.");
    let _ = writeln!(out, "Mở dashboard: `tl open`.");
    let _ = out.flush();
}

pub(super) fn prompt(out: &mut dyn Write, text: &str) {
    let _ = write!(out, "{text}");
    let _ = out.flush();
}

pub(super) fn say(out: &mut dyn Write, line: &str) {
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tach_link_moi() {
        let l = parse_join_link(" https://tl.congty.com/i/AbcDEF_123-xyz ").unwrap();
        assert_eq!(l.server_url, "https://tl.congty.com");
        assert_eq!(l.code, "AbcDEF_123-xyz");
        assert_eq!(l.kind, JoinLinkKind::Invite);

        let l = parse_join_link("http://localhost:3121/i/AbcDEF_123-xyz/?utm=1#x").unwrap();
        assert_eq!(l.server_url, "http://localhost:3121");
        assert_eq!(l.code, "AbcDEF_123-xyz");

        // Server đặt dưới đường dẫn con.
        let l = parse_join_link("https://congty.com/teamlens/i/AbcDEF_123-xyz").unwrap();
        assert_eq!(l.server_url, "https://congty.com/teamlens");
    }

    #[test]
    fn tach_link_ket_noi_may() {
        let l = parse_join_link("https://tl.congty.com/d/AbcDEF_123-xyz/?x=1").unwrap();
        assert_eq!(l.server_url, "https://tl.congty.com");
        assert_eq!(l.code, "AbcDEF_123-xyz");
        assert_eq!(l.kind, JoinLinkKind::Device);

        // Đường dẫn con tên `d` hoặc `i` không làm lẫn loại link.
        let l = parse_join_link("https://congty.com/d/i/AbcDEF_123-xyz").unwrap();
        assert_eq!(l.server_url, "https://congty.com/d");
        assert_eq!(l.kind, JoinLinkKind::Invite);
    }

    #[test]
    fn link_sai_dinh_dang() {
        for bad in [
            "",
            "tl.congty.com/i/AbcDEF_123-xyz",
            "https://tl.congty.com/AbcDEF_123-xyz",
            "https://tl.congty.com/i/ngan",
            "https://tl.congty.com/i/co dau cach",
            "https://tl.congty.com/i/AbcDEF_123/xyz",
            "https:///i/AbcDEF_123-xyz",
            "https://tl.congty.com/x/AbcDEF_123-xyz",
            "https://tl.congty.com/d/ngan",
        ] {
            let e = parse_join_link(bad).unwrap_err();
            assert!(e.to_string().contains("Link mời"), "{bad}: {e}");
            assert!(e.hint().unwrap().contains("/i/"));
        }
    }

    #[test]
    fn debug_khong_lo_ma() {
        for url in [
            "https://tl.congty.com/i/AbcDEF_123-xyz",
            "https://tl.congty.com/d/AbcDEF_123-xyz",
        ] {
            let l = parse_join_link(url).unwrap();
            assert!(!format!("{l:?}").contains("AbcDEF"));
        }
    }

    /// Platform giả: ghi lại lời gọi, trả lỗi theo cấu hình.
    #[derive(Default)]
    struct FakePlatform {
        fail_register: bool,
        fail_start: bool,
        calls: std::sync::Mutex<Vec<String>>,
    }

    impl Platform for FakePlatform {
        fn data_dir(&self) -> Result<std::path::PathBuf, tl_platform::PlatformError> {
            unreachable!("join không dùng thư mục dữ liệu của platform")
        }
        fn credential_store(&self) -> Box<dyn tl_platform::CredentialStore> {
            unreachable!("join không dùng credential store của platform")
        }
        fn acquire_single_instance(
            &self,
            _name: &str,
        ) -> Result<Option<tl_platform::InstanceGuard>, tl_platform::PlatformError> {
            unreachable!("join không giữ mutex")
        }
        fn register_autostart(&self, exe: &Path) -> Result<(), tl_platform::PlatformError> {
            self.calls
                .lock()
                .unwrap()
                .push(format!("register {}", exe.display()));
            if self.fail_register {
                return Err(tl_platform::PlatformError::Os("bị chặn".into()));
            }
            Ok(())
        }
        fn unregister_autostart(&self) -> Result<(), tl_platform::PlatformError> {
            unreachable!("join không gỡ task")
        }
        fn autostart_registered(&self) -> Result<bool, tl_platform::PlatformError> {
            unreachable!("join không hỏi trạng thái task")
        }
        fn start_autostart(&self) -> Result<(), tl_platform::PlatformError> {
            self.calls.lock().unwrap().push("start".into());
            if self.fail_start {
                return Err(tl_platform::PlatformError::Os("không chạy được".into()));
            }
            Ok(())
        }
    }

    #[test]
    fn dang_ky_chay_nen_thanh_cong_thi_khoi_dong_ngay() {
        let platform = FakePlatform::default();
        let mut out = Vec::new();
        let outcome = register_background(&platform, Path::new(r"C:\tl\tl.exe"), &mut out);
        assert_eq!(outcome, BackgroundSetup::Started);
        assert_eq!(
            *platform.calls.lock().unwrap(),
            vec![r"register C:\tl\tl.exe".to_owned(), "start".to_owned()]
        );
        let printed = String::from_utf8(out).unwrap();
        assert!(printed.contains("Đã bật chạy nền."), "{printed}");
        assert!(
            printed.contains("mỗi khi bạn đăng nhập Windows"),
            "{printed}"
        );
    }

    #[test]
    fn dang_ky_duoc_nhung_chua_khoi_dong_duoc_thi_bao_chay_o_lan_dang_nhap_sau() {
        let platform = FakePlatform {
            fail_start: true,
            ..Default::default()
        };
        let mut out = Vec::new();
        let outcome = register_background(&platform, Path::new("tl.exe"), &mut out);
        assert_eq!(outcome, BackgroundSetup::Registered);
        let printed = String::from_utf8(out).unwrap();
        assert!(printed.contains("chưa khởi động được"), "{printed}");
        assert!(printed.contains("đăng nhập lại Windows"), "{printed}");
    }

    #[test]
    fn dang_ky_loi_thi_chi_canh_bao_va_khong_khoi_dong() {
        let platform = FakePlatform {
            fail_register: true,
            ..Default::default()
        };
        let mut out = Vec::new();
        let outcome = register_background(&platform, Path::new("tl.exe"), &mut out);
        assert_eq!(outcome, BackgroundSetup::Failed);
        assert_eq!(*platform.calls.lock().unwrap(), vec!["register tl.exe"]);
        let printed = String::from_utf8(out).unwrap();
        assert!(printed.contains("Chưa đăng ký được chạy nền"), "{printed}");
        assert!(printed.contains("tl sync"), "{printed}");
    }

    #[test]
    fn kiem_tra_ten() {
        assert_eq!(validate_name("  An  ").unwrap(), "An");
        assert!(validate_name("   ").is_err());
        assert!(validate_name(&"a".repeat(101)).is_err());
        assert!(validate_name(&"ă".repeat(100)).is_ok());
    }
}
