// No console window on Windows in release builds (macOS ignores this).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    rusuban_lib::run()
}
