//! The report the About page saves: what it says of TruckPlay and the game, and both logs, in one file on the desktop
//! to hand to whoever helps.

use std::path::Path;

use tauri::{AppHandle, Manager};

const NAME: &str = "TruckPlay report.txt";
/// Of a long log, its first lines (the start, what the PC is) and its last ones.
const FIRST: usize = 150;
const LAST: usize = 1500;

/// Saves the report, `about` first, and shows it in Explorer; where it is.
#[tauri::command(async)]
pub fn save_report(app: AppHandle, about: String) -> Result<String, String> {
    let paths = app.path();
    let folder = paths.desktop_dir().or_else(|_| paths.document_dir()).map_err(|e| e.to_string())?;
    let logs = truckplay_host::log::dir();
    let read = |path: Option<&Path>| {
        path.map_or(Err("not written".to_owned()), |path| {
            std::fs::read(path).map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).map_err(|e| e.to_string())
        })
    };
    let plugin = read(logs.map(|dir| dir.join("plugin.log")).as_deref());
    let ours = read(truckplay_host::log::place());
    let text = written(&about, &[("plugin.log", plugin), ("app.log", ours)]);
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    let file = folder.join(NAME);
    std::fs::write(&file, without_home(&text, &home)).map_err(|e| format!("{}: {e}", file.display()))?;
    show(&file);
    Ok(file.display().to_string())
}

/// Explorer with `file` selected.
fn show(file: &Path) {
    use std::os::windows::process::CommandExt;
    // Explorer reads its own command line: the quotes go round the path alone.
    let _ = std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", file.display())).spawn();
}

fn written(about: &str, logs: &[(&str, Result<String, String>)]) -> String {
    let mut text = format!("{}\r\n", about.trim_end().replace('\n', "\r\n"));
    for (name, log) in logs {
        text.push_str(&format!("\r\n===== {name} =====\r\n"));
        match log {
            Ok(log) => text.push_str(&shortened(log)),
            Err(why) => text.push_str(&format!("({why})\r\n")),
        }
    }
    text
}

/// `log`'s first and last lines, saying how many are left out between.
fn shortened(log: &str) -> String {
    let lines: Vec<&str> = log.lines().collect();
    let left_out = lines.len().saturating_sub(FIRST + LAST);
    let mut text = String::with_capacity(log.len().min(400_000));
    for (i, line) in lines.iter().enumerate() {
        if left_out > 0 && i == FIRST {
            text.push_str(&format!("... {left_out} lines left out ...\r\n"));
        }
        if left_out == 0 || !(FIRST..FIRST + left_out).contains(&i) {
            text.push_str(line);
            text.push_str("\r\n");
        }
    }
    text
}

/// `text` without the player's Windows folder, which has their name in it.
fn without_home(text: &str, home: &str) -> String {
    if home.len() < 4 {
        return text.to_owned();
    }
    let [mut text, slashed, doubled] = [text.to_owned(), home.replace('\\', "/"), home.replace('\\', "\\\\")];
    for form in [doubled, home.to_owned(), slashed] {
        text = replace_any_case(&text, &form, "%USERPROFILE%");
    }
    text
}

fn replace_any_case(text: &str, from: &str, to: &str) -> String {
    // ASCII case only: every byte stays where it is.
    let (low, wanted) = (text.to_ascii_lowercase(), from.to_ascii_lowercase());
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some(found) = low[at..].find(&wanted) {
        out.push_str(&text[at..at + found]);
        out.push_str(to);
        at += found + wanted.len();
    }
    out.push_str(&text[at..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_has_both_logs_and_not_the_players_name() {
        let about = "TruckPlay 2.4.1\nGame: none";
        let log = "started in 40 ms\nC:\\Users\\Zoë\\Documents and c:/users/Zoë/x and \"C:\\\\Users\\\\Zoë\\\\y\"";
        let text = written(about, &[("plugin.log", Ok(log.into())), ("app.log", Err("not written".into()))]);
        let text = without_home(&text, "C:\\Users\\Zoë");
        assert!(text.starts_with("TruckPlay 2.4.1\r\nGame: none\r\n"));
        assert!(text.contains("===== plugin.log =====\r\nstarted in 40 ms\r\n"));
        assert!(text.contains("===== app.log =====\r\n(not written)"));
        assert_eq!(text.matches("%USERPROFILE%").count(), 3);
        assert!(!text.contains("Zoë"), "{text}");
        assert_eq!(without_home("a", ""), "a");
    }

    #[test]
    fn a_long_log_keeps_its_start_and_its_end() {
        let log: Vec<String> = (0..FIRST + LAST + 7).map(|i| format!("line {i}")).collect();
        let short = shortened(&log.join("\n"));
        assert_eq!(short.lines().count(), FIRST + LAST + 1);
        assert!(short.contains("... 7 lines left out ..."));
        assert!(short.starts_with("line 0\r\n") && short.ends_with(&format!("line {}\r\n", FIRST + LAST + 6)));
        assert_eq!(shortened("one\ntwo"), "one\r\ntwo\r\n");
    }
}
