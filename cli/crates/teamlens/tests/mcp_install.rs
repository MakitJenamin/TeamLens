//! Test `tl mcp install`/`uninstall` và bước cài MCP của `tl join`: chỉ dùng thư mục tạm
//! ([`AgentDirs::under`]), không đụng cấu hình agent thật.

use std::path::Path;

use teamlens::commands::mcp::{install_with, uninstall_with, InstallArgs};
use teamlens::mcp::install::{
    self, backup_path, client_by_id, AgentDirs, Chooser, Launch, Outcome, CLIENTS,
};
use tempfile::TempDir;

const EXE: &str = r"C:\Users\an\AppData\Local\teamlens\bin\tl.exe";

fn launch() -> Launch {
    Launch {
        command: EXE.into(),
        env: Vec::new(),
    }
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap()
}

fn client(id: &str) -> &'static install::Client {
    client_by_id(id).unwrap()
}

const CLAUDE_JSON: &str = r#"{
  "numStartups": 12,
  "zebra": true,
  "mcpServers": {
    "codegraph": {
      "type": "stdio",
      "command": "codegraph",
      "args": [
        "serve",
        "--mcp"
      ],
      "alwaysLoad": true
    }
  },
  "projects": {
    "C:/b": {},
    "C:/a": { "allowedTools": [] }
  }
}
"#;

#[test]
fn claude_code_them_teamlens_giu_nguyen_moi_thu_khac() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("claude-code").config_path(&dirs);
    write(&path, CLAUDE_JSON);

    let outcome = install::install(client("claude-code"), &dirs, &launch());
    assert_eq!(outcome, Outcome::Installed);

    let text = read(&path);
    // Thứ tự khóa và nội dung khác giữ nguyên văn.
    let keys: Vec<usize> = ["numStartups", "zebra", "mcpServers", "projects"]
        .iter()
        .map(|k| text.find(&format!("\"{k}\"")).unwrap())
        .collect();
    assert!(keys.windows(2).all(|w| w[0] < w[1]), "{text}");
    assert!(text.contains(r#""C:/b": {},"#));
    assert!(text.contains(r#""C:/a": { "allowedTools": [] }"#));
    assert!(text.contains(
        r#"    "codegraph": {
      "type": "stdio",
      "command": "codegraph","#
    ));

    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        v["mcpServers"]["teamlens"],
        serde_json::json!({ "type": "stdio", "command": EXE, "args": ["mcp"] })
    );
    assert_eq!(v["mcpServers"]["codegraph"]["alwaysLoad"], true);
    // Sao lưu bản gốc.
    assert_eq!(read(&backup_path(&path)), CLAUDE_JSON);
}

#[test]
fn chay_lai_khong_doi_file_va_chi_sao_luu_mot_lan() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("claude-code").config_path(&dirs);
    write(&path, CLAUDE_JSON);

    install::install(client("claude-code"), &dirs, &launch());
    let first = read(&path);
    assert_eq!(
        install::install(client("claude-code"), &dirs, &launch()),
        Outcome::Unchanged
    );
    assert_eq!(read(&path), first);

    // Đường dẫn tl.exe cũ thì sửa lại; bản sao lưu vẫn là bản gốc.
    let moved = Launch {
        command: r"D:\tl\tl.exe".into(),
        env: Vec::new(),
    };
    assert_eq!(
        install::install(client("claude-code"), &dirs, &moved),
        Outcome::Updated
    );
    let v: serde_json::Value = serde_json::from_str(&read(&path)).unwrap();
    assert_eq!(v["mcpServers"]["teamlens"]["command"], r"D:\tl\tl.exe");
    assert_eq!(read(&backup_path(&path)), CLAUDE_JSON);
}

#[test]
fn json_hong_thi_bo_qua_khong_ghi() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("cursor").config_path(&dirs);
    let broken = "{ \"mcpServers\": { \"x\": ";
    write(&path, broken);

    let outcome = install::install(client("cursor"), &dirs, &launch());
    assert!(
        matches!(&outcome, Outcome::Failed(why) if why.contains("JSON")),
        "{outcome:?}"
    );
    assert_eq!(read(&path), broken);
    assert!(!backup_path(&path).exists());
}

