use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};

use tauri::{
    AppHandle, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    window::Color,
};

#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
mod platform;

const LABEL: &str = "main";

static PLACED: AtomicBool = AtomicBool::new(false);

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("spektrum")
        .inner_size(720.0, 480.0)
        .min_inner_size(320.0, 160.0)
        .visible(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .accept_first_mouse(true);
    let window = platform::build(builder)?;
    match_background(&window);

    let handle = app.clone();
    let this = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&handle);
        }
        WindowEvent::ThemeChanged(_) => match_background(&this),
        _ => {}
    });
    Ok(())
}

// What shows until the webview has painted. Mirrors --bg in src/styles/tokens.css.
fn match_background(window: &WebviewWindow) {
    let color = match window.theme() {
        Ok(Theme::Dark) => Color(28, 28, 30, 255),
        _ => Color(255, 255, 255, 255),
    };
    let _ = window.set_background_color(Some(color));
}

pub fn show(app: &AppHandle) {
    let requested = Instant::now();
    on_main(app, move |window| reveal(window, requested));
}

pub fn hide(app: &AppHandle) {
    on_main(app, platform::hide);
}

pub fn toggle(app: &AppHandle) {
    let requested = Instant::now();
    on_main(app, move |window| {
        let active = window.is_visible().unwrap_or(false)
            && window.is_focused().unwrap_or(false)
            && platform::on_active_space(window);
        if active {
            platform::hide(window);
        } else {
            reveal(window, requested);
        }
    });
}

#[tauri::command]
pub fn hide_window(app: AppHandle) {
    hide(&app);
}

fn reveal(window: &WebviewWindow, requested: Instant) {
    let first = !PLACED.swap(true, Ordering::Relaxed);
    platform::place(window, first);
    platform::show(window);
    crate::measure::shown(window.app_handle(), requested);
}

// Native window calls are only valid on the main thread.
fn on_main(app: &AppHandle, action: impl FnOnce(&WebviewWindow) + Send + 'static) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window(LABEL) {
            action(&window);
        }
    });
}
