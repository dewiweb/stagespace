// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Contournement WebKitGTK/DMABUF (tauri#9394, webkit upstream) — sous
    // Linux, le renderer dmabuf/GBM-EGL casse sur les pilotes NVIDIA
    // propriétaires et plusieurs builds webkit récents des rolling
    // releases (Manjaro/Arch) : le processus tourne, la fenêtre s'ouvre,
    // le webview reste blanc (« could not create device EGL », erreurs
    // GBM/DMABuf sur stderr). Pour un outil de régie live un écran vide
    // est catastrophique — on préfère le chemin de compositing de
    // repli (copie shm au lieu de zero-copy) qui coûte une copie de frame
    // mais rend partout. Escape hatch : STAGESPACE_WEBKIT_DMABUF=1
    // restaure le chemin rapide sur les systèmes sains ; une valeur
    // utilisateur explicite de WEBKIT_DISABLE_DMABUF_RENDERER est
    // respectée telle quelle. Doit précéder TOUT spawn de thread — à
    // passer dans un bloc unsafe le jour où le crate migre en édition
    // 2024 (set_var y devient unsafe).
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
            && std::env::var_os("STAGESPACE_WEBKIT_DMABUF").is_none()
        {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }
    stagespace_tauri::run()
}
