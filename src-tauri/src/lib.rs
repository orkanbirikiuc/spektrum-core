mod agents;
mod autostart;
mod library;
mod measure;
mod rank;
mod records;
mod shortcut;
mod store;
mod sync;
mod tasks;
mod tray;
mod update;
mod window;

use tauri::Manager;

pub fn run() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    if agents::serve_if_asked(&context.config().identifier) {
        return;
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show(app);
        }))
        .plugin(shortcut::plugin())
        .plugin(update::plugin());

    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init()).menu(edit_menu);

    builder
        .invoke_handler(tauri::generate_handler![
            window::hide_window,
            measure::painted,
            store::open_session,
            store::save_buffer,
            store::save_view,
            store::set_active,
            store::save_settings,
            store::create_buffer,
            store::close_buffer,
            store::reopen_buffer,
            store::closed_buffers,
            library::find_items,
            library::item,
            library::keep_new,
            library::keep,
            library::describe_item,
            library::remove_item,
            library::open_item,
            library::rebase_copy,
            library::use_item,
            library::item_groups,
            tasks::tasks,
            tasks::add_task,
            tasks::change_task,
            tasks::place_task,
            tasks::remove_task,
            tasks::restore_task,
            tasks::task_views,
            tasks::save_task_view,
            tasks::remove_task_view,
            tasks::add_task_comment,
            tasks::remove_task_comment,
            agents::agent_command,
            sync::engine::sync_status,
            sync::engine::sync_connect,
            sync::engine::sync_disconnect,
            sync::engine::sync_now,
            sync::engine::sync_continue,
            sync::engine::sync_shown,
            shortcut::summon_shortcut,
            shortcut::set_summon_shortcut
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            app.manage(store::Store::open(&data.join("spektrum.db"))?);
            if let Some(measure) = measure::Measure::from_env(&data) {
                app.manage(measure);
            }

            let handle = app.handle();
            window::create(handle)?;
            shortcut::start(handle);
            update::start(handle);
            sync::engine::start(handle);
            agents::watch(handle);
            tray::create(handle)?;
            Ok(())
        })
        .run(context)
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
