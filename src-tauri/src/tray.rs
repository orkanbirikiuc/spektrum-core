use tauri::{
    AppHandle,
    menu::{MenuBuilder, MenuItemBuilder},
    tray::TrayIconBuilder,
};

use crate::{shortcut, window};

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
    let quit = MenuItemBuilder::with_id("quit", format!("Quit {name}")).build(app)?;

    let mut menu = MenuBuilder::new(app).item(&show);
    if !shortcut_registered {
        menu = menu.item(&unavailable);
    }
    let menu = menu.separator().item(&quit).build()?;

    let tray = TrayIconBuilder::with_id("main")
        .tooltip(name)
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => window::show(app),
            "quit" => app.exit(0),
            _ => {}
        });

    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/tray.png"
    ))?);

    #[cfg(windows)]
    let tray = {
        use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};

        let tray = tray
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    window::show(tray.app_handle());
                }
            });
        match app.default_window_icon() {
            Some(icon) => tray.icon(icon.clone()),
            None => tray,
        }
    };

    tray.build(app)?;
    Ok(())
}
