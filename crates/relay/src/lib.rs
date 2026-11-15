//! A relay that lets riders in the same room see each other, chat, and set up voice calls.
//!
//! It keeps nothing: no accounts, no history. A room exists while someone is in it. The protocol
//! is described in `docs/multiplayer.md`.

mod rate;
mod rooms;
mod server;
mod text;
pub mod wire;

pub use server::{Config, DEFAULT_ALLOWED_ORIGINS, origin_allowed, serve};
