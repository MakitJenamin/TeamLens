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
    assert_eq!(pick.seen, vec![false, true, false, true]);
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
