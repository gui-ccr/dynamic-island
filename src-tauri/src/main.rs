// Sem console no app instalado.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Chamado pelos hooks do Claude Code: repassa o evento e sai, sem abrir a interface.
    if std::env::args().any(|a| a == "--claude-hook") {
        dynamic_island_lib::run_claude_hook();
        return;
    }
    dynamic_island_lib::run();
}
