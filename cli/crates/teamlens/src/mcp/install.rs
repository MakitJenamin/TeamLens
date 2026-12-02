//! Cài, gỡ server MCP TeamLens trong file cấu hình của các agent trên máy (`tl join`,
//! `tl mcp install`, `tl mcp uninstall`, `tl uninstall`).
//!
//! Mỗi agent hỗ trợ là một dòng trong [`CLIENTS`]: đường dẫn file cấu hình tính từ [`AgentDirs`]
//! (home, `%APPDATA%`; test trỏ vào thư mục tạm) và định dạng của file đó. Chỉ thêm, sửa hoặc xóa
//! đúng mục `teamlens`:
//! - giữ nguyên mọi khóa khác và thứ tự khóa (JSON), comment (TOML của Codex, YAML của Hermes);
//! - chạy lại không đổi file (mục đã đúng thì không ghi);
//! - sao lưu `<file>.teamlens.bak` một lần, trước lần sửa đầu tiên;
//! - đọc file ngay trước khi ghi (`~/.claude.json` bị Claude Code ghi lại liên tục), ghi qua file tạm
//!   rồi đổi tên;
//! - file không đọc được (JSON/TOML/YAML hỏng) thì bỏ qua agent đó, không ghi đè.
//!
//! `command` là đường dẫn tuyệt đối của `tl.exe` đang chạy, vì app desktop không thấy PATH mới cập
//! nhật. Bản cài thật nằm ở `%LOCALAPPDATA%\teamlens\bin\tl.exe`; chạy bằng `cargo run` thì là
//! `target\debug\tl.exe`.

use std::ffi::OsString;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use serde_json::value::RawValue;
use serde_json::{json, Value};

use crate::context::DATA_DIR_ENV;

mod yaml;

/// Tên mục server trong cấu hình agent.
pub const SERVER_NAME: &str = "teamlens";

/// Định dạng file cấu hình.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    /// JSON, mục `<servers_key>.teamlens` có hình `entry`.
    Json {
        servers_key: &'static str,
        entry: JsonEntry,
    },
    /// TOML của Codex, bảng `[mcp_servers.teamlens]`.
    CodexToml,
    /// YAML của Hermes Agent, mục `mcp_servers.teamlens` (sửa theo dòng, xem `yaml.rs`).
    HermesYaml,
}

/// Hình mục `teamlens` trong file JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JsonEntry {
    /// `command` (chuỗi), `args`, `env`. `kind`: giá trị `type`; `all_tools`: thêm
    /// `"tools": ["*"]` khi mục chưa có `tools` (Copilot CLI).
    CommandArgs {
        kind: Option<&'static str>,
        all_tools: bool,
    },
    /// Kiểu OpenCode (Kilo): `"type": "local"`, `command` là mảng `[tl.exe, "mcp"]`, `environment`.
    CommandArray,
}

/// Mục `mcpServers` chỉ có `command`, `args`, `env` (Claude Desktop, Cursor).
const PLAIN: Format = Format::Json {
    servers_key: "mcpServers",
    entry: JsonEntry::CommandArgs {
        kind: None,
        all_tools: false,
    },
};

/// Gốc thư mục để tính đường dẫn cấu hình agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentDirs {
    /// Thư mục home (`%USERPROFILE%`).
    pub home: PathBuf,
    /// `%APPDATA%` (Roaming).
    pub appdata: PathBuf,
    /// `CLAUDE_CONFIG_DIR` nếu có: Claude Code đọc `.claude.json` ở đó thay vì home.
    pub claude_config_dir: Option<PathBuf>,
    /// `CODEX_HOME` nếu có, thay `~/.codex`.
    pub codex_home: Option<PathBuf>,
    /// `COPILOT_HOME` nếu có, thay `~/.copilot`.
    pub copilot_home: Option<PathBuf>,
    /// `HERMES_HOME` nếu có, thay `~/.hermes`.
    pub hermes_home: Option<PathBuf>,
    /// `XDG_CONFIG_HOME` nếu có, thay `~/.config` (Kilo đọc `<thư mục này>/kilo/`).
    pub xdg_config_home: Option<PathBuf>,
    /// `KIRO_HOME` nếu có, thay `~/.kiro`.
    pub kiro_home: Option<PathBuf>,
}

