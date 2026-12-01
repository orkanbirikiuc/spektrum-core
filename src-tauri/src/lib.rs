mod shortcut;
mod tray;
mod window;

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show(app);
        }))
        .plugin(shortcut::plugin());

    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init()).menu(edit_menu);

    builder
        .invoke_handler(tauri::generate_handler![window::hide_window])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let handle = app.handle();
            window::create(handle)?;
            let registered = shortcut::register(handle);
            tray::create(handle, registered.is_ok())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("spektrum failed to start");
}

// WKWebView only handles Cmd+X/C/V/A when the app menu carries these items.
// Undo and redo stay out so the editor's own history receives them.
#[cfg(target_os = "macos")]
fn edit_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, SubmenuBuilder};

    let app_menu = SubmenuBuilder::new(app, "spektrum").build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    MenuBuilder::new(app).items(&[&app_menu, &edit]).build()
}
