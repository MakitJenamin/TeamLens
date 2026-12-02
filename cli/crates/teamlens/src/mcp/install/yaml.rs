//! Sửa `mcp_servers.teamlens` trong `config.yaml` của Hermes Agent.
//!
//! Không có thư viện YAML nào giữ được comment khi ghi lại, nên sửa thẳng văn bản theo dòng và chỉ
//! đụng khối của mục `teamlens`:
//! - khối `mcp_servers` là dòng `mcp_servers:` ở cột 0 cho tới dòng có nội dung kế tiếp ở cột 0;
//! - mục `teamlens` là dòng `teamlens:` ở đúng độ thụt của các mục con, cho tới dòng có nội dung
//!   kế tiếp thụt bằng hoặc ít hơn (comment, dòng trống ở cuối khối thì để nguyên chỗ cũ);
//! - mục ghi lại luôn cùng một dạng, nên chạy lại so được nguyên văn và không đổi file.
//!
//! Gặp gì ngoài dạng khối thông thường (thụt lề bằng tab, dòng cột 0 không phải khóa, khóa
//! `mcp_servers` lặp lại hoặc viết một dòng, mục con dạng danh sách) thì báo lỗi, không ghi.

use super::{Edit, Launch, Outcome, SERVER_NAME};
use crate::context::DATA_DIR_ENV;

const KEY: &str = "mcp_servers";

/// File tách dòng, nhớ kiểu xuống dòng để ghi lại như cũ.
struct Doc {
    lines: Vec<String>,
    eol: &'static str,
    trailing_newline: bool,
}

impl Doc {
    fn parse(text: &str) -> Self {
        Self {
            lines: text.lines().map(str::to_owned).collect(),
            eol: if text.contains("\r\n") { "\r\n" } else { "\n" },
            trailing_newline: text.is_empty() || text.ends_with('\n'),
        }
    }

    fn render(&self) -> String {
        let mut text = self.lines.join(self.eol);
        if self.trailing_newline && !self.lines.is_empty() {
            text.push_str(self.eol);
        }
        text
    }
}

/// Độ thụt của dòng có nội dung; `None` với dòng trống hoặc chỉ có comment.
fn indent(line: &str) -> Result<Option<usize>, String> {
    let rest = line.trim_start();
    if rest.is_empty() || rest.starts_with('#') {
        return Ok(None);
    }
    let lead = &line[..line.len() - rest.len()];
    if lead.contains('\t') {
        return Err("thụt lề bằng tab".into());
    }
    Ok(Some(lead.len()))
}

/// Tách `khóa: phần còn lại` (khóa có thể nằm trong nháy). Phần còn lại đã bỏ comment.
fn key_of(line: &str) -> Option<(&str, &str)> {
    let s = line.trim_start();
    let (key, after) = match s.chars().next()? {
        q @ ('"' | '\'') => {
            let end = s[1..].find(q)? + 1;
            (&s[1..end], s[end + 1..].trim_start())
        }
        _ => {
            let colon = s.match_indices(':').map(|(i, _)| i).find(|&i| {
                s[i + 1..]
                    .chars()
                    .next()
                    .is_none_or(|c| c == ' ' || c == '\t')
            })?;
            (s[..colon].trim_end(), &s[colon..])
        }
    };
    let rest = after.strip_prefix(':')?;
    let rest = match rest.find(" #") {
        Some(i) => &rest[..i],
        None if rest.trim_start().starts_with('#') => "",
        None => rest,
    };
    Some((key, rest.trim()))
}

/// Vị trí khối `mcp_servers` và mục `teamlens` trong file.
struct Layout {
    /// Dòng `mcp_servers:`.
    header: usize,
    /// Hết khối (không gồm).
    end: usize,
    /// Độ thụt của mục con (2 khi khối chưa có mục nào).
    child: usize,
    /// Dòng có nội dung cuối cùng của khối (bằng `header` khi khối rỗng).
    last: usize,
    /// Các dòng của mục `teamlens`.
    entry: Option<std::ops::Range<usize>>,
}

