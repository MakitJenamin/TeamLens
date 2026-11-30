//! Test `tl join <server>/d/<mã>` (link kết nối máy vào tài khoản có sẵn) với mock server (wiremock).
//! Credential store dùng `MemoryCredentialStore`; câu trả lời bàn phím đưa vào qua `Cursor`.

use std::io::Cursor;
use std::time::Duration;

use serde_json::json;
use teamlens::commands::join::{self, JoinArgs, JoinOutcome};
use teamlens::config::Config;
use teamlens::context::AppContext;
use teamlens::error::AppError;
use teamlens::sync::consent_gate;
use tempfile::TempDir;
use tl_platform::MemoryCredentialStore;
use wiremock::matchers::{body_partial_json, header, method, path};
use wiremock::{Match, Mock, MockServer, Request, ResponseTemplate};

const CODE: &str = "S2V0Tm9pTWF5MTIzNDU2Nzg";
const TOKEN: &str = "tld_device_new_token";
const OLD_TOKEN: &str = "tld_old_token";
const PREVIEW: &str = "/agent/v1/device-links/S2V0Tm9pTWF5MTIzNDU2Nzg";
const REDEEM: &str = "/agent/v1/device-links/redeem";
const LOGOUT: &str = "/agent/v1/logout";
const NEW_LINK_HINT: &str = "Tạo link mới ở trang Của tôi > Thêm máy.";

fn test_ctx(dir: &TempDir) -> AppContext {
    AppContext {
        config_path: dir.path().join("teamlens").join("config.toml"),
        credentials: Box::new(MemoryCredentialStore::new()),
        poll_unit: Duration::from_millis(1),
        open_browser: |_| panic!("test không được mở trình duyệt"),
    }
}

fn args(server: &MockServer) -> JoinArgs {
    JoinArgs {
        invite_url: Some(format!("{}/d/{CODE}", server.uri())),
        name: None,
        yes: false,
        backfill: false,
        no_backfill: false,
    }
}

fn projects() -> serde_json::Value {
    json!([
        { "id": "p1", "name": "Shop", "slug": "shop", "repoPatterns": ["github.com/acme/shop"] },
        { "id": "p2", "name": "Kho", "slug": "kho", "repoPatterns": ["github.com/acme/kho-*"] }
    ])
}

fn result_body(token: Option<&str>) -> serde_json::Value {
    let mut v = json!({
        "userId": "u1",
        "deviceId": "d1",
        "role": "leader",
        "name": "Nguyễn A",
        "projects": projects()
    });
    if let Some(t) = token {
        v["accessToken"] = json!(t);
    }
    v
}

fn api_error(status: u16, code: &str) -> ResponseTemplate {
    ResponseTemplate::new(status).set_body_json(json!({ "error": code, "message": "mô tả" }))
}

/// Request không có header `Authorization`.
struct NoAuth;
impl Match for NoAuth {
    fn matches(&self, req: &Request) -> bool {
        !req.headers.contains_key("authorization")
    }
}

/// Body JSON không có trường `name` (link kết nối dùng tên tài khoản có sẵn).
struct NoNameField;
impl Match for NoNameField {
    fn matches(&self, req: &Request) -> bool {
        serde_json::from_slice::<serde_json::Value>(&req.body)
            .is_ok_and(|v| v.get("name").is_none())
    }
}

async fn mount_preview(server: &MockServer, version: &str) {
    Mock::given(method("GET"))
        .and(path(PREVIEW))
        .and(NoAuth)
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "serverUrl": "http://localhost:3120",
            "account": { "id": "u1", "name": "Nguyễn A", "role": "leader" },
            "projects": projects(),
            "consent": { "version": version, "text": format!("Văn bản đồng ý {version}.") },
            "expiresAt": "2026-12-04T08:00:00.000Z"
        })))
        .mount(server)
        .await;
}

/// Máy đang có token `OLD_TOKEN` của user `id`.
async fn mount_whoami(server: &MockServer, id: &str, name: &str) {
    Mock::given(method("GET"))
        .and(path("/agent/v1/whoami"))
        .and(header(
            "authorization",
            format!("Bearer {OLD_TOKEN}").as_str(),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": { "id": id, "email": null, "name": name },
            "role": "member",
            "device": { "id": "d0", "name": "MAY-TEST" },
            "projects": []
        })))
        .mount(server)
        .await;
}

async fn run_join(
    ctx: &AppContext,
    args: JoinArgs,
    input: &str,
) -> (Result<JoinOutcome, AppError>, String) {
    let mut out = Vec::new();
    let mut input = Cursor::new(input.as_bytes().to_vec());
    let r = join::run_with(ctx, args, &[], &mut input, &mut out).await;
    (r, String::from_utf8(out).unwrap())
}