#[test]
fn chua_co_file_thi_tao_moi_kem_env_khi_dung_tl_data_dir() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let with_env = Launch {
        command: EXE.into(),
        env: vec![("TL_DATA_DIR".into(), r"C:\tmp\tl".into())],
    };
    assert_eq!(
        install::install(client("claude-desktop"), &dirs, &with_env),
        Outcome::Installed
    );
    let path = dirs
        .appdata
        .join("Claude")
        .join("claude_desktop_config.json");
    let v: serde_json::Value = serde_json::from_str(&read(&path)).unwrap();
    assert_eq!(
        v,
        serde_json::json!({ "mcpServers": { "teamlens": {
            "command": EXE, "args": ["mcp"], "env": { "TL_DATA_DIR": r"C:\tmp\tl" }
        } } })
    );
    assert!(!backup_path(&path).exists(), "không có bản gốc để sao lưu");
}

const CODEX_TOML: &str = r#"# cấu hình của tôi
model = "gpt-5"

[mcp_servers.node_repl]
command = 'C:\node\node_repl.exe' # giữ comment này
args = []

[mcp_servers.node_repl.env]
A = "1"

[features]
js_repl = false
"#;

#[test]
fn codex_toml_giu_comment_va_go_tra_lai_nguyen_ban() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("codex").config_path(&dirs);
    write(&path, CODEX_TOML);

    assert_eq!(
        install::install(client("codex"), &dirs, &launch()),
        Outcome::Installed
    );
    let text = read(&path);
    // Bảng mới nằm cạnh các server khác; phần còn lại giữ nguyên văn, kể cả comment.
    assert_eq!(
        text.replace(
            &format!(
                "[mcp_servers.teamlens]
command = '{EXE}'
args = [\"mcp\"]

"
            ),
            ""
        ),
        CODEX_TOML,
        "{text}"
    );
    let doc: toml::Table = text.parse().unwrap();
    let entry = &doc["mcp_servers"]["teamlens"];
    assert_eq!(entry["command"].as_str(), Some(EXE));
    assert_eq!(entry["args"].as_array().unwrap().len(), 1);
    assert_eq!(
        doc["mcp_servers"]["node_repl"]["env"]["A"].as_str(),
        Some("1")
    );

    assert_eq!(
        install::install(client("codex"), &dirs, &launch()),
        Outcome::Unchanged
    );
    assert_eq!(read(&path), text);

    assert_eq!(install::uninstall(client("codex"), &dirs), Outcome::Removed);
    assert_eq!(read(&path), CODEX_TOML);
}

#[test]
fn toml_hong_thi_bo_qua_khong_ghi() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("codex").config_path(&dirs);
    write(&path, "[mcp_servers\n");
    let outcome = install::install(client("codex"), &dirs, &launch());
    assert!(
        matches!(&outcome, Outcome::Failed(why) if why.contains("TOML")),
        "{outcome:?}"
    );
    assert_eq!(read(&path), "[mcp_servers\n");
}

#[test]
fn go_chi_xoa_teamlens() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("claude-code").config_path(&dirs);
    write(&path, CLAUDE_JSON);
    install::install(client("claude-code"), &dirs, &launch());
    install::install(client("cursor"), &dirs, &launch());

    let mut out = Vec::new();
    uninstall_with(&dirs, &mut out).unwrap();
    let out = String::from_utf8(out).unwrap();
    assert!(out.contains("Claude Code: đã gỡ"), "{out}");
    assert!(out.contains("Cursor: đã gỡ"), "{out}");
    assert!(!out.contains("Codex"), "agent không có thì không in: {out}");

    assert_eq!(read(&path), CLAUDE_JSON);
    let cursor: serde_json::Value =
        serde_json::from_str(&read(&client("cursor").config_path(&dirs))).unwrap();
    assert_eq!(cursor, serde_json::json!({ "mcpServers": {} }));

    // Gỡ lần nữa: không còn gì.
    let mut out = Vec::new();
    uninstall_with(&dirs, &mut out).unwrap();
    assert_eq!(
        String::from_utf8(out).unwrap().trim(),
        "Chưa cài TeamLens vào agent nào."
    );
}