impl AgentDirs {
    /// Thư mục của máy đang chạy, `None` khi không xác định được home.
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| {
            std::env::var_os(k)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        let home = var("USERPROFILE").or_else(|| var("HOME"))?;
        let appdata = var("APPDATA").unwrap_or_else(|| home.join("AppData").join("Roaming"));
        Some(Self {
            home,
            appdata,
            claude_config_dir: var("CLAUDE_CONFIG_DIR"),
            codex_home: var("CODEX_HOME"),
            copilot_home: var("COPILOT_HOME"),
            hermes_home: var("HERMES_HOME"),
            xdg_config_home: var("XDG_CONFIG_HOME"),
            kiro_home: var("KIRO_HOME"),
        })
    }

    /// Home và `%APPDATA%` nằm dưới `root`, không theo biến môi trường nào (test).
    pub fn under(root: &Path) -> Self {
        Self {
            home: root.join("home"),
            appdata: root.join("appdata"),
            claude_config_dir: None,
            codex_home: None,
            copilot_home: None,
            hermes_home: None,
            xdg_config_home: None,
            kiro_home: None,
        }
    }

    /// Thư mục từ biến môi trường nếu có, không thì `~/<default>`.
    fn home_or(&self, var: &Option<PathBuf>, default: &str) -> PathBuf {
        var.clone().unwrap_or_else(|| self.home.join(default))
    }

    fn codex_dir(&self) -> PathBuf {
        self.home_or(&self.codex_home, ".codex")
    }

    fn copilot_dir(&self) -> PathBuf {
        self.home_or(&self.copilot_home, ".copilot")
    }

    fn hermes_dir(&self) -> PathBuf {
        self.home_or(&self.hermes_home, ".hermes")
    }

    fn kiro_dir(&self) -> PathBuf {
        self.home_or(&self.kiro_home, ".kiro")
    }

    fn kilo_dir(&self) -> PathBuf {
        self.home_or(&self.xdg_config_home, ".config").join("kilo")
    }
}

/// Một agent hỗ trợ.
#[derive(Debug)]
pub struct Client {
    /// Mã dùng ở `--agent`.
    pub id: &'static str,
    /// Tên hiện cho người dùng.
    pub label: &'static str,
    pub format: Format,
    config: fn(&AgentDirs) -> PathBuf,
    /// Có một trong các đường dẫn này thì coi là agent có trên máy.
    detect: fn(&AgentDirs) -> Vec<PathBuf>,
}

impl Client {
    pub fn config_path(&self, dirs: &AgentDirs) -> PathBuf {
        (self.config)(dirs)
    }

    pub fn detected(&self, dirs: &AgentDirs) -> bool {
        (self.detect)(dirs).iter().any(|p| p.exists())
    }
}

