use tauri::{AppHandle, Wry, plugin::TauriPlugin};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

// Dev builds take another chord so they can run beside the installed app.
#[cfg(not(debug_assertions))]
pub const SUMMON: &str = "Alt+Shift+Space";
#[cfg(debug_assertions)]
pub const SUMMON: &str = "Ctrl+Alt+Shift+Space";

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                crate::window::toggle(app);
            }
        })
        .build()
}

pub fn register(app: &AppHandle) -> Result<(), tauri_plugin_global_shortcut::Error> {
    let result = app.global_shortcut().register(SUMMON);
    if let Err(error) = &result {
        eprintln!("spektrum: could not register {SUMMON}: {error}");
    }
    result
}
