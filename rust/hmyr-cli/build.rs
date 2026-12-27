// The Windows executable carries the Himeyuri icon so Task Manager and Explorer
// show the lily rather than a generic program.
//
// windres (GNU toolchain) turns the .ico into a COFF resource object; the linker
// takes that object. When windres is absent the build still succeeds without the
// icon: an icon is presentation, not a runtime dependency.
use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let ico = manifest.join("../../assets/himeyuri.ico");
    println!("cargo:rerun-if-changed={}", ico.display());
    if !ico.is_file() {
        println!("cargo:warning=icon not found at {}, building without it", ico.display());
        return;
    }
    if Command::new("windres").arg("--version").output().is_err() {
        println!("cargo:warning=windres not found; the executable carries no icon");
        return;
    }
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let rc = out.join("himeyuri.rc");
    let obj = out.join("himeyuri.res.o");
    // RC strings use backslash escapes; forward slashes in paths are accepted.
    let ico_text = ico.to_string_lossy().replace('\\', "/");
    std::fs::write(&rc, format!("1 ICON \"{}\"\n", ico_text)).expect("write rc");
    let status = Command::new("windres")
        .arg("--input")
        .arg(&rc)
        .arg("--output")
        .arg(&obj)
        .arg("--output-format")
        .arg("coff")
        .status()
        .expect("run windres");
    if !status.success() {
        println!("cargo:warning=windres failed; the executable carries no icon");
        return;
    }
    println!("cargo:rustc-link-arg={}", obj.display());
}