#[test]
fn nhan_ra_agent_co_tren_may() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let found = || -> Vec<&str> {
        CLIENTS
            .iter()
            .filter(|c| c.detected(&dirs))
            .map(|c| c.id)
            .collect()
    };
    assert!(found().is_empty());
    std::fs::create_dir_all(dirs.home.join(".codex")).unwrap();
    std::fs::create_dir_all(dirs.appdata.join("Claude")).unwrap();
    assert_eq!(found(), vec!["codex", "claude-desktop"]);
    write(&dirs.home.join(".claude.json"), "{}");
    std::fs::create_dir_all(dirs.home.join(".cursor")).unwrap();
    assert_eq!(
        found(),
        vec!["claude-code", "codex", "claude-desktop", "cursor"]
    );
    std::fs::create_dir_all(dirs.home.join(".copilot")).unwrap();
    std::fs::create_dir_all(dirs.appdata.join("Code").join("User")).unwrap();
    std::fs::create_dir_all(dirs.home.join(".hermes")).unwrap();
    assert_eq!(found().len(), 7);
    // Kilo: thư mục ~/.config/kilo, hoặc extension Kilo Code trong VS Code.
    std::fs::create_dir_all(
        dirs.appdata
            .join("Code")
            .join("User")
            .join("globalStorage")
            .join("kilocode.kilo-code"),
    )
    .unwrap();
    assert_eq!(found().len(), CLIENTS.len() - 1);
    // Kiro: ~/.kiro (IDE và CLI cùng tạo).
    std::fs::create_dir_all(dirs.home.join(".kiro")).unwrap();
    assert_eq!(found().len(), CLIENTS.len());
}

#[test]
fn join_khong_phai_terminal_chi_in_goi_y_khong_ghi_gi() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    std::fs::create_dir_all(dirs.home.join(".codex")).unwrap();
    let mut out = Vec::new();
    let results = install::offer(&dirs, &launch(), None, &mut out);
    assert!(results.is_empty());
    assert_eq!(
        String::from_utf8(out).unwrap().trim(),
        "Cài TeamLens vào agent: `tl mcp install`."
    );
    assert!(!client("codex").config_path(&dirs).exists());
}

/// Chọn giả: ghi lại các agent được chọn sẵn, trả về lựa chọn cho trước.
struct Pick {
    seen: Vec<bool>,
    answer: Option<Vec<usize>>,
}

impl Chooser for Pick {
    fn choose(&mut self, detected: &[bool]) -> Option<Vec<usize>> {
        self.seen = detected.to_vec();
        self.answer.clone()
    }
}

#[test]
fn danh_sach_chon_san_agent_tim_thay_va_cai_dung_agent_duoc_chon() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    std::fs::create_dir_all(dirs.home.join(".codex")).unwrap();
    std::fs::create_dir_all(dirs.home.join(".cursor")).unwrap();
    let mut pick = Pick {
        seen: Vec::new(),
        answer: Some(vec![1]),
    };
    let mut out = Vec::new();
    let results = install::offer(&dirs, &launch(), Some(&mut pick), &mut out);
    assert_eq!(
        pick.seen,
        vec![false, true, false, true, false, false, false, false, false]
    );
    assert_eq!(results.len(), 1);
    let out = String::from_utf8(out).unwrap();
    assert_eq!(out, "Codex: đã cài\nMở lại agent để dùng TeamLens.\n");
    assert!(client("codex").config_path(&dirs).exists());
    assert!(!client("cursor").config_path(&dirs).exists());

    // Hủy (Esc) hoặc không chọn gì: không ghi, nhắc lệnh cài sau.
    let mut pick = Pick {
        seen: Vec::new(),
        answer: None,
    };
    let mut out = Vec::new();
    assert!(install::offer(&dirs, &launch(), Some(&mut pick), &mut out).is_empty());
    assert!(String::from_utf8(out).unwrap().contains("`tl mcp install`"));
    assert!(!client("cursor").config_path(&dirs).exists());
}

