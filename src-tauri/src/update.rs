use std::{
    sync::{Mutex, MutexGuard},
    thread,
    time::Duration,
};

use tauri::{AppHandle, Manager, Wry, plugin::TauriPlugin};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{tray, window};

const FIRST_CHECK: Duration = Duration::from_secs(15);
const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);

// A build made for development never replaces itself.
pub const ENABLED: bool = !cfg!(debug_assertions);

#[derive(Default)]
pub struct Updates(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    activity: Activity,
    current: bool,
    update: Option<Update>,
    error: Option<String>,
}

#[derive(Default, Clone, Copy, PartialEq)]
enum Activity {
    #[default]
    Idle,
    Checking,
    Installing,
}

// The two lines the tray menu shows: what is known, and what a click does.
#[derive(Debug, PartialEq)]
pub struct Lines {
    pub info: String,
    pub action: String,
    pub enabled: bool,
}

pub fn plugin() -> TauriPlugin<Wry, tauri_plugin_updater::Config> {
    tauri_plugin_updater::Builder::new().build()
}

pub fn start(app: &AppHandle) {
    app.manage(Updates::default());
    if !ENABLED {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(FIRST_CHECK);
        loop {
            check(&app, false);
            thread::sleep(INTERVAL);
        }
    });
}

// The tray's update item: installs the update that was found, or looks for one.
pub fn act(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let found = state(&app).update.is_some();
        if found {
            install(&app);
        } else {
            check(&app, true);
        }
    });
}

pub fn lines(app: &AppHandle) -> Lines {
    let inner = state(app);
    describe(
        &app.package_info().version.to_string(),
        inner.activity,
        inner.update.as_ref().map(|update| update.version.as_str()),
        inner.current,
        inner.error.as_deref(),
    )
}

fn describe(
    version: &str,
    activity: Activity,
    found: Option<&str>,
    current: bool,
    error: Option<&str>,
) -> Lines {
    let (info, action, enabled) = match (activity, found) {
        (Activity::Installing, found) => (
            format!(
                "Version {version}, installing {}",
                found.unwrap_or("an update")
            ),
            "Installing…".to_string(),
            false,
        ),
        (Activity::Checking, _) => (
            format!("Version {version}"),
            "Checking for Updates…".to_string(),
            false,
        ),
        (Activity::Idle, Some(found)) => (
            format!("Version {version}, {found} is available"),
            format!("Install {found} and Restart"),
            true,
        ),
        (Activity::Idle, None) => (
            if current {
                format!("Version {version}, up to date")
            } else {
                format!("Version {version}")
            },
            "Check for Updates".to_string(),
            true,
        ),
    };
    Lines {
        info: error.map(str::to_string).unwrap_or(info),
        action,
        enabled,
    }
}

// A check the owner asked for reports its failure in the menu. One the app
// made by itself fails quietly: being offline is not news.
fn check(app: &AppHandle, asked: bool) {
    {
        let mut inner = state(app);
        if inner.activity != Activity::Idle {
            return;
        }
        inner.activity = Activity::Checking;
        inner.error = None;
    }
    tray::refresh(app);

    let found = tauri::async_runtime::block_on(async {
        app.updater_builder()
            .timeout(CHECK_TIMEOUT)
            .build()?
            .check()
            .await
    });
    {
        let mut inner = state(app);
        inner.activity = Activity::Idle;
        match found {
            Ok(update) => {
                inner.current = update.is_none();
                inner.update = update;
            }
            // An update found earlier stays on offer when a later check fails.
            Err(error) => {
                let text = brief("Could not check for updates", &error);
                if asked {
                    inner.error = Some(text);
                }
            }
        }
    }
    tray::refresh(app);
}

fn install(app: &AppHandle) {
    let mut update = {
        let mut inner = state(app);
        if inner.activity != Activity::Idle {
            return;
        }
        let Some(update) = inner.update.clone() else {
            return;
        };
        inner.activity = Activity::Installing;
        inner.error = None;
        update
    };
    tray::refresh(app);
    // Hiding the window writes what the editor still holds and keeps new text out.
    window::hide(app);

    update.timeout = Some(DOWNLOAD_TIMEOUT);
    let installed = tauri::async_runtime::block_on(update.download_and_install(|_, _| {}, || {}));
    match installed {
        // Windows never gets here: its installer takes over and ends the process.
        Ok(()) => app.request_restart(),
        Err(error) => {
            {
                let mut inner = state(app);
                inner.activity = Activity::Idle;
                inner.error = Some(brief(
                    &format!("Could not install {}", update.version),
                    &error,
                ));
            }
            tray::refresh(app);
        }
    }
}

fn state(app: &AppHandle) -> MutexGuard<'_, Inner> {
    app.state::<Updates>()
        .inner()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

// Short enough for a menu line.
fn brief(what: &str, error: &dyn std::fmt::Display) -> String {
    const LIMIT: usize = 120;
    let text = format!("{what}: {error}");
    eprintln!("spektrum: {text}");
    match text.char_indices().nth(LIMIT) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(activity: Activity, found: Option<&str>, current: bool, error: Option<&str>) -> Lines {
        describe("0.1.0", activity, found, current, error)
    }

    #[test]
    fn before_any_check_it_offers_to_check() {
        let shown = lines(Activity::Idle, None, false, None);
        assert_eq!(shown.info, "Version 0.1.0");
        assert_eq!(shown.action, "Check for Updates");
        assert!(shown.enabled);
    }

    #[test]
    fn a_check_that_finds_nothing_says_up_to_date() {
        let shown = lines(Activity::Idle, None, true, None);
        assert_eq!(shown.info, "Version 0.1.0, up to date");
        assert_eq!(shown.action, "Check for Updates");
    }

    #[test]
    fn an_update_that_was_found_is_offered_for_install() {
        let shown = lines(Activity::Idle, Some("0.2.0"), false, None);
        assert_eq!(shown.info, "Version 0.1.0, 0.2.0 is available");
        assert_eq!(shown.action, "Install 0.2.0 and Restart");
        assert!(shown.enabled);
    }

    #[test]
    fn nothing_can_be_clicked_while_it_works() {
        assert!(!lines(Activity::Checking, None, false, None).enabled);
        let installing = lines(Activity::Installing, Some("0.2.0"), false, None);
        assert_eq!(installing.info, "Version 0.1.0, installing 0.2.0");
        assert!(!installing.enabled);
    }

    #[test]
    fn a_failure_takes_the_info_line_and_leaves_the_action() {
        let failed_check = lines(Activity::Idle, None, false, Some("Could not check"));
        assert_eq!(failed_check.info, "Could not check");
        assert_eq!(failed_check.action, "Check for Updates");

        let failed_install = lines(
            Activity::Idle,
            Some("0.2.0"),
            false,
            Some("Could not install"),
        );
        assert_eq!(failed_install.info, "Could not install");
        assert_eq!(failed_install.action, "Install 0.2.0 and Restart");
    }

    #[test]
    fn a_long_error_is_cut_to_fit_a_menu() {
        let text = brief("Could not check", &"é".repeat(300));
        assert_eq!(text.chars().count(), 121);
        assert!(text.ends_with('…'));
    }
}
