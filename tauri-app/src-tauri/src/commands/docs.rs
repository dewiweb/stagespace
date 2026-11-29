//! Ouverture de la documentation en ligne dans le navigateur système.
use crate::commands::error::IpcError;

/// URL canonique du manuel en ligne — constante compilée, pas un
/// paramètre de la commande : aucune surface d'injection d'URL
/// arbitraire côté frontend (le webview reste confiné au local sinon).
pub const DOCS_URL: &str = "https://dewiweb.github.io/stagespace/";

/// `open_documentation` — ouvre le manuel en ligne dans le navigateur
/// système (Help → Documentation). Le frontend navigateur utilise
/// `window.open` à la place : dans le webview desktop, `window.open`
/// resterait prisonnier du webview (pas de chrome, pas de navigation).
#[tauri::command]
pub fn open_documentation() -> Result<(), IpcError> {
    open_in_browser(DOCS_URL).map_err(IpcError::internal)
}

#[cfg(target_os = "linux")]
fn open_in_browser(url: &str) -> Result<(), String> {
    spawn_opener("xdg-open", &[url])
}

#[cfg(target_os = "macos")]
fn open_in_browser(url: &str) -> Result<(), String> {
    spawn_opener("open", &[url])
}

#[cfg(target_os = "windows")]
fn open_in_browser(url: &str) -> Result<(), String> {
    // `start` interprète le premier argument quoté comme un titre de
    // fenêtre — le "" vide est requis pour que l'URL soit ouverte.
    spawn_opener("cmd", &["/c", "start", "", url])
}

fn spawn_opener(program: &str, args: &[&str]) -> Result<(), String> {
    std::process::Command::new(program)
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("failed to launch browser via '{program}': {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn docs_url_is_canonical_https() {
        assert!(DOCS_URL.starts_with("https://"));
        assert!(DOCS_URL.contains("dewiweb.github.io/stagespace"));
        assert!(DOCS_URL.ends_with('/'));
    }
}
