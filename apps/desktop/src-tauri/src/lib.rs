//! Rusuban for Mac: the web app (app.rusuban.xyz) in its own window, with what a browser tab
//! can't do: the needs-you count in the menu bar and on the Dock, native notifications, and a
//! window that hides instead of quitting so the agent stays one click away.

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_notification::NotificationExt;

const TRAY_ID: &str = "rusuban";

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// The web app reports how many things need you: shown beside the menu-bar icon and on the Dock.
#[tauri::command]
fn set_needs_you(app: AppHandle, count: u32) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let title = if count > 0 { Some(count.to_string()) } else { None };
        let _ = tray.set_title(title.as_deref());
        let _ = tray.set_tooltip(Some(if count == 1 {
            "Rusuban: 1 thing needs you".to_string()
        } else {
            format!("Rusuban: {count} things need you")
        }));
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_badge_count(if count > 0 { Some(count as i64) } else { None });
    }
}

/// A native notification for a new note or a card waiting for your OK.
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let title: String = title.chars().take(120).collect();
    let body: String = body.chars().take(400).collect();
    let _ = app.notification().builder().title(title).body(body).show();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![set_needs_you, notify])
        .setup(|app| {
            // The window has no browser toolbar: Back, Forward, Home and Reload live in a Go menu
            // (⌘[ ⌘] ⇧⌘H ⌘R), beside the standard menus that keep copy and paste working.
            let menu = Menu::default(app.handle())?;
            let go = Submenu::with_items(
                app,
                "Go",
                true,
                &[
                    &MenuItem::with_id(app, "back", "Back", true, Some("CmdOrCtrl+["))?,
                    &MenuItem::with_id(app, "forward", "Forward", true, Some("CmdOrCtrl+]"))?,
                    &MenuItem::with_id(app, "home", "Home", true, Some("CmdOrCtrl+Shift+H"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
                ],
            )?;
            menu.insert(&go, 3)?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                let js = match event.id.as_ref() {
                    "back" => "history.back()",
                    "forward" => "history.forward()",
                    "home" => "location.assign('/')",
                    "reload" => "location.reload()",
                    _ => return,
                };
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.eval(js);
                }
            });

            let open = MenuItem::with_id(app, "open", "Open Rusuban", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Rusuban", true, Some("CmdOrCtrl+Q"))?;
            let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])?;
            TrayIconBuilder::with_id(TRAY_ID)
                .icon(app.default_window_icon().cloned().expect("app icon"))
                .icon_as_template(false)
                .tooltip("Rusuban")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Rusuban in the menu bar; Quit (⌘Q) ends it.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Rusuban");

    app.run(|app, event| {
        // Clicking the Dock icon (or a notification) brings the window back.
        if let RunEvent::Reopen { .. } = event {
            show(app);
        }
    });
}
