fn main() {
    // The app's own commands, listed so the web app (a remote page) can be granted exactly these.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["set_needs_you", "notify"])),
    )
    .expect("failed to run tauri-build");
}
