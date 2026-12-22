//! With the engine on an MSVC target, the crate's own test binaries delay-load the Vulkan loader, as Ledge Desktop
//! does (its build script sets the same flags), so the tests run the same code path as the app on a PC without Vulkan.
//! `cargo:rustc-link-arg` only reaches this package's binaries, never a dependent's.

fn main() {
    let engine = std::env::var_os("CARGO_FEATURE_ENGINE").is_some();
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if engine && msvc {
        println!("cargo:rustc-link-arg=/DELAYLOAD:vulkan-1.dll");
        println!("cargo:rustc-link-arg=delayimp.lib");
    }
}
