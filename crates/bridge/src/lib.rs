//! WebSocket bridge between game clients and the trainer hub.

pub mod config_file;
mod server;

pub use server::{serve, spawn_config_saver};