#[test]
fn mcp_install_theo_agent_va_bao_loi_khi_sai() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let args = |ids: &[&str]| InstallArgs {
        agents: ids.iter().map(|s| s.to_string()).collect(),
    };

    let mut out = Vec::new();
    install_with(
        &dirs,
        &launch(),
        &args(&["cursor", "CURSOR"]),
        false,
        &mut out,
    )
    .unwrap();
    assert_eq!(
        String::from_utf8(out).unwrap(),
        "Cursor: đã cài\nMở lại agent để dùng TeamLens.\n"
    );

    let err = install_with(&dirs, &launch(), &args(&["vim"]), false, &mut Vec::new()).unwrap_err();
    assert!(err.to_string().contains("vim"));
    assert!(err.hint().unwrap().contains("claude-code"));

    // Không có --agent và không hỏi được: báo lỗi, không ghi gì.
    let err = install_with(&dirs, &launch(), &args(&[]), false, &mut Vec::new()).unwrap_err();
    assert!(err.hint().unwrap().contains("--agent"));
    assert!(!client("codex").config_path(&dirs).exists());
}

#[test]
fn muc_moi_giu_thu_tu_khoa_va_cap_nhat_giu_truong_nguoi_dung_them() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("claude-code").config_path(&dirs);
    let with_env = Launch {
        command: EXE.into(),
        env: vec![("TL_DATA_DIR".into(), r"C:\tmp\tl".into())],
    };
    install::install(client("claude-code"), &dirs, &with_env);
    let text = read(&path);
    let pos = |k: &str| text.find(&format!("\"{k}\"")).unwrap();
    assert!(
        pos("type") < pos("command") && pos("command") < pos("args") && pos("args") < pos("env")
    );

    // Người dùng thêm trường riêng; cài lại không có TL_DATA_DIR thì bỏ env, giữ trường đó.
    let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
    v["mcpServers"]["teamlens"]["alwaysLoad"] = serde_json::json!(true);
    write(&path, &serde_json::to_string_pretty(&v).unwrap());
    assert_eq!(
        install::install(client("claude-code"), &dirs, &launch()),
        Outcome::Updated
    );
    let v: serde_json::Value = serde_json::from_str(&read(&path)).unwrap();
    assert_eq!(
        v["mcpServers"]["teamlens"],
        serde_json::json!({ "type": "stdio", "command": EXE, "args": ["mcp"], "alwaysLoad": true })
    );
    assert_eq!(
        install::install(client("claude-code"), &dirs, &launch()),
        Outcome::Unchanged
    );
}

#[test]
fn codex_bo_env_khi_khong_con_tl_data_dir_giu_env_khac() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let path = client("codex").config_path(&dirs);
    write(
        &path,
        "[mcp_servers.teamlens]\ncommand = 'old.exe'\nargs = [\"mcp\"]\nstartup_timeout_sec = 30\n\n[mcp_servers.teamlens.env]\nTL_DATA_DIR = 'C:\tmp'\nFOO = \"1\"\n",
    );
    assert_eq!(
        install::install(client("codex"), &dirs, &launch()),
        Outcome::Updated
    );
    let doc: toml::Table = read(&path).parse().unwrap();
    let entry = &doc["mcp_servers"]["teamlens"];
    assert_eq!(entry["command"].as_str(), Some(EXE));
    assert_eq!(entry["startup_timeout_sec"].as_integer(), Some(30));
    assert!(entry["env"].get("TL_DATA_DIR").is_none());
    assert_eq!(entry["env"]["FOO"].as_str(), Some("1"));
    assert_eq!(
        install::install(client("codex"), &dirs, &launch()),
        Outcome::Unchanged
    );
}

