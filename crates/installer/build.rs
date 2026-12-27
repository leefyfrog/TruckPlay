//! The setup's files (tools/setup-files.py packs them), named by TRUCKPLAY_PAYLOAD; without it, a setup with none, so the
//! workspace still builds.
fn main() {
    println!("cargo:rerun-if-env-changed=TRUCKPLAY_PAYLOAD");
    let out = std::path::Path::new(&std::env::var("OUT_DIR").expect("set by cargo")).join("payload.bin");
    match std::env::var("TRUCKPLAY_PAYLOAD") {
        Ok(from) => {
            println!("cargo:rerun-if-changed={from}");
            std::fs::copy(from, out).expect("the setup's files");
        }
        Err(_) => std::fs::write(out, []).expect("an empty file"),
    }
    println!("cargo:rerun-if-changed=setup.rc");
    println!("cargo:rerun-if-changed=setup.manifest");
    embed_resource::compile("setup.rc", embed_resource::NONE).manifest_optional().expect("the setup's icon");
}