/// Các agent hỗ trợ. Claude Code CLI và app desktop dùng chung `~/.claude.json`; Codex CLI và app
/// dùng chung `~/.codex/config.toml`; Copilot CLI và Copilot trong VS Code (harness Copilot) dùng
/// chung `~/.copilot/mcp-config.json`; Kilo CLI và extension Kilo Code dùng chung
/// `~/.config/kilo/kilo.json(c)`; Kiro IDE và Kiro CLI dùng chung `~/.kiro/settings/mcp.json`.
/// Nguồn định dạng của từng agent: `cli/AGENTS.md`.
pub const CLIENTS: &[Client] = &[
    Client {
        id: "claude-code",
        label: "Claude Code",
        format: Format::Json {
            servers_key: "mcpServers",
            entry: JsonEntry::CommandArgs {
                kind: Some("stdio"),
                all_tools: false,
            },
        },
        config: |d| match &d.claude_config_dir {
            Some(dir) => dir.join(".claude.json"),
            None => d.home.join(".claude.json"),
        },
        detect: |d| {
            let dir = d
                .claude_config_dir
                .clone()
                .unwrap_or_else(|| d.home.join(".claude"));
            vec![dir.join(".claude.json"), d.home.join(".claude.json"), dir]
        },
    },
    Client {
        id: "codex",
        label: "Codex",
        format: Format::CodexToml,
        config: |d| d.codex_dir().join("config.toml"),
        detect: |d| vec![d.codex_dir()],
    },
    Client {
        id: "claude-desktop",
        label: "Claude Desktop",
        format: PLAIN,
        config: |d| d.appdata.join("Claude").join("claude_desktop_config.json"),
        detect: |d| vec![d.appdata.join("Claude")],
    },
    Client {
        id: "cursor",
        label: "Cursor",
        format: PLAIN,
        config: |d| d.home.join(".cursor").join("mcp.json"),
        detect: |d| vec![d.home.join(".cursor")],
    },
    Client {
        id: "copilot-cli",
        label: "GitHub Copilot CLI",
        format: Format::Json {
            servers_key: "mcpServers",
            entry: JsonEntry::CommandArgs {
                kind: Some("local"),
                all_tools: true,
            },
        },
        config: |d| d.copilot_dir().join("mcp-config.json"),
        detect: |d| vec![d.copilot_dir()],
    },
    Client {
        id: "vscode",
        label: "VS Code",
        format: Format::Json {
            servers_key: "servers",
            entry: JsonEntry::CommandArgs {
                kind: Some("stdio"),
                all_tools: false,
            },
        },
        config: |d| d.appdata.join("Code").join("User").join("mcp.json"),
        detect: |d| vec![d.appdata.join("Code").join("User")],
    },
    Client {
        id: "kilo-code",
        label: "Kilo Code",
        format: Format::Json {
            servers_key: "mcp",
            entry: JsonEntry::CommandArray,
        },
        // Như Kilo tự chọn file để ghi (`globalConfigFile`): `kilo.jsonc` nếu có, rồi `kilo.json`,
        // chưa có file nào thì tạo `kilo.jsonc`.
        config: |d| {
            let json = d.kilo_dir().join("kilo.json");
            if json.exists() && !d.kilo_dir().join("kilo.jsonc").exists() {
                json
            } else {
                d.kilo_dir().join("kilo.jsonc")
            }
        },
        detect: |d| {
            vec![
                d.kilo_dir(),
                d.home.join(".local").join("share").join("kilo"),
                d.appdata
                    .join("Code")
                    .join("User")
                    .join("globalStorage")
                    .join("kilocode.kilo-code"),
            ]
        },
    },
    Client {
        id: "kiro",
        label: "Kiro",
        format: PLAIN,
        config: |d| d.kiro_dir().join("settings").join("mcp.json"),
        detect: |d| vec![d.kiro_dir(), d.appdata.join("Kiro")],
    },
    Client {
        id: "hermes",
        label: "Hermes Agent",
        format: Format::HermesYaml,
        config: |d| d.hermes_dir().join("config.yaml"),
        detect: |d| vec![d.hermes_dir()],
    },
];

/// Tìm agent theo mã `--agent`.
pub fn client_by_id(id: &str) -> Option<&'static Client> {
    CLIENTS
        .iter()
        .find(|c| c.id.eq_ignore_ascii_case(id.trim()))
}

/// Lệnh agent sẽ chạy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    /// Đường dẫn tuyệt đối của `tl.exe`.
    pub command: String,
    /// Biến môi trường thêm cho tiến trình (`TL_DATA_DIR` khi đang dùng thư mục dữ liệu riêng).
    pub env: Vec<(String, String)>,
}

impl Launch {
    /// `tl.exe` đang chạy, kèm `TL_DATA_DIR` nếu biến này đang đặt.
    pub fn current() -> std::io::Result<Self> {
        let exe = std::env::current_exe()?;
        let mut command = exe.to_string_lossy().into_owned();
        if let Some(rest) = command.strip_prefix(r"\\?\") {
            command = rest.to_owned();
        }
        let env = std::env::var(DATA_DIR_ENV)
            .ok()
            .filter(|v| !v.is_empty())
            .map(|v| vec![(DATA_DIR_ENV.to_owned(), v)])
            .unwrap_or_default();
        Ok(Self { command, env })
    }
}

