// The native face of the JavaScript launcher.
//
// `bin/hmyr.mjs` is the reference launcher, but a shortcut to it runs inside
// node.exe and Task Manager shows node's icon. This wrapper starts the same
// script under node with the Himeyuri icon on the wrapper process.
//
// The script is looked up in this order:
//   1. HMYR_JS_ENTRY  - the script itself
//   2. HMYR_HOME/bin/hmyr.mjs
//   3. bin/hmyr.mjs in any ancestor of the exe directory (up to 8 levels)
//   4. bin/hmyr.mjs in any ancestor of the current directory (up to 8 levels)
// The node executable is HMYR_NODE when set, otherwise "node" on PATH.
// Every other argument goes to the script unchanged. Exit code is the child's.
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

const MAX_UP: usize = 8;

fn find_script() -> Option<PathBuf> {
    if let Some(p) = env::var_os("HMYR_JS_ENTRY") {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(home) = env::var_os("HMYR_HOME") {
        let p = PathBuf::from(home).join("bin").join("hmyr.mjs");
        if p.is_file() {
            return Some(p);
        }
    }
    let exe_dir = env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    let cwd = env::current_dir().ok();
    for start in [exe_dir, cwd].into_iter().flatten() {
        let mut dir: Option<&Path> = Some(start.as_path());
        for _ in 0..MAX_UP {
            let Some(d) = dir else { break };
            let p = d.join("bin").join("hmyr.mjs");
            if p.is_file() {
                return Some(p);
            }
            dir = d.parent();
        }
    }
    None
}

fn main() -> ExitCode {
    let Some(script) = find_script() else {
        eprintln!("hmyr-js: cannot find bin/hmyr.mjs");
        eprintln!("hmyr-js: set HMYR_HOME to the Himeyuri repository, or HMYR_JS_ENTRY to the script");
        return ExitCode::from(2);
    };
    let node = env::var_os("HMYR_NODE").unwrap_or_else(|| "node".into());
    let mut cmd = Command::new(node);
    cmd.arg(&script);
    cmd.args(env::args_os().skip(1));
    match cmd.status() {
        Ok(status) => match status.code() {
            Some(code) => ExitCode::from(code as u8),
            None => ExitCode::from(1),
        },
        Err(e) => {
            eprintln!("hmyr-js: cannot run node for {}: {}", script.display(), e);
            eprintln!("hmyr-js: set HMYR_NODE to the node executable");
            ExitCode::from(2)
        }
    }
}
