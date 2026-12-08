use tauri::{
    AppHandle, Manager, Wry,
    menu::{CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItem, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{autostart, shortcut, update, window};

// The items whose text or state changes after the menu is built.
struct Items {
    version: MenuItem<Wry>,
    update: Option<MenuItem<Wry>>,
    autostart: Option<CheckMenuItem<Wry>>,
}

pub fn create(app: &AppHandle, shortcut_registered: bool) -> tauri::Result<()> {
    let name = &app.package_info().name;
    let show = MenuItemBuilder::with_id("show", format!("Show {name}"));
    let show = if shortcut_registered {
        show.accelerator(shortcut::SUMMON)
    } else {
        show
    }
    .build(app)?;
    let unavailable = MenuItemBuilder::with_id(
        "shortcut-unavailable",
        format!("{} is taken by another app", shortcut::SUMMON),
    )
    .enabled(false)
    .build(app)?;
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
    if !shortcut_registered {
        menu = menu.item(&unavailable);
    }
    if let Some(autostart) = &autostart {
        menu = menu.separator().item(autostart);
    }
    menu = menu.separator().item(&version);
    if let Some(update) = &update {
        menu = menu.item(update);
    }
    let menu = menu.separator().item(&quit).build()?;
    app.manage(Items {
        version,
        update,
        autostart,
    });

    let tray = TrayIconBuilder::with_id("main")
        .tooltip(name)
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => window::show(app),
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

// Brings the update lines in line with what the updater knows.
pub fn refresh(app: &AppHandle) {
    let Some(items) = app.try_state::<Items>() else {
        return;
    };
    let lines = update::lines(app);
    let _ = items.version.set_text(lines.info);
    if let Some(update) = &items.update {
        let _ = update.set_text(lines.action);
        let _ = update.set_enabled(lines.enabled);
    }
}

// The click has already flipped the check mark. The system has the last word.
fn toggle_autostart(app: &AppHandle) {
    let Some(item) = app.state::<Items>().autostart.clone() else {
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
    if let Some(item) = &app.state::<Items>().autostart {
        let _ = item.set_checked(autostart::enabled(app));
    }
}
