use std::sync::Mutex;

use tauri::{
    AppHandle, Emitter, Manager, Wry,
    menu::{CheckMenuItem, CheckMenuItemBuilder, Menu, MenuBuilder, MenuItem, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{autostart, shortcut, update, window};

const ID: &str = "main";

// The items whose text or state changes while the menu stands.
struct Items {
    version: MenuItem<Wry>,
    update: Option<MenuItem<Wry>>,
    autostart: Option<CheckMenuItem<Wry>>,
}

struct Live(Mutex<Items>);

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let (menu, items) = menu(app)?;
    app.manage(Live(Mutex::new(items)));

    let tray = TrayIconBuilder::with_id(ID)
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => window::show(app),
            "settings" => {
                window::show(app);
                let _ = app.emit("settings", ());
            }
            "autostart" => toggle_autostart(app),
            "update" => update::act(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            let TrayIconEvent::Click {
                button,
                button_state,
                ..
            } = event
            else {
                return;
            };
            let app = tray.app_handle();
            // The menu is about to open, and the system's settings may have changed.
            if button_state == MouseButtonState::Down {
                refresh_autostart(app);
            }
            if cfg!(windows) && button == MouseButton::Left && button_state == MouseButtonState::Up
            {
                window::show(app);
            }
        });

    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/tray.png"
    ))?);

    #[cfg(windows)]
    let tray = {
        let tray = tray.show_menu_on_left_click(false);
        match app.default_window_icon() {
            Some(icon) => tray.icon(icon.clone()),
            None => tray,
        }
    };

    tray.build(app)?;
    Ok(())
}

fn menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, Items)> {
    let name = &app.package_info().name;
    let summon = shortcut::summon(app);
    // The chord is only shown here, so one this menu cannot write is left out.
    let show = || MenuItemBuilder::with_id("show", format!("Show {name}"));
    let show = match summon.registered {
        true => show()
            .accelerator(&summon.chord)
            .build(app)
            .or_else(|_| show().build(app))?,
        false => show().build(app)?,
    };
    let unavailable = MenuItemBuilder::with_id(
        "shortcut-unavailable",
        format!("{} is taken by another app", summon.chord),
    )
    .enabled(false)
    .build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Settings…").build(app)?;
    let autostart = if autostart::AVAILABLE {
        Some(
            CheckMenuItemBuilder::with_id("autostart", autostart::LABEL)
                .checked(autostart::enabled(app))
                .build(app)?,
        )
    } else {
        None
    };
    let lines = update::lines(app);
    let version = MenuItemBuilder::with_id("version", lines.info)
        .enabled(false)
        .build(app)?;
    let update = if update::ENABLED {
        Some(
            MenuItemBuilder::with_id("update", lines.action)
                .enabled(lines.enabled)
                .build(app)?,
        )
    } else {
        None
    };
    let quit = MenuItemBuilder::with_id("quit", format!("Quit {name}")).build(app)?;

    let mut menu = MenuBuilder::new(app).item(&show);
    if !summon.registered {
        menu = menu.item(&unavailable);
    }
    menu = menu.separator().item(&settings);
    if let Some(autostart) = &autostart {
        menu = menu.item(autostart);
    }
    menu = menu.separator().item(&version);
    if let Some(update) = &update {
        menu = menu.item(update);
    }
    let menu = menu.separator().item(&quit).build()?;
    Ok((
        menu,
        Items {
            version,
            update,
            autostart,
        },
    ))
}

// Builds the menu again, for a change that adds or removes a line: the
// summon shortcut and whether the system gave it to us.
pub fn rebuild(app: &AppHandle) {
    let (Some(tray), Some(live)) = (app.tray_by_id(ID), app.try_state::<Live>()) else {
        return;
    };
    match menu(app) {
        Ok((menu, items)) => {
            let _ = tray.set_menu(Some(menu));
            *live
                .0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = items;
        }
        Err(error) => eprintln!("spektrum: could not rebuild the tray menu: {error}"),
    }
}

// Brings the update lines in line with what the updater knows.
pub fn refresh(app: &AppHandle) {
    let Some(live) = app.try_state::<Live>() else {
        return;
    };
    let items = live
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let lines = update::lines(app);
    let _ = items.version.set_text(lines.info);
    if let Some(update) = &items.update {
        let _ = update.set_text(lines.action);
        let _ = update.set_enabled(lines.enabled);
    }
}

fn autostart_item(app: &AppHandle) -> Option<CheckMenuItem<Wry>> {
    let live = app.try_state::<Live>()?;
    let items = live
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    items.autostart.clone()
}

// The click has already flipped the check mark. The system has the last word.
fn toggle_autostart(app: &AppHandle) {
    let Some(item) = autostart_item(app) else {
        return;
    };
    let wanted = item.is_checked().unwrap_or(false);
    let text = match autostart::set(app, wanted) {
        Ok(()) => autostart::LABEL.to_string(),
        Err(error) => {
            eprintln!("spektrum: could not change starting at login: {error}");
            format!("{} ({error})", autostart::LABEL)
        }
    };
    let _ = item.set_text(text);
    let _ = item.set_checked(autostart::enabled(app));
}

fn refresh_autostart(app: &AppHandle) {
    if let Some(item) = autostart_item(app) {
        let _ = item.set_checked(autostart::enabled(app));
    }
}