fn locate(lines: &[String]) -> Result<Option<Layout>, String> {
    let mut header = None;
    for (i, line) in lines.iter().enumerate() {
        if indent(line)? != Some(0) || line.trim_end() == "---" {
            continue;
        }
        let plain_key = line
            .chars()
            .next()
            .is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '"' | '\''));
        let Some((key, rest)) = key_of(line).filter(|_| plain_key) else {
            return Err("lỗi cú pháp YAML".into());
        };
        if key != KEY {
            continue;
        }
        if header.is_some() {
            return Err(format!("có hai khóa {KEY}"));
        }
        if !matches!(rest, "" | "{}" | "null" | "~") {
            return Err(format!("có {KEY} viết một dòng, cần sửa tay"));
        }
        header = Some(i);
    }
    let Some(header) = header else {
        return Ok(None);
    };

    let mut end = lines.len();
    let mut child = None;
    let mut last = header;
    let mut entry: Option<std::ops::Range<usize>> = None;
    for (i, line) in lines.iter().enumerate().skip(header + 1) {
        let Some(n) = indent(line)? else { continue };
        if n == 0 {
            end = i;
            break;
        }
        let c = *child.get_or_insert(n);
        if n < c || (n == c && line.trim_start().starts_with('-')) {
            return Err(format!("có {KEY} không phải mapping"));
        }
        if n == c {
            if let Some(r) = entry.as_mut().filter(|r| r.end == usize::MAX) {
                r.end = last + 1;
            }
            if key_of(line).map(|(k, _)| k) == Some(SERVER_NAME) {
                if entry.is_some() {
                    return Err(format!("có hai mục {SERVER_NAME}"));
                }
                entry = Some(i..usize::MAX);
            }
        }
        last = i;
    }
    if let Some(r) = entry.as_mut().filter(|r| r.end == usize::MAX) {
        r.end = last + 1;
    }
    Ok(Some(Layout {
        header,
        end,
        child: child.unwrap_or(2),
        last,
        entry,
    }))
}

/// Dòng `mcp_servers:` mới với giá trị `value` (`""` hoặc `" {}"`), giữ comment cuối dòng cũ.
fn header_line(old: &str, value: &str) -> String {
    let comment = old.find(" #").map(|i| &old[i..]).unwrap_or("");
    format!("{KEY}:{value}{comment}")
}

/// Chuỗi YAML trong nháy đơn (giữ nguyên `\` của đường dẫn Windows).
fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Mục `teamlens` thụt `pad` dấu cách, mỗi cấp con thụt thêm `pad`.
fn entry_lines(pad: usize, launch: &Launch) -> Vec<String> {
    let p = " ".repeat(pad);
    let mut out = vec![
        format!("{p}{SERVER_NAME}:"),
        format!("{p}{p}command: {}", quote(&launch.command)),
        format!("{p}{p}args: [\"mcp\"]"),
    ];
    if let Some((_, dir)) = launch.env.iter().find(|(k, _)| k == DATA_DIR_ENV) {
        out.push(format!("{p}{p}env:"));
        out.push(format!("{p}{p}{p}{DATA_DIR_ENV}: {}", quote(dir)));
    }
    out
}

pub(super) fn install(text: &str, launch: &Launch) -> Edit {
    let mut doc = Doc::parse(text);
    let Some(layout) = locate(&doc.lines)? else {
        if doc.lines.last().is_some_and(|l| !l.trim().is_empty()) {
            doc.lines.push(String::new());
        }
        doc.lines.push(format!("{KEY}:"));
        doc.lines.extend(entry_lines(2, launch));
        return Ok((Some(doc.render()), Outcome::Installed));
    };
    let new = entry_lines(layout.child, launch);
    if let Some(range) = layout.entry {
        if doc.lines[range.clone()] == new[..] {
            return Ok((None, Outcome::Unchanged));
        }
        doc.lines.splice(range, new);
        return Ok((Some(doc.render()), Outcome::Updated));
    }
    // `mcp_servers: {}` (hoặc null) thành khối để thêm mục con.
    let header = &doc.lines[layout.header];
    if key_of(header).is_some_and(|(_, rest)| !rest.is_empty()) {
        doc.lines[layout.header] = header_line(header, "");
    }
    doc.lines.splice(layout.last + 1..layout.last + 1, new);
    Ok((Some(doc.render()), Outcome::Installed))
}

