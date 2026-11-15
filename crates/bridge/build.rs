//! Embeds an Info.plist in the macOS binary.
//!
//! macOS ends a process that touches Bluetooth without a usage description. When the bridge is
//! started from a terminal the terminal's description applies, but when it is started any other
//! way the system looks inside the binary itself.

fn main() {
    println!("cargo:rerun-if-changed=Info.plist");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let plist = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("Info.plist");
        println!("cargo:rustc-link-arg-bins=-Wl,-sectcreate,__TEXT,__info_plist,{}", plist.display());
    }
}
