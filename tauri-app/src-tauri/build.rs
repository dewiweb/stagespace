fn main() {
    // Workaround upstream tauri#13419 : tauri-build linke le manifeste
    // Windows (comctl32 v6, requis par TaskDialogIndirect) dans les seuls
    // bins — les binaires de test n'en ont pas et crashent au chargement
    // avec STATUS_ENTRYPOINT_NOT_FOUND. Fix upstream mergé (PR #16320)
    // mais non releasé en 2.6.3.
    //
    // Stratégie ici (équivalent local du fix upstream) : on retire le
    // manifeste de l'embed tauri-build (new_without_app_manifest — les
    // bins gardent icône/version) et on le linke nous-mêmes dans TOUS
    // les targets via embed-resource — un seul objet, aucune duplication.
    // À simplifier quand tauri-build > 2.6.3 embarque le correctif :
    // revenir à tauri_build::build() et supprimer le bloc embed-resource.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    let windows_msvc = target_os == "windows" && target_env == "msvc";

    if windows_msvc {
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rerun-if-changed=windows-app-manifest.rc");
        embed_resource::compile_for_everything("windows-app-manifest.rc", embed_resource::NONE)
            .manifest_required()
            .unwrap();
        tauri_build::try_build(
            tauri_build::Attributes::new()
                .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest()),
        )
        .expect("tauri_build");
    } else {
        tauri_build::build();
    }
}