pub(super) fn uninstall(text: &str) -> Edit {
    let mut doc = Doc::parse(text);
    let Some(layout) = locate(&doc.lines)? else {
        return Ok((None, Outcome::Absent));
    };
    let Some(range) = layout.entry else {
        return Ok((None, Outcome::Absent));
    };
    let removed = range.len();
    let others = (layout.header + 1..layout.end)
        .filter(|i| !range.contains(i))
        .any(|i| !doc.lines[i].trim().is_empty());
    doc.lines.drain(range);
    let end = layout.end - removed;
    let has_children = doc.lines[layout.header + 1..end]
        .iter()
        .any(|l| matches!(indent(l), Ok(Some(_))));
    if !has_children {
        if others {
            // Khối chỉ còn comment: để `mcp_servers` là mapping rỗng thay vì null.
            doc.lines[layout.header] = header_line(&doc.lines[layout.header], " {}");
        } else {
            // Khối do `tl` thêm vào: bỏ cả dòng `mcp_servers:` và dòng trống ngay trước nó khi nó
            // nằm cuối file, để file trở về như trước khi cài.
            let mut start = layout.header;
            if end == doc.lines.len() {
                while start > 0 && doc.lines[start - 1].trim().is_empty() {
                    start -= 1;
                }
            }
            doc.lines.drain(start..end);
        }
    }
    Ok((Some(doc.render()), Outcome::Removed))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn launch(data_dir: Option<&str>) -> Launch {
        Launch {
            command: r"C:\Users\an\AppData\Local\teamlens\bin\tl.exe".into(),
            env: data_dir
                .map(|d| vec![(DATA_DIR_ENV.to_owned(), d.to_owned())])
                .unwrap_or_default(),
        }
    }

    fn installed(text: &str) -> String {
        match install(text, &launch(None)) {
            Ok((Some(t), _)) => t,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn them_vao_khoi_co_san_giu_comment_va_muc_khac() {
        let text = "model: x\nmcp_servers:  # máy chủ MCP\n    github:\n        command: npx\n        args: [\"-y\"]\n    # cuối khối\n\nterminal:\n  backend: local\n";
        let out = installed(text);
        assert_eq!(
            out,
            "model: x\nmcp_servers:  # máy chủ MCP\n    github:\n        command: npx\n        args: [\"-y\"]\n    teamlens:\n        command: 'C:\\Users\\an\\AppData\\Local\\teamlens\\bin\\tl.exe'\n        args: [\"mcp\"]\n    # cuối khối\n\nterminal:\n  backend: local\n"
        );
        // Chạy lại không đổi.
        assert_eq!(
            install(&out, &launch(None)).unwrap(),
            (None, Outcome::Unchanged)
        );
        // Gỡ trả lại nguyên văn.
        let (back, outcome) = uninstall(&out).unwrap();
        assert_eq!(outcome, Outcome::Removed);
        assert_eq!(back.unwrap(), text);
    }

    #[test]
    fn mcp_servers_rong_mot_dong_thanh_khoi() {
        let out = installed("mcp_servers: {}\n");
        assert!(out.starts_with("mcp_servers:\n  teamlens:\n"), "{out}");
    }

    #[test]
    fn giu_crlf() {
        let out = installed("a: 1\r\n");
        assert_eq!(
            out,
            "a: 1\r\n\r\nmcp_servers:\r\n  teamlens:\r\n    command: 'C:\\Users\\an\\AppData\\Local\\teamlens\\bin\\tl.exe'\r\n    args: [\"mcp\"]\r\n"
        );
        assert_eq!(uninstall(&out).unwrap().0.unwrap(), "a: 1\r\n");
    }

    #[test]
    fn cap_nhat_muc_cu_va_khoa_trong_nhay() {
        let text = "mcp_servers:\n  \"teamlens\":\n    command: tl\n    enabled: true\n  other:\n    command: x\n";
        let (out, outcome) = install(text, &launch(Some(r"D:\tl data"))).unwrap();
        assert_eq!(outcome, Outcome::Updated);
        assert_eq!(
            out.unwrap(),
            "mcp_servers:\n  teamlens:\n    command: 'C:\\Users\\an\\AppData\\Local\\teamlens\\bin\\tl.exe'\n    args: [\"mcp\"]\n    env:\n      TL_DATA_DIR: 'D:\\tl data'\n  other:\n    command: x\n"
        );
    }

    #[test]
    fn go_muc_duy_nhat_khi_con_comment_de_mapping_rong() {
        let text = "mcp_servers: # MCP\n  # ghi chú\n  teamlens:\n    command: tl\nx: 1\n";
        let (out, _) = uninstall(text).unwrap();
        assert_eq!(out.unwrap(), "mcp_servers: {} # MCP\n  # ghi chú\nx: 1\n");
    }

    #[test]
    fn dang_la_khong_ho_tro_thi_bao_loi() {
        for bad in [
            "mcp_servers:\n\tteamlens: {}\n",
            "mcp_servers: {github: {command: npx}}\n",
            "mcp_servers:\n  a: 1\nmcp_servers:\n  b: 2\n",
            "mcp_servers:\n  - github\n",
            "[1, 2]\n",
            "- a: 1\n",
            "mcp_servers:\n  teamlens: {}\n  teamlens: {}\n",
        ] {
            assert!(install(bad, &launch(None)).is_err(), "{bad}");
        }
    }
}
