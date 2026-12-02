//! `tl mcp` — cầu nối MCP stdio cho agent (M6.4); `tl mcp install`, `tl mcp uninstall` — thêm, gỡ
//! TeamLens trong cấu hình agent trên máy.
//!
//! Cầu nối dùng device token có sẵn từ `tl join` (Credential Manager), nên không cần cấu hình thêm.
//! Logic cầu nối ở [`crate::mcp`], phần sửa cấu hình agent ở [`crate::mcp::install`].

use std::io::Write;

use clap::{Args, Subcommand};

use crate::api_client::ApiClient;
use crate::context::AppContext;
use crate::error::AppError;
use crate::mcp::install::{self, AgentDirs, Launch, TerminalChooser, CLIENTS};

#[derive(Debug, Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct McpArgs {
    #[command(subcommand)]
    pub command: Option<McpCommand>,
}

#[derive(Debug, Subcommand)]
pub enum McpCommand {
    /// Cài TeamLens vào agent trên máy
    Install(InstallArgs),
    /// Gỡ TeamLens khỏi agent trên máy
    Uninstall,
}

#[derive(Debug, Args)]
pub struct InstallArgs {
    /// Chỉ cài vào agent này, không hỏi: claude-code, codex, claude-desktop, cursor, copilot-cli,
    /// vscode, kilo-code, hermes
    #[arg(long = "agent", value_name = "AGENT")]
    pub agents: Vec<String>,
}

/// `make_ctx` chỉ được gọi cho cầu nối: `install`/`uninstall` không cần thư mục dữ liệu.
pub async fn run(
    make_ctx: impl FnOnce() -> Result<AppContext, AppError>,
    args: McpArgs,
    out: &mut dyn Write,
) -> Result<(), AppError> {
    match args.command {
        Some(McpCommand::Install(a)) => {
            let launch = launch()?;
            let interactive = install::interactive();
            install_with(&agent_dirs()?, &launch, &a, interactive, out)
        }
        Some(McpCommand::Uninstall) => uninstall_with(&agent_dirs()?, out),
        None => {
            use std::io::IsTerminal;
            let stdin_is_terminal = std::io::stdin().is_terminal();
            run_bridge(&make_ctx()?, stdin_is_terminal, out, &mut std::io::stderr()).await
        }
    }
}

/// Hai dòng nhắc khi người dùng gõ `tl mcp` trong terminal.
pub fn print_bridge_hint(err: &mut dyn Write) {
    let _ = writeln!(err, "`tl mcp` để agent chạy, không gõ tay.");
    let _ = writeln!(err, "Cài vào agent: `tl mcp install`.");
}

fn agent_dirs() -> Result<AgentDirs, AppError> {
    AgentDirs::from_env().ok_or_else(|| {
        AppError::user(
            "Không tìm thấy thư mục người dùng.",
            "Kiểm tra biến USERPROFILE rồi chạy lại.",
        )
    })
}

fn launch() -> Result<Launch, AppError> {
    Launch::current().map_err(|e| {
        AppError::user(
            format!("Không tìm thấy tl.exe ({e})."),
            "Cài lại tl rồi chạy lại `tl mcp install`.",
        )
    })
}

/// `tl mcp install` với thư mục agent cho trước. Có `--agent` thì cài luôn; không có thì hỏi khi
/// `interactive`, không thì báo lỗi kèm cách chọn.
pub fn install_with(
    dirs: &AgentDirs,
    launch: &Launch,
    args: &InstallArgs,
    interactive: bool,
    out: &mut dyn Write,
) -> Result<(), AppError> {
    if args.agents.is_empty() {
        if !interactive {
            return Err(AppError::user(
                "Chưa chọn agent.",
                "Chạy `tl mcp install --agent claude-code` (hoặc codex, claude-desktop, cursor).",
            ));
        }
        install::offer(dirs, launch, Some(&mut TerminalChooser), out);
        return Ok(());
    }
    let mut chosen = Vec::new();
    for id in &args.agents {
        let client = install::client_by_id(id).ok_or_else(|| {
            let ids: Vec<&str> = CLIENTS.iter().map(|c| c.id).collect();
            AppError::user(
                format!("Không có agent \"{id}\"."),
                format!("Chọn một trong: {}.", ids.join(", ")),
            )
        })?;
        if !chosen.iter().any(|c: &&install::Client| c.id == client.id) {
            chosen.push(client);
        }
    }
    install::install_many(&chosen, dirs, launch, out);
    Ok(())
}

/// `tl mcp uninstall` với thư mục agent cho trước.
pub fn uninstall_with(dirs: &AgentDirs, out: &mut dyn Write) -> Result<(), AppError> {
    let results = install::uninstall_all(dirs);
    if results.is_empty() {
        let _ = writeln!(out, "Chưa cài TeamLens vào agent nào.");
    }
    for (c, o) in &results {
        let _ = writeln!(out, "{}: {}", c.label, o.text());
    }
    Ok(())
}

/// Cầu nối stdio. Người gõ tay (`stdin_is_terminal`) thì in nhắc ra `err` (stdout chỉ dành cho
/// giao thức) rồi thoát, không đọc stdin.
pub async fn run_bridge(
    ctx: &AppContext,
    stdin_is_terminal: bool,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> Result<(), AppError> {
    if stdin_is_terminal {
        print_bridge_hint(err);
        return Ok(());
    }
    let config = ctx.load_config()?;
    let not_joined = || {
        AppError::user(
            "Máy này chưa tham gia TeamLens.",
            "Chạy `tl join <link mời>` trước.",
        )
    };
    let server_url = config.server_url.ok_or_else(not_joined)?;
    let token = ctx
        .credentials
        .get_token(&server_url)?
        .ok_or_else(not_joined)?;
    let client = ApiClient::new(&server_url, Some(token))?;
    let stdin = tokio::io::BufReader::new(tokio::io::stdin());
    run_with(&client, stdin, out).await
}

/// Chạy cầu nối với client và nguồn đọc cho trước (test dùng bộ đệm thay stdin).
pub async fn run_with<R: tokio::io::AsyncBufRead + Unpin>(
    client: &ApiClient,
    input: R,
    out: &mut dyn Write,
) -> Result<(), AppError> {
    crate::mcp::serve(client, input, out).await.map_err(|e| {
        AppError::user(
            format!("Lỗi đọc hoặc ghi stdio của MCP: {e}"),
            "Thử chạy lại agent; nếu vẫn lỗi, chạy `tl status` để kiểm tra.",
        )
    })
}