async fn paths(server: &MockServer) -> Vec<String> {
    server
        .received_requests()
        .await
        .unwrap()
        .iter()
        .map(|r| r.url.path().to_owned())
        .collect()
}

#[tokio::test]
async fn may_moi_khong_hoi_ten_luu_token_va_dong_y_moi_project() {
    let server = MockServer::start().await;
    mount_preview(&server, "v1").await;
    Mock::given(method("POST"))
        .and(path(REDEEM))
        .and(NoAuth)
        .and(NoNameField)
        .and(body_partial_json(json!({
            "code": CODE,
            "os": std::env::consts::OS,
            "cliVersion": teamlens::CLI_VERSION,
            "consent": { "textVersion": "v1", "backfill": false }
        })))
        .respond_with(ResponseTemplate::new(201).set_body_json(result_body(Some(TOKEN))))
        .expect(1)
        .mount(&server)
        .await;

    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    // Không có session cũ: không hỏi backfill, chỉ hỏi "Kết nối?", Enter là có.
    let (r, printed) = run_join(&ctx, args(&server), "\n").await;
    let outcome = r.expect("kết nối máy mới phải thành công");
    assert!(outcome.new_token);
    assert_eq!(outcome.project_slugs, ["shop", "kho"]);
    assert_eq!(
        ctx.credentials.get_token(&server.uri()).unwrap().as_deref(),
        Some(TOKEN)
    );

    let cfg = Config::load(&ctx.config_path).unwrap();
    assert_eq!(cfg.server_url.as_deref(), Some(server.uri().as_str()));
    let consent = cfg.consent.as_ref().unwrap();
    let ids: Vec<&str> = consent
        .projects
        .iter()
        .map(|p| p.project_id.as_str())
        .collect();
    assert_eq!(ids, ["p1", "p2"]);
    assert!(consent.projects.iter().all(|p| p.text_version == "v1"));
    let raw = std::fs::read_to_string(&ctx.config_path).unwrap();
    assert!(!raw.contains(TOKEN) && !raw.contains(CODE));
    assert!(consent_gate::may_send(&ctx));

    assert!(!printed.contains("Tên hiển thị"), "{printed}");
    for needle in [
        "Nguyễn A (leader)",
        "Shop (shop)",
        "github.com/acme/kho-*",
        "Văn bản đồng ý v1.",
        "Kết nối? (Enter: có, no: hủy): ",
        "Đã kết nối máy này vào \"Nguyễn A\".",
    ] {
        assert!(printed.contains(needle), "thiếu {needle:?}:\n{printed}");
    }
    server.verify().await;
}

#[tokio::test]
async fn name_voi_link_ket_noi_bi_tu_choi_khong_goi_mang() {
    let server = MockServer::start().await;
    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    let mut a = args(&server);
    a.name = Some("Tên khác".into());
    let (r, _) = run_join(&ctx, a, "").await;
    let e = r.unwrap_err();
    assert!(e.hint().unwrap().contains("--name"), "{e}");
    assert!(paths(&server).await.is_empty());
}