/// Cài, cài lại, đổi đường dẫn, gỡ một agent JSON; trả về nội dung sau lần cài đầu.
fn json_lifecycle(id: &str, original: &str) -> serde_json::Value {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let c = client(id);
    let path = c.config_path(&dirs);
    write(&path, original);

    assert_eq!(install::install(c, &dirs, &launch()), Outcome::Installed);
    let first = read(&path);
    assert_eq!(install::install(c, &dirs, &launch()), Outcome::Unchanged);
    assert_eq!(read(&path), first);
    let moved = Launch {
        command: r"D:\tl\tl.exe".into(),
        env: Vec::new(),
    };
    assert_eq!(install::install(c, &dirs, &moved), Outcome::Updated);
    assert!(read(&path).contains(r#""D:\\tl\\tl.exe""#));

    assert_eq!(install::uninstall(c, &dirs), Outcome::Removed);
    assert_eq!(read(&path), original);
    assert_eq!(read(&backup_path(&path)), original);
    assert_eq!(install::uninstall(c, &dirs), Outcome::Absent);

    // File hỏng: bỏ qua, không ghi.
    let broken = "{ \"x\": ";
    write(&path, broken);
    assert!(matches!(
        install::install(c, &dirs, &launch()),
        Outcome::Failed(_)
    ));
    assert_eq!(read(&path), broken);
    serde_json::from_str(&first).unwrap()
}

#[test]
fn copilot_cli_muc_local_kem_tools() {
    let original = "{\n  \"mcpServers\": {\n    \"github\": {\n      \"type\": \"http\",\n      \"url\": \"https://api.example.com/mcp\"\n    }\n  }\n}\n";
    let v = json_lifecycle("copilot-cli", original);
    assert_eq!(
        v["mcpServers"]["teamlens"],
        serde_json::json!({ "type": "local", "command": EXE, "args": ["mcp"], "tools": ["*"] })
    );
    assert_eq!(v["mcpServers"]["github"]["type"], "http");
}

#[test]
fn copilot_cli_theo_copilot_home_va_giu_tools_nguoi_dung_chon() {
    let dir = TempDir::new().unwrap();
    let mut dirs = AgentDirs::under(dir.path());
    dirs.copilot_home = Some(dir.path().join("copilot-home"));
    let path = client("copilot-cli").config_path(&dirs);
    assert_eq!(
        path,
        dir.path().join("copilot-home").join("mcp-config.json")
    );
    write(
        &path,
        r#"{"mcpServers":{"teamlens":{"type":"local","command":"tl","args":["mcp"],"tools":["whoami"]}}}"#,
    );
    assert_eq!(
        install::install(client("copilot-cli"), &dirs, &launch()),
        Outcome::Updated
    );
    let v: serde_json::Value = serde_json::from_str(&read(&path)).unwrap();
    assert_eq!(
        v["mcpServers"]["teamlens"]["tools"],
        serde_json::json!(["whoami"])
    );
    assert_eq!(v["mcpServers"]["teamlens"]["command"], EXE);
}

#[test]
fn vscode_dung_khoa_servers() {
    let original = "{\n  \"servers\": {\n    \"codegraph\": {\n      \"type\": \"stdio\",\n      \"command\": \"codegraph\"\n    }\n  },\n  \"inputs\": []\n}\n";
    let v = json_lifecycle("vscode", original);
    assert_eq!(
        v["servers"]["teamlens"],
        serde_json::json!({ "type": "stdio", "command": EXE, "args": ["mcp"] })
    );
    assert!(v.get("mcpServers").is_none());
    assert_eq!(v["inputs"], serde_json::json!([]));
}

#[test]
fn kilo_code_lenh_dang_mang_va_environment() {
    let original = "{\n  \"$schema\": \"https://app.kilo.ai/config.json\",\n  \"mcp\": {\n    \"fs\": {\n      \"type\": \"local\",\n      \"command\": [\"npx\", \"fs-mcp\"]\n    }\n  }\n}\n";
    let v = json_lifecycle("kilo-code", original);
    assert_eq!(
        v["mcp"]["teamlens"],
        serde_json::json!({ "type": "local", "command": [EXE, "mcp"] })
    );
    assert_eq!(v["mcp"]["fs"]["command"][1], "fs-mcp");

    // Chọn file như Kilo: chưa có gì thì kilo.jsonc, chỉ có kilo.json thì kilo.json.
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let kilo = dirs.home.join(".config").join("kilo");
    let jsonc = kilo.join("kilo.jsonc");
    assert_eq!(client("kilo-code").config_path(&dirs), jsonc);
    write(&kilo.join("kilo.json"), "{}");
    assert_eq!(
        client("kilo-code").config_path(&dirs),
        kilo.join("kilo.json")
    );
    write(&jsonc, "{}");
    assert_eq!(client("kilo-code").config_path(&dirs), jsonc);

    // TL_DATA_DIR đi vào `environment`.
    let with_env = Launch {
        command: EXE.into(),
        env: vec![("TL_DATA_DIR".into(), r"D:\tl-data".into())],
    };
    install::install(client("kilo-code"), &dirs, &with_env);
    let v: serde_json::Value = serde_json::from_str(&read(&jsonc)).unwrap();
    assert_eq!(
        v["mcp"]["teamlens"]["environment"],
        serde_json::json!({ "TL_DATA_DIR": r"D:\tl-data" })
    );
}

const HERMES_YAML: &str = "# Cấu hình Hermes\nmodel:\n  default: anthropic/claude-opus-4\n\nmcp_servers:\n  github:\n    command: \"npx\"\n    args: [\"-y\", \"@modelcontextprotocol/server-github\"]\n\nterminal:\n  backend: local  # chạy trên máy\n";

const HERMES_ENTRY: &str = "  teamlens:\n    command: 'C:\\Users\\an\\AppData\\Local\\teamlens\\bin\\tl.exe'\n    args: [\"mcp\"]\n";

#[test]
fn kiro_muc_mcp_servers_giu_disabled_va_auto_approve() {
    let original = "{
  \"mcpServers\": {
    \"fetch\": {
      \"command\": \"uvx\",
      \"args\": [\"mcp-server-fetch\"],
      \"disabled\": true,
      \"autoApprove\": [\"*\"]
    }
  }
}
";
    let v = json_lifecycle("kiro", original);
    assert_eq!(
        v["mcpServers"]["teamlens"],
        serde_json::json!({ "command": EXE, "args": ["mcp"] })
    );
    assert_eq!(v["mcpServers"]["fetch"]["disabled"], true);
    assert_eq!(
        v["mcpServers"]["fetch"]["autoApprove"],
        serde_json::json!(["*"])
    );
}

