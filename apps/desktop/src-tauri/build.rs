fn main() {
    // Whisper links the Vulkan loader; delay-loading it lets Ledge start on a PC without Vulkan, where ledge-voice's
    // delay-load hook answers its calls (crates/ledge-voice/src/vulkan_guard.rs). A link argument only reaches the
    // package that sets it, so the executable's own build script has to.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg-bins=/DELAYLOAD:vulkan-1.dll");
        println!("cargo:rustc-link-arg-bins=delayimp.lib");
    }
    tauri_build::build()
}
