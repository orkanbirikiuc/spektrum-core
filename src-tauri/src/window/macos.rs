use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSScreen, NSWindowButton};
use objc2_foundation::NSPoint;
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
    let x = area.origin.x + (area.size.width - frame.size.width) / 2.0;
    let y = area.origin.y + (area.size.height - frame.size.height) * 0.6;
    ns_panel.setFrameOrigin(NSPoint::new(x.round(), y.round()));
}

fn contains(rect: objc2_foundation::NSRect, point: NSPoint) -> bool {
    point.x >= rect.origin.x
        && point.x < rect.origin.x + rect.size.width
        && point.y >= rect.origin.y
        && point.y < rect.origin.y + rect.size.height
}

fn panel(window: &WebviewWindow) -> Option<PanelHandle<Wry>> {
    window.app_handle().get_webview_panel(window.label()).ok()
}