#[test]
fn kiro_theo_kiro_home_va_giu_truong_nguoi_dung_them_vao_muc_teamlens() {
    let dir = TempDir::new().unwrap();
    let mut dirs = AgentDirs::under(dir.path());
    assert_eq!(
        client("kiro").config_path(&dirs),
        dirs.home.join(".kiro").join("settings").join("mcp.json")
    );
    dirs.kiro_home = Some(dir.path().join("kiro-home"));
    let path = client("kiro").config_path(&dirs);
    assert_eq!(
        path,
        dir.path()
            .join("kiro-home")
            .join("settings")
            .join("mcp.json")
    );
    assert!(!client("kiro").detected(&dirs));
    std::fs::create_dir_all(dir.path().join("kiro-home")).unwrap();
    assert!(client("kiro").detected(&dirs));

    write(
        &path,
        r#"{"mcpServers":{"teamlens":{"command":"tl","args":["mcp"],"autoApprove":["whoami"],"disabled":false}}}"#,
    );
    assert_eq!(
        install::install(client("kiro"), &dirs, &launch()),
        Outcome::Updated
    );
    let v: serde_json::Value = serde_json::from_str(&read(&path)).unwrap();
    assert_eq!(
        v["mcpServers"]["teamlens"],
        serde_json::json!({ "command": EXE, "args": ["mcp"], "autoApprove": ["whoami"], "disabled": false })
    );
    assert_eq!(install::uninstall(client("kiro"), &dirs), Outcome::Removed);
    let v: serde_json::Value = serde_json::from_str(&read(&path)).unwrap();
    assert_eq!(v["mcpServers"], serde_json::json!({}));
}