/// Kết quả với một agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Installed,
    Updated,
    Unchanged,
    Removed,
    /// Không có mục `teamlens` (gỡ).
    Absent,
    /// Không làm được; file giữ nguyên.
    Failed(String),
}

impl Outcome {
    /// Chữ hiện sau tên agent.
    pub fn text(&self) -> String {
        match self {
            Outcome::Installed => "đã cài".into(),
            Outcome::Updated => "đã cập nhật".into(),
            Outcome::Unchanged => "đã có sẵn".into(),
            Outcome::Removed => "đã gỡ".into(),
            Outcome::Absent => "không có".into(),
            Outcome::Failed(reason) => format!("chưa làm được ({reason})"),
        }
    }
}

/// Thêm hoặc sửa mục `teamlens` của một agent.
pub fn install(client: &Client, dirs: &AgentDirs, launch: &Launch) -> Outcome {
    let path = client.config_path(dirs);
    edit_file(&path, |text| match client.format {
        Format::Json { servers_key, entry } => json_install(text, servers_key, entry, launch),
        Format::CodexToml => toml_install(text, launch),
        Format::HermesYaml => yaml::install(text, launch),
    })
}

/// Xóa mục `teamlens` của một agent (không có file thì coi như không có mục).
pub fn uninstall(client: &Client, dirs: &AgentDirs) -> Outcome {
    let path = client.config_path(dirs);
    if !path.exists() {
        return Outcome::Absent;
    }
    edit_file(&path, |text| match client.format {
        Format::Json { servers_key, .. } => json_uninstall(text, servers_key),
        Format::CodexToml => toml_uninstall(text),
        Format::HermesYaml => yaml::uninstall(text),
    })
}

/// Gỡ khỏi mọi agent, trả về các agent thật sự có thay đổi hoặc lỗi.
pub fn uninstall_all(dirs: &AgentDirs) -> Vec<(&'static Client, Outcome)> {
    CLIENTS
        .iter()
        .map(|c| (c, uninstall(c, dirs)))
        .filter(|(_, o)| !matches!(o, Outcome::Absent))
        .collect()
}

/// Kết quả sửa nội dung: văn bản mới (hoặc `None` khi không cần ghi) và kết quả.
type Edit = Result<(Option<String>, Outcome), String>;

/// Đọc file (ngay trước khi ghi), sửa, sao lưu một lần rồi ghi qua file tạm.
fn edit_file(path: &Path, change: impl FnOnce(&str) -> Edit) -> Outcome {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let original = match std::fs::read(path) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(text) => Some(text),
            Err(_) => return Outcome::Failed(format!("{name} không đọc được")),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Outcome::Failed(format!("không đọc được {name}: {e}")),
    };
    let text = original.as_deref().unwrap_or("");
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (new_text, outcome) = match change(text) {
        Ok(r) => r,
        Err(why) => return Outcome::Failed(format!("{name} {why}")),
    };
    let Some(new_text) = new_text else {
        return outcome;
    };
    if original.is_some() {
        if let Err(e) = backup_once(path) {
            return Outcome::Failed(format!("không sao lưu được {name}: {e}"));
        }
    }
    match write_atomic(path, &new_text) {
        Ok(()) => outcome,
        Err(e) => Outcome::Failed(format!("không ghi được {name}: {e}")),
    }
}

/// Đường dẫn bản sao lưu của `path`.
pub fn backup_path(path: &Path) -> PathBuf {
    let mut name: OsString = path.as_os_str().to_owned();
    name.push(".teamlens.bak");
    PathBuf::from(name)
}

fn backup_once(path: &Path) -> std::io::Result<()> {
    let bak = backup_path(path);
    if bak.exists() {
        return Ok(());
    }
    std::fs::copy(path, bak).map(|_| ())
}

fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir)?;
    let mut tmp = tempfile::Builder::new()
        .prefix(".teamlens-")
        .suffix(".tmp")
        .tempfile_in(dir)?;
    tmp.write_all(text.as_bytes())?;
    tmp.as_file().sync_all()?;
    // Agent có thể đang giữ file trong tích tắc: thử lại vài lần.
    let mut tmp = Some(tmp);
    let mut last = None;
    for _ in 0..5 {
        match tmp.take().map(|t| t.persist(path)) {
            Some(Ok(_)) | None => return Ok(()),
            Some(Err(e)) => {
                last = Some(e.error);
                tmp = Some(e.file);
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::other("đổi tên thất bại")))
}

/// Mục `teamlens` mới từ mục cũ (giữ trường người dùng tự thêm và thứ tự khóa): đặt lệnh chạy theo
/// `shape` và `TL_DATA_DIR` trong `env` (`environment` với Kilo) theo `launch`.
fn json_entry(
    old: Option<IndexMap<String, Value>>,
    shape: JsonEntry,
    launch: &Launch,
) -> IndexMap<String, Value> {
    let mut entry = old.unwrap_or_default();
    let env_key = match shape {
        JsonEntry::CommandArgs { kind, .. } => {
            if let Some(kind) = kind {
                entry.insert("type".into(), json!(kind));
            }
            entry.insert("command".into(), json!(launch.command));
            entry.insert("args".into(), json!(["mcp"]));
            "env"
        }
        JsonEntry::CommandArray => {
            entry.insert("type".into(), json!("local"));
            entry.insert("command".into(), json!([launch.command, "mcp"]));
            "environment"
        }
    };
    let mut env: IndexMap<String, Value> = entry
        .get(env_key)
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    env.shift_remove(DATA_DIR_ENV);
    for (k, v) in &launch.env {
        env.insert(k.clone(), json!(v));
    }
    if env.is_empty() {
        entry.shift_remove(env_key);
    } else {
        entry.insert(env_key.into(), json!(env));
    }
    if let JsonEntry::CommandArgs {
        all_tools: true, ..
    } = shape
    {
        entry.entry("tools".into()).or_insert_with(|| json!(["*"]));
    }
    entry
}

/// Nút JSON khi ghi lại: giữ nguyên văn (`Raw`) hoặc object đã sửa (giữ thứ tự khóa).
#[derive(serde::Serialize)]
#[serde(untagged)]
enum Node {
    Raw(Box<RawValue>),
    Object(IndexMap<String, Node>),
}

type RawObject = IndexMap<String, Box<RawValue>>;

fn parse_raw_object(text: &str) -> Result<RawObject, String> {
    if text.trim().is_empty() {
        return Ok(RawObject::new());
    }
    serde_json::from_str::<RawObject>(text).map_err(|_| "lỗi cú pháp JSON".into())
}

/// Tách object server ở khóa `key` (nếu có) khỏi phần còn lại của file.
fn split_servers(root: &RawObject, key: &str) -> Result<Option<RawObject>, String> {
    match root.get(key) {
        None => Ok(None),
        Some(raw) => serde_json::from_str::<RawObject>(raw.get())
            .map(Some)
            .map_err(|_| format!("có {key} không phải object")),
    }
}

/// Ghi lại file: mọi khóa giữ nguyên văn và thứ tự, chỉ khóa `key` dựng lại từ `servers`.
fn render_json(
    original: &str,
    root: RawObject,
    key: &str,
    servers: RawObject,
) -> Result<String, String> {
    let object =
        |s: RawObject| Node::Object(s.into_iter().map(|(k, v)| (k, Node::Raw(v))).collect());
    let mut servers = Some(servers);
    let mut out: IndexMap<String, Node> = root
        .into_iter()
        .map(|(k, v)| {
            let node = match servers.take_if(|_| k == key) {
                Some(s) => object(s),
                None => Node::Raw(v),
            };
            (k, node)
        })
        .collect();
    if let Some(s) = servers {
        out.insert(key.into(), object(s));
    }
    let mut text = serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?;
    if original.trim().is_empty() || original.ends_with('\n') {
        text.push('\n');
    }
    Ok(text)
}

