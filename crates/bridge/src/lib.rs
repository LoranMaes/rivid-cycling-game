//! WebSocket bridge between game clients and the trainer hub.

pub mod config_file;
mod server;

pub use server::{Origins, parse_origin, serve, serve_with_origins, spawn_config_saver};