#[test]
fn hermes_yaml_giu_comment_va_go_tra_lai_nguyen_ban() {
    let dir = TempDir::new().unwrap();
    let mut dirs = AgentDirs::under(dir.path());
    let c = client("hermes");
    assert_eq!(
        c.config_path(&dirs),
        dirs.home.join(".hermes").join("config.yaml")
    );
    dirs.hermes_home = Some(dir.path().join("hermes-home"));
    let path = c.config_path(&dirs);
    assert_eq!(path, dir.path().join("hermes-home").join("config.yaml"));
    write(&path, HERMES_YAML);

    assert_eq!(install::install(c, &dirs, &launch()), Outcome::Installed);
    let text = read(&path);
    let anchor = "server-github\"]\n";
    assert_eq!(
        text,
        HERMES_YAML.replace(anchor, &format!("{anchor}{HERMES_ENTRY}"))
    );
    assert_eq!(install::install(c, &dirs, &launch()), Outcome::Unchanged);
    assert_eq!(read(&path), text);

    let with_env = Launch {
        command: EXE.into(),
        env: vec![("TL_DATA_DIR".into(), r"D:\tl-data".into())],
    };
    assert_eq!(install::install(c, &dirs, &with_env), Outcome::Updated);
    assert!(read(&path)
        .contains("    args: [\"mcp\"]\n    env:\n      TL_DATA_DIR: 'D:\\tl-data'\n\nterminal:"));

    let mut out = Vec::new();
    uninstall_with(&dirs, &mut out).unwrap();
    assert_eq!(String::from_utf8(out).unwrap(), "Hermes Agent: đã gỡ\n");
    assert_eq!(read(&path), HERMES_YAML);
    assert_eq!(read(&backup_path(&path)), HERMES_YAML);
}

#[test]
fn hermes_chua_co_file_thi_tao_va_go_thi_bo_khoi_them() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let c = client("hermes");
    let path = c.config_path(&dirs);
    assert_eq!(install::install(c, &dirs, &launch()), Outcome::Installed);
    assert_eq!(read(&path), format!("mcp_servers:\n{HERMES_ENTRY}"));

    // File có sẵn chưa có mcp_servers: thêm khối cuối file, gỡ thì trả lại nguyên văn.
    let original = "model:\n  default: x\n";
    write(&path, original);
    assert_eq!(install::install(c, &dirs, &launch()), Outcome::Installed);
    assert_eq!(
        read(&path),
        format!("{original}\nmcp_servers:\n{HERMES_ENTRY}")
    );
    assert_eq!(install::uninstall(c, &dirs), Outcome::Removed);
    assert_eq!(read(&path), original);
}

#[test]
fn hermes_yaml_hong_thi_bo_qua_khong_ghi() {
    let dir = TempDir::new().unwrap();
    let dirs = AgentDirs::under(dir.path());
    let c = client("hermes");
    let path = c.config_path(&dirs);
    let broken = "mcp_servers: {github: {command: npx}}\n";
    write(&path, broken);
    let outcome = install::install(c, &dirs, &launch());
    assert!(
        matches!(&outcome, Outcome::Failed(why) if why.starts_with("config.yaml ")),
        "{outcome:?}"
    );
    assert_eq!(read(&path), broken);
    assert!(!backup_path(&path).exists());
}
