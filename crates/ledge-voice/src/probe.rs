//! Facts about the PC the settings show before anything is downloaded or loaded: the graphics card and whether the
//! connection is metered. Both read Windows only and give a neutral answer elsewhere.

/// Description of the first hardware graphics adapter, as DXGI lists them.
#[cfg(windows)]
pub fn gpu_name() -> Option<String> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    // SAFETY: plain DXGI calls on a factory this function owns; the description is a fixed-size array it copies.
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
        let mut i = 0;
        while let Ok(adapter) = factory.EnumAdapters1(i) {
            i += 1;
            let Ok(desc) = adapter.GetDesc1() else {
                continue;
            };
            if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
                continue;
            }
            let len = desc
                .Description
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(desc.Description.len());
            return Some(String::from_utf16_lossy(&desc.Description[..len]));
        }
        None
    }
}

#[cfg(not(windows))]
pub fn gpu_name() -> Option<String> {
    None
}

/// Whether the internet connection is billed by use (`Fixed` or `Variable` cost), so a big download should be
/// confirmed first. No connection or an unreadable cost counts as not metered.
#[cfg(windows)]
pub fn metered() -> bool {
    use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};

    let cost = NetworkInformation::GetInternetConnectionProfile()
        .and_then(|profile| profile.GetConnectionCost())
        .and_then(|cost| cost.NetworkCostType());
    matches!(cost, Ok(NetworkCostType::Fixed | NetworkCostType::Variable))
}

#[cfg(not(windows))]
pub fn metered() -> bool {
    false
}