/// Mục `teamlens` dạng nguyên văn, thụt lề cho đúng độ sâu `<servers_key>.teamlens`.
fn raw_entry(entry: &IndexMap<String, Value>) -> Result<Box<RawValue>, String> {
    let pretty = serde_json::to_string_pretty(entry).map_err(|e| e.to_string())?;
    RawValue::from_string(pretty.replace('\n', "\n    ")).map_err(|e| e.to_string())
}

fn json_install(text: &str, key: &str, shape: JsonEntry, launch: &Launch) -> Edit {
    let root = parse_raw_object(text)?;
    let mut servers = split_servers(&root, key)?.unwrap_or_default();
    let old: Option<IndexMap<String, Value>> = match servers.get(SERVER_NAME) {
        None => None,
        Some(raw) => Some(
            serde_json::from_str(raw.get())
                .map_err(|_| format!("có {key}.teamlens không phải object"))?,
        ),
    };
    let outcome = if old.is_some() {
        Outcome::Updated
    } else {
        Outcome::Installed
    };
    let entry = json_entry(old.clone(), shape, launch);
    if old.as_ref() == Some(&entry) {
        return Ok((None, Outcome::Unchanged));
    }
    servers.insert(SERVER_NAME.into(), raw_entry(&entry)?);
    Ok((Some(render_json(text, root, key, servers)?), outcome))
}

fn json_uninstall(text: &str, key: &str) -> Edit {
    let root = parse_raw_object(text)?;
    let Some(mut servers) = split_servers(&root, key)? else {
        return Ok((None, Outcome::Absent));
    };
    if servers.shift_remove(SERVER_NAME).is_none() {
        return Ok((None, Outcome::Absent));
    }
    Ok((
        Some(render_json(text, root, key, servers)?),
        Outcome::Removed,
    ))
}

fn parse_toml(text: &str) -> Result<toml_edit::DocumentMut, String> {
    text.parse::<toml_edit::DocumentMut>()
        .map_err(|_| "lỗi cú pháp TOML".into())
}

fn toml_install(text: &str, launch: &Launch) -> Edit {
    use toml_edit::{value, Array, Item, Table};

    // Bảng mới cách dòng trước một dòng trống (trừ khi file rỗng).
    let new_table = || {
        let mut t = Table::new();
        if !text.trim().is_empty() {
            t.decor_mut().set_prefix("\n");
        }
        Item::Table(t)
    };

    let mut doc = parse_toml(text)?;
    let servers = doc
        .entry("mcp_servers")
        .or_insert_with(|| {
            let mut t = Table::new();
            t.set_implicit(true);
            Item::Table(t)
        })
        .as_table_like_mut()
        .ok_or("có mcp_servers không phải bảng")?;
    let existed = servers.contains_key(SERVER_NAME);
    let entry = servers
        .entry(SERVER_NAME)
        .or_insert_with(new_table)
        .as_table_like_mut()
        .ok_or("có mcp_servers.teamlens không phải bảng")?;

    let data_dir = launch
        .env
        .iter()
        .find(|(k, _)| k == DATA_DIR_ENV)
        .map(|(_, v)| v.as_str());
    let same = entry.get("command").and_then(|v| v.as_str()) == Some(launch.command.as_str())
        && entry
            .get("args")
            .and_then(|v| v.as_array())
            .is_some_and(|a| a.len() == 1 && a.get(0).and_then(|v| v.as_str()) == Some("mcp"))
        && entry
            .get("env")
            .and_then(|e| e.get(DATA_DIR_ENV))
            .and_then(|v| v.as_str())
            == data_dir;
    if existed && same {
        return Ok((None, Outcome::Unchanged));
    }
    entry.insert("command", value(launch.command.as_str()));
    let mut args = Array::new();
    args.push("mcp");
    entry.insert("args", value(args));
    match data_dir {
        Some(dir) => {
            let env = entry
                .entry("env")
                .or_insert_with(new_table)
                .as_table_like_mut()
                .ok_or("có mcp_servers.teamlens.env không phải bảng")?;
            env.insert(DATA_DIR_ENV, value(dir));
        }
        None => {
            let now_empty = entry
                .get_mut("env")
                .and_then(|e| e.as_table_like_mut())
                .map(|env| {
                    env.remove(DATA_DIR_ENV);
                    env.is_empty()
                });
            if now_empty == Some(true) {
                entry.remove("env");
            }
        }
    }
    let outcome = if existed {
        Outcome::Updated
    } else {
        Outcome::Installed
    };
    Ok((Some(doc.to_string()), outcome))
}

