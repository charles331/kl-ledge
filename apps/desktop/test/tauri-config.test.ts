import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const root = resolve(__dirname, '..');
const conf = JSON.parse(readFileSync(resolve(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const caps = JSON.parse(readFileSync(resolve(root, 'src-tauri/capabilities/default.json'), 'utf8'));
const notchCaps = JSON.parse(readFileSync(resolve(root, 'src-tauri/capabilities/notch.json'), 'utf8'));
const popoutCaps = JSON.parse(readFileSync(resolve(root, 'src-tauri/capabilities/popout.json'), 'utf8'));
const version = (pkg: string) => JSON.parse(readFileSync(resolve(root, pkg, 'package.json'), 'utf8')).version;
const main = readFileSync(resolve(root, 'src-tauri/src/main.rs'), 'utf8');
/** The commands in `generate_handler![…]`, whatever its line breaks (`notch::set_frame` reads `set_frame`). */
const commands = (main.match(/generate_handler!\[([^\]]*)\]/)?.[1] ?? '').split(',').map((c) => c.trim().split('::').pop()).filter(Boolean);
/** Rust with no whitespace and no trailing comma, so a check holds whatever line breaks rustfmt chose. */
const squash = (rust: string) => rust.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
/** Whether `main.rs` has this Rust in it, layout aside. */
const hasRust = (rust: string) => squash(main).includes(squash(rust));

describe('Desktop Tauri config', () => {
  it('is its own app, versioned with its package and the notch\'s web app it carries', () => {
    expect(conf.identifier).toBe('be.paradow.ledge.desktop'); expect(conf.productName).toBe('Ledge Desktop');
    expect(conf.version).toBe(version('.'));
    expect(conf.version).toBe(version('../overlay'));
    expect(conf.build.devUrl).toBe('http://localhost:1421');
  });
  it('has one undecorated (the title bar is home-made), resizable main window remembering its state', () => {
    const w = conf.app.windows[0];
    expect(w).toMatchObject({ label: 'main', decorations: false, resizable: true, width: 1280, height: 800, minWidth: 640, minHeight: 480 });
    expect(w.transparent).not.toBe(true); expect(w.alwaysOnTop).not.toBe(true);
    expect(caps.permissions).toContain('window-state:default');
    expect(main).toContain('tauri_plugin_window_state::Builder');
  });
  it('lets the home-made title bar drag, minimise, maximise and close the window', () => {
    for (const p of ['minimize', 'toggle-maximize', 'close', 'start-dragging', 'is-maximized']) expect(caps.permissions).toContain(`core:window:allow-${p}`);
  });
  it('starts hidden and shows itself after the window state is restored, unless launched minimized', () => {
    expect(conf.app.windows[0].visible).toBe(false);
    expect(main).toContain('const MINIMIZED: &str = "--minimized";');
    expect(hasRust('tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED]))')).toBe(true);
    expect(squash(main.slice(main.indexOf('.setup(')))).toContain(squash('if !stays_in_tray(app) { show_main(app.handle()); }'));
    // a `--minimized` start stays in the tray only into a version already run: the updater's restart carries the flag over
    expect(hasRust('stays_in_tray(launched_minimized(std::env::args()), last.as_deref(), &current)')).toBe(true);
    // the restored state must not show the window itself: the launch decides
    expect(hasRust('with_state_flags(StateFlags::all() & !(StateFlags::VISIBLE | StateFlags::DECORATIONS))')).toBe(true);
  });
  it('lets sound cues play before any click, in both windows (WebView2 defaults kept)', () => {
    const args: string = conf.app.windows[0].additionalBrowserArgs;
    // one WebView2 environment serves both windows: their flags must match, or the notch window fails to open
    expect(conf.app.windows.find((w: { label: string }) => w.label === 'notch').additionalBrowserArgs).toBe(args);
    expect(args).toContain('--autoplay-policy=no-user-gesture-required');
    // setting the property replaces wry's defaults: they must be repeated
    expect(args).toContain('--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection');
  });
  it('runs a single instance: a second launch shows the first one and hands it the island\'s --open target, the plugin registered first', () => {
    const builder = main.slice(main.indexOf('tauri::Builder::default()'));
    expect(builder.indexOf('.plugin(')).toBe(builder.indexOf('.plugin(tauri_plugin_single_instance::init('));
    expect(squash(builder)).toContain(squash('tauri_plugin_single_instance::init(|app, args, _cwd| { show_main(app); if let Some(target) = ledge_native::desktop::open_target(args) { deliver_open(app, target); }'));
    expect(commands).toContain('take_open_target');
    expect(readFileSync(resolve(root, 'src-tauri/Cargo.toml'), 'utf8')).toMatch(/^tauri-plugin-single-instance = "2"$/m);
  });
  it('reaches only the daemon and the fonts, shows the profile photo kept as a data URL (#50), the images fetched from the daemon as object URLs and the mockups the daemon serves (frame and image), and updates from its own manifest, signed with our key', () => {
    expect(conf.app.security.csp).toBe("default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: http://127.0.0.1:47831; frame-src http://127.0.0.1:47831; connect-src ipc: http://ipc.localhost ws://127.0.0.1:47831 http://127.0.0.1:47831");
    expect(Buffer.from(conf.plugins.updater.pubkey, 'base64').toString()).toMatch(/^untrusted comment: minisign public key: 6982B7E556B60844\n/);
    expect(conf.plugins.updater.endpoints).toEqual(['https://github.com/kl-ledge/ledge/releases/latest/download/latest-desktop.json']);
    expect(conf.plugins.updater.windows.installMode).toBe('passive');
    // The .sig's trusted comment carries `version:<x.y.z>` (seen on v0.80.0): a tampered manifest cannot pair a new version with an old installer.
    expect(conf.plugins.updater.requireSignedVersion).toBe(true);
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    expect(conf.bundle.windows.nsis.installMode).toBe('currentUser');
    // Rust drives the updater (update.rs, kl-ledge/berth ADR 0014): no window may call the plugin nor restart the app.
    expect(caps.permissions).not.toContain('updater:default'); expect(caps.permissions).not.toContain('process:allow-restart');
    expect(main).toContain('tauri_plugin_updater::Builder::new().build()'); expect(main).toContain('update::start(app.handle())');
    for (const c of ['update::update_state', 'update::update_check', 'update::update_install', 'update::update_set_auto']) expect(main).toContain(c);
  });
  it('declares the notch window: borderless, transparent, on top, off the taskbar, never focused', () => {
    const w = conf.app.windows.find((x: { label: string }) => x.label === 'notch');
    expect(w).toMatchObject({ url: 'notch/index.html', transparent: true, decorations: false, alwaysOnTop: true, skipTaskbar: true, resizable: false, focus: false, shadow: false });
  });
  it('builds the notch in code, owned by a hidden window, so docks that read window styles do not list it as a Ledge window', () => {
    // Built from the config, tao gives an unowned window WS_EX_APPWINDOW and writes it back at every style change.
    expect(conf.app.windows.find((x: { label: string }) => x.label === 'notch').create).toBe(false);
    expect(readFileSync(resolve(root, 'src-tauri/src/notch.rs'), 'utf8')).toContain('.owner_raw(');
  });
  it('gives the notch its own capability: shortcut, exit, monitor and events, and no updater', () => {
    expect(notchCaps.windows).toEqual(['notch']);
    for (const p of ['global-shortcut:allow-register', 'global-shortcut:allow-unregister', 'process:allow-exit', 'core:window:allow-primary-monitor', 'core:event:allow-listen']) expect(notchCaps.permissions).toContain(p);
    expect(notchCaps.permissions).not.toContain('updater:default');
  });
  it('registers the notch\'s commands beside its own', () => {
    for (const c of ['set_frame', 'focus_overlay', 'release_focus', 'list_monitors', 'set_monitor', 'open_in_ledge']) expect(commands).toContain(c);
  });
  it('no longer offers what left the island (#27): the hover wake, the discreet strip, the outside click and the PC\'s music', () => {
    for (const c of ['set_hot_zone', 'set_outside_watch', 'now_playing', 'media_command']) expect(commands).not.toContain(c);
    expect(main).not.toContain('mod media;');
  });
  it('registers the local dictation commands and no longer Windows\' voice typing', () => {
    for (const c of ['voice_status', 'voice_probe', 'voice_configure', 'voice_load', 'voice_unload', 'voice_start', 'voice_stop', 'voice_cancel', 'voice_devices', 'voice_meter', 'voice_download_start', 'voice_download_pause', 'voice_download_cancel', 'voice_model_delete', 'open_mic_privacy']) expect(commands).toContain(c);
    expect(commands).not.toContain('voice_typing');
    expect(main).not.toContain('ledge_native::voice::toggle()');
  });
  it('no longer declares a detached Atelier window (lot 9: the atelier detaches as an IDE window, open_atelier is gone)', () => {
    expect(conf.app.windows.find((x: { label: string }) => x.label === 'atelier')).toBeUndefined();
    expect(commands).not.toContain('open_atelier');
    // remembered by the window-state plugin: only the notch is denied (the IDE's windows `ide-<id>` are kept by label)
    expect(main).toContain('.with_denylist(&[notch::NOTCH])');
  });
  it('gives the IDE\'s detached windows (`ide-*`, lot 9) their own capability: their bar, focus, close and zoom; no updater, no notch', () => {
    expect(popoutCaps.windows).toEqual(['ide-*']);
    for (const p of ['core:default', 'core:window:allow-close', 'core:window:allow-set-focus', 'core:webview:allow-set-webview-zoom']) expect(popoutCaps.permissions).toContain(p);
    for (const p of ['updater:default', 'process:allow-restart', 'global-shortcut:allow-register']) expect(popoutCaps.permissions).not.toContain(p);
    for (const p of ['minimize', 'toggle-maximize', 'maximize', 'unmaximize', 'start-dragging', 'is-maximized', 'set-fullscreen', 'is-fullscreen']) expect(popoutCaps.permissions).toContain(`core:window:allow-${p}`);
  });
  it('lets HTML5 drag and drop reach the page (native file drop off, or WebView2 swallows dragover/drop)', () => {
    expect(conf.app.windows[0].dragDropEnabled).toBe(false);
  });
  it('may switch the window to full screen and ask whether it is', () => {
    expect(caps.permissions).toContain('core:window:allow-set-fullscreen');
    expect(caps.permissions).toContain('core:window:allow-is-fullscreen');
  });
  it('may unmaximise the window before full screen and maximise it back after (#18)', () => {
    for (const p of ['unmaximize', 'maximize']) expect(caps.permissions).toContain(`core:window:allow-${p}`);
  });
  it('shows toasts, zooms the WebView, and keeps the window hidden for Do not disturb (spec §9.4, §10)', () => {
    expect(caps.permissions).toContain('notification:default');
    expect(caps.permissions).toContain('core:webview:allow-set-webview-zoom');
    expect(main).toContain('.plugin(tauri_plugin_notification::init())');
    expect(hasRust('if tray_shows_window(id) { show_main(app); }')).toBe(true);
  });
});
