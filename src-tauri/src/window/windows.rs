use std::sync::atomic::{AtomicIsize, Ordering};

use tauri::{Manager, PhysicalPosition, Webview, WebviewWindow, WebviewWindowBuilder, Wry};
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
    let width = f64::from(size.width) * scale;
    let height = f64::from(size.height) * scale;
    let area = target.work_area();
    let x = f64::from(area.position.x) + (f64::from(area.size.width) - width) / 2.0;
    let y = f64::from(area.position.y) + (f64::from(area.size.height) - height) * 0.4;
    window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))
}

// tao rewrites the extended style whenever it shows the window, so the tool
// window style that keeps it out of Alt+Tab is applied after each show.
fn keep_out_of_switcher(hwnd: HWND) {
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_TOOLWINDOW.0 as isize);
    }
}