fn toml_uninstall(text: &str) -> Edit {
    let mut doc = parse_toml(text)?;
    let removed = doc
        .get_mut("mcp_servers")
        .and_then(|i| i.as_table_like_mut())
        .and_then(|t| t.remove(SERVER_NAME))
        .is_some();
    if !removed {
        return Ok((None, Outcome::Absent));
    }
    Ok((Some(doc.to_string()), Outcome::Removed))
}

/// Chọn agent cần cài. `detected[i]` ứng với `CLIENTS[i]`; trả về chỉ số đã chọn, `None` khi hủy.
pub trait Chooser {
    fn choose(&mut self, detected: &[bool]) -> Option<Vec<usize>>;
}

/// Danh sách đánh dấu trong terminal (dialoguer). Chỉ dùng khi stdin và stdout là terminal.
pub struct TerminalChooser;

impl Chooser for TerminalChooser {
    fn choose(&mut self, detected: &[bool]) -> Option<Vec<usize>> {
        let items: Vec<String> = CLIENTS
            .iter()
            .zip(detected)
            .map(|(c, &found)| {
                if found {
                    c.label.to_owned()
                } else {
                    format!("{} (không thấy trên máy)", c.label)
                }
            })
            .collect();
        dialoguer::MultiSelect::new()
            .with_prompt("Cài TeamLens vào agent nào? (Space chọn, Enter cài)")
            .items(&items)
            .defaults(detected)
            .report(false)
            .interact_opt()
            .ok()
            .flatten()
    }
}

/// `true` khi có thể hiện danh sách chọn (stdin và stdout đều là terminal).
pub fn interactive() -> bool {
    use std::io::IsTerminal;
    std::io::stdin().is_terminal() && std::io::stdout().is_terminal()
}

/// Dòng gợi ý khi không hỏi được.
pub const INSTALL_HINT: &str = "Cài TeamLens vào agent: `tl mcp install`.";

/// Hỏi rồi cài vào các agent được chọn; `chooser = None` (không phải terminal) thì chỉ in gợi ý.
/// In một dòng cho mỗi agent, trả về kết quả.
pub fn offer(
    dirs: &AgentDirs,
    launch: &Launch,
    chooser: Option<&mut dyn Chooser>,
    out: &mut dyn std::io::Write,
) -> Vec<(&'static Client, Outcome)> {
    let Some(chooser) = chooser else {
        let _ = writeln!(out, "{INSTALL_HINT}");
        return Vec::new();
    };
    let detected: Vec<bool> = CLIENTS.iter().map(|c| c.detected(dirs)).collect();
    let picked = chooser.choose(&detected).unwrap_or_default();
    if picked.is_empty() {
        let _ = writeln!(out, "Chưa cài vào agent nào. Cài sau: `tl mcp install`.");
        return Vec::new();
    }
    let chosen: Vec<&'static Client> = picked.iter().filter_map(|&i| CLIENTS.get(i)).collect();
    install_many(&chosen, dirs, launch, out)
}

/// Cài vào các agent cho trước, in một dòng cho mỗi agent.
pub fn install_many(
    clients: &[&'static Client],
    dirs: &AgentDirs,
    launch: &Launch,
    out: &mut dyn std::io::Write,
) -> Vec<(&'static Client, Outcome)> {
    let results: Vec<_> = clients
        .iter()
        .map(|&c| (c, install(c, dirs, launch)))
        .collect();
    for (c, o) in &results {
        let _ = writeln!(out, "{}: {}", c.label, o.text());
    }
    if results
        .iter()
        .any(|(_, o)| matches!(o, Outcome::Installed | Outcome::Updated))
    {
        let _ = writeln!(out, "Mở lại agent để dùng TeamLens.");
    }
    let _ = out.flush();
    results
}
