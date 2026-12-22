//! Keeps Ledge running on a PC without Vulkan.
//!
//! On Windows the executable delay-loads `vulkan-1.dll` (`/DELAYLOAD`, set by the build scripts), so a missing DLL no
//! longer stops the app from starting. ggml still starts its Vulkan backend whenever its backend registry is first
//! used, even for a CPU-only model, and a delay-loaded call into a missing DLL raises an exception that would end the
//! process. The failure hook below answers those calls instead: every Vulkan function returns
//! `VK_ERROR_INITIALIZATION_FAILED`, which ggml catches, and it carries on without the Vulkan backend.
//!
//! `LEDGE_VOICE_FORCE_NO_VULKAN=1` makes all this behave as if the DLL were missing, so a test can prove the CPU path
//! on a PC that has Vulkan.

/// Whether `vulkan-1.dll` can be loaded; nothing calls into Vulkan when it cannot.
#[cfg(windows)]
pub fn present() -> bool {
    use windows::core::w;
    use windows::Win32::System::LibraryLoader::LoadLibraryW;

    // SAFETY: loading the Vulkan loader runs no code of ours; it stays loaded for the delay-load helper to reuse.
    !forced_off() && unsafe { LoadLibraryW(w!("vulkan-1.dll")) }.is_ok()
}

/// Elsewhere Vulkan is linked normally, so the program could not run without it.
#[cfg(not(windows))]
pub fn present() -> bool {
    true
}

/// Makes sure the hooks are linked into the executable: nothing in Rust calls them, only the delay-load helper does.
pub fn install() {
    #[cfg(windows)]
    {
        std::hint::black_box(&hooks::__pfnDliFailureHook2);
        std::hint::black_box(&hooks::__pfnDliNotifyHook2);
    }
}

#[cfg(windows)]
fn forced_off() -> bool {
    std::env::var_os("LEDGE_VOICE_FORCE_NO_VULKAN").is_some_and(|v| v == "1")
}

#[cfg(windows)]
#[allow(non_upper_case_globals)]
mod hooks {
    use std::ffi::{c_char, c_void, CStr};

    use windows::core::PCWSTR;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;

    /// `DelayLoadProc` from `delayimp.h`: a name or an ordinal, in a pointer-sized union.
    #[repr(C)]
    struct DelayLoadProc {
        import_by_name: i32,
        name: *const c_char,
    }

    /// `DelayLoadInfo` from `delayimp.h`.
    #[repr(C)]
    pub struct DelayLoadInfo {
        cb: u32,
        pidd: *const c_void,
        ppfn: *mut *const c_void,
        dll: *const c_char,
        dlp: DelayLoadProc,
        hmod_cur: *mut c_void,
        pfn_cur: *const c_void,
        last_error: u32,
    }

    type Hook = unsafe extern "system" fn(u32, *mut DelayLoadInfo) -> *const c_void;

    const DLI_NOTE_PRE_LOAD_LIBRARY: u32 = 1;
    const DLI_FAIL_LOAD_LIB: u32 = 3;
    const DLI_FAIL_GET_PROC: u32 = 4;
    const VK_ERROR_INITIALIZATION_FAILED: i32 = -3;

    /// Read by the MSVC delay-load helper when a DLL or one of its functions cannot be found.
    #[no_mangle]
    #[used]
    pub static __pfnDliFailureHook2: Hook = on_failure;

    /// Read by the MSVC delay-load helper before it loads a DLL; used only by the forced no-Vulkan mode.
    #[no_mangle]
    #[used]
    pub static __pfnDliNotifyHook2: Hook = on_notify;

    /// Stands in for every Vulkan function that returns a `VkResult`; on x64 the arguments it ignores are harmless.
    unsafe extern "system" fn vk_fail() -> i32 {
        VK_ERROR_INITIALIZATION_FAILED
    }

    /// Stands in for `vkGetInstanceProcAddr` and `vkGetDeviceProcAddr`: every function it hands out fails.
    unsafe extern "system" fn vk_get_proc_addr(
        _: *const c_void,
        _: *const c_char,
    ) -> *const c_void {
        vk_fail as *const c_void
    }

    unsafe fn is_vulkan(info: *const DelayLoadInfo) -> bool {
        let dll = (*info).dll;
        !dll.is_null()
            && CStr::from_ptr(dll)
                .to_bytes()
                .eq_ignore_ascii_case(b"vulkan-1.dll")
    }

    /// The executable itself stands in for the missing DLL: it exports no Vulkan function, so every lookup ends in
    /// `DLI_FAIL_GET_PROC`, where the stubs are handed out.
    unsafe fn stand_in_module() -> *const c_void {
        GetModuleHandleW(PCWSTR::null())
            .map(|h| h.0 as *const c_void)
            .unwrap_or(std::ptr::null())
    }

    unsafe extern "system" fn on_notify(note: u32, info: *mut DelayLoadInfo) -> *const c_void {
        if note == DLI_NOTE_PRE_LOAD_LIBRARY && super::forced_off() && is_vulkan(info) {
            return stand_in_module();
        }
        std::ptr::null()
    }

    unsafe extern "system" fn on_failure(note: u32, info: *mut DelayLoadInfo) -> *const c_void {
        if !is_vulkan(info) {
            return std::ptr::null();
        }
        match note {
            DLI_FAIL_LOAD_LIB => stand_in_module(),
            DLI_FAIL_GET_PROC => {
                let proc = &(*info).dlp;
                let name = if proc.import_by_name != 0 && !proc.name.is_null() {
                    CStr::from_ptr(proc.name).to_bytes()
                } else {
                    b""
                };
                if name == b"vkGetInstanceProcAddr" || name == b"vkGetDeviceProcAddr" {
                    vk_get_proc_addr as *const c_void
                } else {
                    vk_fail as *const c_void
                }
            }
            _ => std::ptr::null(),
        }
    }
}
