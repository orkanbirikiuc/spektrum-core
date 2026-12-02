use std::sync::atomic::{AtomicIsize, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{
    Manager, PhysicalPosition, PhysicalSize, Webview, WebviewWindow, WebviewWindowBuilder, Wry,
};
use windows::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetForegroundWindow, GetWindowLongPtrW, IsWindow, SetForegroundWindow,
        SetWindowLongPtrW, WS_EX_TOOLWINDOW,
    },
};

static CAME_FROM: AtomicIsize = AtomicIsize::new(0);

pub fn build(
    builder: WebviewWindowBuilder<'_, Wry, tauri::AppHandle>,
) -> tauri::Result<WebviewWindow> {
    // WebView2's own shortcuts (reload, print, find) would act on the app's page.
    builder
        .decorations(false)
        .shadow(true)
        .browser_accelerator_keys(false)
        .build()
}

pub fn show(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let foreground = unsafe { GetForegroundWindow() };
    if foreground != hwnd {
        CAME_FROM.store(foreground.0 as isize, Ordering::Relaxed);
    }
    let _ = window.show();
    keep_out_of_switcher(hwnd);
    let _ = window.set_focus();
    let _ = AsRef::<Webview>::as_ref(window).set_focus();
}

pub fn on_active_space(_window: &WebviewWindow) -> bool {
    true
}

// Hands the foreground back while spektrum still holds it. Once the window is
// hidden Windows picks the next window itself and may refuse the request.
pub fn hide(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let came_from = HWND(CAME_FROM.swap(0, Ordering::Relaxed) as *mut _);
    unsafe {
        if GetForegroundWindow() == hwnd
            && !came_from.is_invalid()
            && IsWindow(Some(came_from)).as_bool()
        {
            let _ = SetForegroundWindow(came_from);
        }
    }
    let _ = window.hide();
}

// In physical pixels of the virtual screen, with the scale they were measured at.
#[derive(Serialize, Deserialize)]
pub struct Frame {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

pub fn frame(window: &WebviewWindow) -> Option<Frame> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(Frame {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale: window.scale_factor().ok()?,
    })
}

// Gives the window its saved size, and its saved place if a display still
// holds it. Returns whether it has a place now.
pub fn restore(window: &WebviewWindow, saved: &Frame) -> bool {
    try_restore(window, saved).unwrap_or(false)
}

fn try_restore(window: &WebviewWindow, saved: &Frame) -> tauri::Result<bool> {
    if !(saved.scale.is_finite() && saved.scale > 0.0) {
        return Ok(false);
    }
    let centre_x = f64::from(saved.x) + f64::from(saved.width) / 2.0;
    let centre_y = f64::from(saved.y) + f64::from(saved.height) / 2.0;
    let display = window.app_handle().monitor_from_point(centre_x, centre_y)?;
    let scale = match &display {
        Some(display) => display.scale_factor(),
        None => window.scale_factor()?,
    } / saved.scale;

    // The place first: crossing to a display with another scale resizes the window.
    if display.is_some() {
        window.set_position(PhysicalPosition::new(saved.x, saved.y))?;
    }
    window.set_size(PhysicalSize::new(
        (f64::from(saved.width) * scale).round() as u32,
        (f64::from(saved.height) * scale).round() as u32,
    ))?;
    Ok(display.is_some())
}

// Moves the window to the display under the pointer, unless it is already there.
pub fn place(window: &WebviewWindow, first: bool) {
    let _ = try_place(window, first);
}

fn try_place(window: &WebviewWindow, first: bool) -> tauri::Result<()> {
    let app = window.app_handle();
    let pointer = app.cursor_position()?;
    let Some(target) = app.monitor_from_point(pointer.x, pointer.y)? else {
        return Ok(());
    };

    let position = window.outer_position()?;
    let size = window.outer_size()?;
    let centre_x = f64::from(position.x) + f64::from(size.width) / 2.0;
    let centre_y = f64::from(position.y) + f64::from(size.height) / 2.0;
    let current = app.monitor_from_point(centre_x, centre_y)?;
    if !first && current.is_some_and(|monitor| monitor.position() == target.position()) {
        return Ok(());
    }

    let scale = target.scale_factor() / window.scale_factor()?;
    let area = target.work_area();
    let fits = |length: u32, room: u32| (f64::from(length) * scale).min(f64::from(room));
    let width = fits(size.width, area.size.width);
    let height = fits(size.height, area.size.height);
    let x = f64::from(area.position.x) + (f64::from(area.size.width) - width) / 2.0;
    let y = f64::from(area.position.y) + (f64::from(area.size.height) - height) * 0.4;
    window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))?;
    if width < f64::from(size.width) * scale || height < f64::from(size.height) * scale {
        window.set_size(PhysicalSize::new(
            width.round() as u32,
            height.round() as u32,
        ))?;
    }
    Ok(())
}

// tao rewrites the extended style whenever it shows the window, so the tool
// window style that keeps it out of Alt+Tab is applied after each show.
fn keep_out_of_switcher(hwnd: HWND) {
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_TOOLWINDOW.0 as isize);
    }
}
