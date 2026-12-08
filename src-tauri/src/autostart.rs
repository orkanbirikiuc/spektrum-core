use auto_launch::{AutoLaunch, AutoLaunchBuilder, MacOSLaunchMode, WindowsEnableMode};
use tauri::AppHandle;

// Starting at login belongs to an installed copy, never to a development build.
pub const AVAILABLE: bool = !cfg!(debug_assertions);

#[cfg(target_os = "macos")]
pub const LABEL: &str = "Open at Login";
#[cfg(windows)]
pub const LABEL: &str = "Start with Windows";

// What the system says now. The owner can also change it in the system's settings.
pub fn enabled(app: &AppHandle) -> bool {
    launcher(app)
        .and_then(|launcher| launcher.is_enabled().map_err(|error| error.to_string()))
        .unwrap_or(false)
}

pub fn set(app: &AppHandle, on: bool) -> Result<(), String> {
    let launcher = launcher(app)?;
    let done = if on {
        launcher.enable()
    } else {
        launcher.disable()
    };
    match done {
        // Windows reports a missing entry when there was nothing to turn off.
        Err(auto_launch::Error::Io(error)) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(())
        }
        other => other.map_err(|error| error.to_string()),
    }
}

// macOS registers the app itself as a login item, so it shows under Open at
// Login in System Settings. Windows gets an entry under the user's Run key.
fn launcher(app: &AppHandle) -> Result<AutoLaunch, String> {
    let executable = tauri::utils::platform::current_exe().map_err(|error| error.to_string())?;
    AutoLaunchBuilder::new()
        .set_app_name(&app.package_info().name)
        .set_app_path(&executable.to_string_lossy())
        .set_macos_launch_mode(MacOSLaunchMode::SMAppService)
        .set_windows_enable_mode(WindowsEnableMode::CurrentUser)
        .build()
        .map_err(|error| error.to_string())
}
