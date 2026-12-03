fn main() {
    tauri_build::build();

    // Workaround upstream tauri#13419 : tauri-build linke le manifeste
    // Windows (comctl32 v6) dans les seuls bins — les binaires de test
    // n'en ont pas, et crashent au chargement avec STATUS_ENTRYPOINT_NOT_FOUND
    // car TaskDialogIndirect n'existe que dans comctl32 v6 (activé par le
    // manifeste). Fix upstream mergé (PR #16320) mais non releasé en 2.6.3.
    // On embedde donc le manifeste dans les targets de test ici —
    // à retirer quand tauri-build > 2.6.3 embarque le correctif.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rerun-if-changed=windows-app-manifest.rc");
        embed_resource::compile_for_everything("windows-app-manifest.rc", embed_resource::NONE)
            .manifest_required()
            .unwrap();
    }
}
