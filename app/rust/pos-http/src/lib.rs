//! Wave 1 Axum middleware (`proxy.ts`) and core route handlers (`/api/health`, `/api/auth/*`, `/api/webhooks/qris`).

#![forbid(unsafe_code)]

pub mod headers;
pub mod proxy;
pub mod routes;
pub mod state;