#[tokio::test]
async fn cung_tai_khoan_gui_kem_token_khong_luu_token_moi() {
    let server = MockServer::start().await;
    mount_preview(&server, "v1").await;
    mount_whoami(&server, "u1", "Nguyễn A").await;
    Mock::given(method("POST"))
        .and(path(REDEEM))
        .and(header(
            "authorization",
            format!("Bearer {OLD_TOKEN}").as_str(),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(result_body(None)))
        .expect(1)
        .mount(&server)
        .await;

    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    ctx.credentials.set_token(&server.uri(), OLD_TOKEN).unwrap();
    let mut a = args(&server);
    a.yes = true;
    let (r, printed) = run_join(&ctx, a, "").await;
    assert!(!r.expect("cùng tài khoản phải thành công").new_token);
    assert_eq!(
        ctx.credentials.get_token(&server.uri()).unwrap().as_deref(),
        Some(OLD_TOKEN)
    );
    assert!(
        printed.contains("Máy này đã kết nối \"Nguyễn A\" rồi."),
        "{printed}"
    );
    assert!(!paths(&server).await.iter().any(|p| p == LOGOUT));
    server.verify().await;
}

#[tokio::test]
async fn khac_tai_khoan_tu_choi_thi_khong_gui_gi() {
    let server = MockServer::start().await;
    mount_preview(&server, "v1").await;
    mount_whoami(&server, "u9", "Tài khoản cũ").await;

    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    ctx.credentials.set_token(&server.uri(), OLD_TOKEN).unwrap();
    let (r, printed) = run_join(&ctx, args(&server), "no\n").await;
    assert!(r.is_err());
    assert!(
        printed.contains(
            "Máy đang dùng tài khoản \"Tài khoản cũ\". Chuyển sang \"Nguyễn A\"? (Enter: có, no: hủy): "
        ),
        "{printed}"
    );
    let sent = paths(&server).await;
    assert!(!sent.iter().any(|p| p == REDEEM || p == LOGOUT), "{sent:?}");
    assert_eq!(
        ctx.credentials.get_token(&server.uri()).unwrap().as_deref(),
        Some(OLD_TOKEN)
    );
    assert!(!ctx.config_path.exists());
}

#[tokio::test]
async fn khac_tai_khoan_dong_y_thi_dang_xuat_roi_gui_khong_token() {
    let server = MockServer::start().await;
    mount_preview(&server, "v1").await;
    mount_whoami(&server, "u9", "Tài khoản cũ").await;
    Mock::given(method("POST"))
        .and(path(LOGOUT))
        .and(header(
            "authorization",
            format!("Bearer {OLD_TOKEN}").as_str(),
        ))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path(REDEEM))
        .and(NoAuth)
        .respond_with(ResponseTemplate::new(201).set_body_json(result_body(Some(TOKEN))))
        .expect(1)
        .mount(&server)
        .await;

    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    ctx.credentials.set_token(&server.uri(), OLD_TOKEN).unwrap();
    // Enter ở câu chuyển tài khoản là có; không cần hỏi "Kết nối?" nữa.
    let (r, _) = run_join(&ctx, args(&server), "\n").await;
    assert!(r.expect("chuyển tài khoản phải thành công").new_token);
    assert_eq!(
        ctx.credentials.get_token(&server.uri()).unwrap().as_deref(),
        Some(TOKEN)
    );
    let sent = paths(&server).await;
    let logout_at = sent.iter().position(|p| p == LOGOUT).unwrap();
    let redeem_at = sent.iter().position(|p| p == REDEEM).unwrap();
    assert!(logout_at < redeem_at, "{sent:?}");
    server.verify().await;
}

#[tokio::test]
async fn token_cu_hong_thi_ket_noi_nhu_may_moi() {
    let server = MockServer::start().await;
    mount_preview(&server, "v1").await;
    Mock::given(method("GET"))
        .and(path("/agent/v1/whoami"))
        .respond_with(api_error(401, "invalid_token"))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path(REDEEM))
        .and(NoAuth)
        .respond_with(ResponseTemplate::new(201).set_body_json(result_body(Some(TOKEN))))
        .expect(1)
        .mount(&server)
        .await;

    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    ctx.credentials.set_token(&server.uri(), OLD_TOKEN).unwrap();
    let mut a = args(&server);
    a.yes = true;
    let (r, _) = run_join(&ctx, a, "").await;
    assert!(r.unwrap().new_token);
    assert!(!paths(&server).await.iter().any(|p| p == LOGOUT));
    server.verify().await;
}

#[tokio::test]
async fn link_da_dung_het_han_khong_ton_tai() {
    for (status, code, message) in [
        (410, "device_link_used", "Link kết nối đã dùng rồi."),
        (410, "device_link_expired", "Link kết nối đã hết hạn."),
        (404, "device_link_not_found", "Không tìm thấy link kết nối."),
    ] {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path(PREVIEW))
            .respond_with(api_error(status, code))
            .mount(&server)
            .await;
        let dir = TempDir::new().unwrap();
        let ctx = test_ctx(&dir);
        let (r, _) = run_join(&ctx, args(&server), "").await;
        let e = r.unwrap_err();
        assert_eq!(e.to_string(), message);
        assert_eq!(e.hint().as_deref(), Some(NEW_LINK_HINT));
    }
}

#[tokio::test]
async fn consent_outdated_thi_xem_lai_va_hoi_lai() {
    let server = MockServer::start().await;
    mount_preview(&server, "v2").await;
    Mock::given(method("POST"))
        .and(path(REDEEM))
        .respond_with(api_error(409, "consent_outdated"))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path(REDEEM))
        .respond_with(ResponseTemplate::new(201).set_body_json(result_body(Some(TOKEN))))
        .mount(&server)
        .await;

    let dir = TempDir::new().unwrap();
    let ctx = test_ctx(&dir);
    let (r, printed) = run_join(&ctx, args(&server), "\n\n").await;
    r.expect("đồng ý bản mới phải thành công");
    assert!(printed.contains("Đồng ý bản mới?"), "{printed}");
    let sent = paths(&server).await;
    assert_eq!(sent.iter().filter(|p| *p == REDEEM).count(), 2);
}
