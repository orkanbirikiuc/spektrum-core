use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    window::Color,
};

#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
mod platform;

use crate::store::Store;

const LABEL: &str = "main";
const FRAME: &str = "window_frame";
const MIN_SIZE: (f64, f64) = (320.0, 160.0);

// Set once the window has a place of its own: restored, or chosen at the first show.
static PLACED: AtomicBool = AtomicBool::new(false);
static FRAME_SAVE_PENDING: AtomicBool = AtomicBool::new(false);

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("spektrum")
        .inner_size(720.0, 480.0)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .visible(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .accept_first_mouse(true);
    let window = platform::build(builder)?;
    match_background(&window);
    if let Some(frame) = saved_frame(app)
        && platform::restore(&window, &frame)
    {
        PLACED.store(true, Ordering::Relaxed);
    }

    let handle = app.clone();
    let this = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&handle);
        }
        WindowEvent::ThemeChanged(_) => match_background(&this),
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => save_frame_soon(&handle),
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

fn saved_frame(app: &AppHandle) -> Option<platform::Frame> {
    let text = app.state::<Store>().local(FRAME).ok()??;
    serde_json::from_str(&text).ok()
}

// Moving and resizing arrive as a stream of events. One save follows the first
// of them by half a second and reads the frame as it is then.
fn save_frame_soon(app: &AppHandle) {
    if !PLACED.load(Ordering::Relaxed) || FRAME_SAVE_PENDING.swap(true, Ordering::Relaxed) {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(500));
        FRAME_SAVE_PENDING.store(false, Ordering::Relaxed);
        let (send, receive) = mpsc::channel();
        on_main(&app, move |window| {
            let _ = send.send(platform::frame(window));
        });
        let Ok(Some(frame)) = receive.recv() else {
            return;
        };
        let saved = serde_json::to_string(&frame)
            .map_err(|error| error.to_string())
            .and_then(|text| {
                app.state::<Store>()
                    .set_local(FRAME, &text)
                    .map_err(|error| error.to_string())
            });
        if let Err(error) = saved {
            eprintln!("spektrum: could not save the window frame: {error}");
        }
    });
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
