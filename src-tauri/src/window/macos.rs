use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSScreen, NSWindowButton};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use serde::{Deserialize, Serialize};
use tauri::{Manager, TitleBarStyle, Webview, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_nspanel::{
    CollectionBehavior, ManagerExt, PanelHandle, PanelLevel, StyleMask, WebviewWindowExt,
};

// The macro brings its own imports, so it gets its own module.
mod class {
    tauri_nspanel::tauri_panel! {
        panel!(ScratchPanel {
            config: {
                can_become_key_window: true,
                can_become_main_window: false,
                is_floating_panel: true
            }
        })
    }
}
use class::ScratchPanel;

// A non-activating panel takes the keyboard without activating spektrum, so the
// app the owner came from stays active and gets the keyboard back on hide.
pub fn build(
    builder: WebviewWindowBuilder<'_, Wry, tauri::AppHandle>,
) -> tauri::Result<WebviewWindow> {
    let window = builder
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .build()?;

    let panel = window.to_panel::<ScratchPanel>()?;
    panel.set_level(PanelLevel::Floating.value());
    panel
        .add_style_mask(StyleMask::empty().nonactivating_panel().into())
        .map_err(|error| tauri::Error::Anyhow(error.into()))?;
    panel.set_collection_behavior(
        CollectionBehavior::new()
            .full_screen_auxiliary()
            .move_to_active_space()
            .into(),
    );
    panel.set_hides_on_deactivate(false);

    let ns_panel = panel.as_panel();
    for button in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        if let Some(button) = ns_panel.standardWindowButton(button) {
            button.setHidden(true);
        }
    }
    Ok(window)
}

pub fn show(window: &WebviewWindow) {
    let Some(panel) = panel(window) else { return };
    panel.order_front_regardless();
    panel.make_key_window();
    let _ = AsRef::<Webview>::as_ref(window).set_focus();
}

// False when the panel was left on another Space, where it can still hold the key status.
pub fn on_active_space(window: &WebviewWindow) -> bool {
    panel(window).is_none_or(|panel| panel.as_panel().isOnActiveSpace())
}

pub fn hide(window: &WebviewWindow) {
    if let Some(panel) = panel(window) {
        panel.hide();
    }
}

// In points, from the bottom left of the main display.
#[derive(Serialize, Deserialize)]
pub struct Frame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub fn frame(window: &WebviewWindow) -> Option<Frame> {
    let frame = panel(window)?.as_panel().frame();
    Some(Frame {
        x: frame.origin.x,
        y: frame.origin.y,
        width: frame.size.width,
        height: frame.size.height,
    })
}

// Gives the panel its saved size, and its saved place if a display still
// holds it. Returns whether it has a place now.
pub fn restore(window: &WebviewWindow, saved: &Frame) -> bool {
    let (Some(panel), Some(mtm)) = (panel(window), MainThreadMarker::new()) else {
        return false;
    };
    if ![saved.x, saved.y, saved.width, saved.height]
        .iter()
        .all(|value| value.is_finite())
    {
        return false;
    }
    let ns_panel = panel.as_panel();
    let size = NSSize::new(
        saved.width.max(super::MIN_SIZE.0),
        saved.height.max(super::MIN_SIZE.1),
    );
    let centre = NSPoint::new(saved.x + size.width / 2.0, saved.y + size.height / 2.0);
    let on_display = NSScreen::screens(mtm)
        .into_iter()
        .any(|screen| contains(screen.frame(), centre));
    let origin = if on_display {
        NSPoint::new(saved.x, saved.y)
    } else {
        ns_panel.frame().origin
    };
    ns_panel.setFrame_display(NSRect::new(origin, size), false);
    on_display
}

// Moves the panel to the display under the pointer, unless it is already there.
pub fn place(window: &WebviewWindow, first: bool) {
    let (Some(panel), Some(mtm)) = (panel(window), MainThreadMarker::new()) else {
        return;
    };
    let ns_panel = panel.as_panel();
    let pointer = NSEvent::mouseLocation();
    let Some(target) = NSScreen::screens(mtm)
        .into_iter()
        .find(|screen| contains(screen.frame(), pointer))
    else {
        return;
    };

    let frame = ns_panel.frame();
    let centre = NSPoint::new(
        frame.origin.x + frame.size.width / 2.0,
        frame.origin.y + frame.size.height / 2.0,
    );
    if !first && contains(target.frame(), centre) {
        return;
    }

    let area = target.visibleFrame();
    let size = NSSize::new(
        frame.size.width.min(area.size.width),
        frame.size.height.min(area.size.height),
    );
    let x = area.origin.x + (area.size.width - size.width) / 2.0;
    let y = area.origin.y + (area.size.height - size.height) * 0.6;
    ns_panel.setFrame_display(NSRect::new(NSPoint::new(x.round(), y.round()), size), true);
}

fn contains(rect: NSRect, point: NSPoint) -> bool {
    point.x >= rect.origin.x
        && point.x < rect.origin.x + rect.size.width
        && point.y >= rect.origin.y
        && point.y < rect.origin.y + rect.size.height
}

fn panel(window: &WebviewWindow) -> Option<PanelHandle<Wry>> {
    window.app_handle().get_webview_panel(window.label()).ok()
}
