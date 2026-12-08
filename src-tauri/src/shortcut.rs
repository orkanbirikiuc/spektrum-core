use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use tauri::{AppHandle, Manager, Wry, plugin::TauriPlugin};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::{store::Store, tray};

// Dev builds take another chord so they can run beside the installed app.
#[cfg(not(debug_assertions))]
const DEFAULT: &str = "Alt+Shift+Space";
#[cfg(debug_assertions)]
const DEFAULT: &str = "Ctrl+Alt+Shift+Space";

// The owner's own chord, kept with what belongs to this installation.
const KEY: &str = "summon_shortcut";

// The chord that shows and hides the window, and whether the system gave it to us.
#[derive(Clone, Serialize)]
pub struct Summon {
    pub chord: String,
    pub registered: bool,
}

struct Current(Mutex<Summon>);

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                crate::window::toggle(app);
            }
        })
        .build()
}

// Registers the chord the owner chose, or the default when there is none or it
// no longer reads as a chord.
pub fn start(app: &AppHandle) {
    let chord = app
        .state::<Store>()
        .local(KEY)
        .ok()
        .flatten()
        .filter(|saved| parse(saved).is_ok())
        .unwrap_or_else(|| DEFAULT.to_owned());
    let registered = register(app, &chord).is_ok();
    app.manage(Current(Mutex::new(Summon { chord, registered })));
}

pub fn summon(app: &AppHandle) -> Summon {
    current(app).clone()
}

// Takes a new chord. If the system refuses it, the old one stays in force.
pub fn change(app: &AppHandle, chord: &str) -> Result<Summon, String> {
    parse(chord)?;
    let before = summon(app);
    if before.registered {
        let _ = app.global_shortcut().unregister(before.chord.as_str());
    }
    if let Err(error) = register(app, chord) {
        let restored = before.registered && register(app, &before.chord).is_ok();
        current(app).registered = restored;
        tray::rebuild(app);
        return Err(format!("{chord} is not available: {error}"));
    }
    app.state::<Store>()
        .set_local(KEY, chord)
        .map_err(|error| format!("{chord} works, but could not be saved: {error}"))?;
    let now = Summon {
        chord: chord.to_owned(),
        registered: true,
    };
    *current(app) = now.clone();
    tray::rebuild(app);
    Ok(now)
}

// A chord the system would deliver while the owner types is no use, so it
// needs a modifier besides Shift.
fn parse(chord: &str) -> Result<Shortcut, String> {
    let shortcut: Shortcut = chord
        .parse()
        .map_err(|error| format!("{chord} is not a shortcut: {error}"))?;
    if shortcut
        .mods
        .intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER)
    {
        Ok(shortcut)
    } else {
        Err(format!("{chord} needs Ctrl, Alt or the system key"))
    }
}

fn register(app: &AppHandle, chord: &str) -> Result<(), String> {
    app.global_shortcut().register(chord).map_err(|error| {
        eprintln!("spektrum: could not register {chord}: {error}");
        error.to_string()
    })
}

fn current(app: &AppHandle) -> MutexGuard<'_, Summon> {
    app.state::<Current>()
        .inner()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[tauri::command]
pub fn summon_shortcut(app: AppHandle) -> Summon {
    summon(&app)
}

#[tauri::command]
pub fn set_summon_shortcut(app: AppHandle, chord: String) -> Result<Summon, String> {
    change(&app, &chord)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chord_needs_a_modifier_besides_shift() {
        assert!(parse("Alt+Shift+Space").is_ok());
        assert!(parse("Ctrl+KeyK").is_ok());
        assert!(parse("Super+Digit1").is_ok());
        assert!(parse(DEFAULT).is_ok());
        assert!(parse("Shift+KeyA").is_err());
        assert!(parse("KeyA").is_err());
        assert!(parse("Alt+Shift").is_err());
        assert!(parse("").is_err());
    }
}
