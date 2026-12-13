//! Port of `lib/print/proxy.ts` — loopback TCP forwarder `127.0.0.1:8631 -> host.docker.internal:631`.

use std::io::ErrorKind;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::io::copy_bidirectional;
use tokio::net::{TcpListener, TcpStream};

pub const CUPS_PROXY_BIND_ADDR: &str = "127.0.0.1:8631";
pub const CUPS_UPSTREAM_HOST: &str = "host.docker.internal";
pub const CUPS_UPSTREAM_PORT: u16 = 631;

static PROXY_STARTED: AtomicBool = AtomicBool::new(false);

/// Start the loopback CUPS TCP forwarder idempotently (`lib/print/proxy.ts:6`).
/// Ignores `AddrInUse` if another startup path already bound `127.0.0.1:8631`.
pub async fn ensure_cups_proxy() {
    ensure_cups_proxy_with(
        CUPS_PROXY_BIND_ADDR,
        format!("{CUPS_UPSTREAM_HOST}:{CUPS_UPSTREAM_PORT}"),
    )
    .await;
}

/// Configurable version of `ensure_cups_proxy` for integration tests.
pub async fn ensure_cups_proxy_with(bind_addr: &str, upstream_addr: String) {
    if PROXY_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }

    match TcpListener::bind(bind_addr).await {
        Ok(listener) => {
            tokio::spawn(async move {
                serve_forwarder(listener, upstream_addr).await;
            });
        }
        Err(err) if err.kind() == ErrorKind::AddrInUse => {
            // Keep PROXY_STARTED = true matching lib/print/proxy.ts:23-25
        }
        Err(err) => {
            eprintln!("CUPS TCP Proxy server error: {err}");
            PROXY_STARTED.store(false, Ordering::SeqCst);
        }
    }
}

/// Run the bidirectional TCP forwarding loop on an already-bound listener.
pub async fn serve_forwarder(listener: TcpListener, upstream_addr: String) {
    while let Ok((mut inbound, _)) = listener.accept().await {
        let target = upstream_addr.clone();
        tokio::spawn(async move {
            if let Ok(mut outbound) = TcpStream::connect(&target).await {
                let _ = copy_bidirectional(&mut inbound, &mut outbound).await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn forwards_bytes_bidirectionally() {
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_addr = upstream.local_addr().unwrap().to_string();
        tokio::spawn(async move {
            if let Ok((mut sock, _)) = upstream.accept().await {
                let mut buf = [0u8; 5];
                if sock.read_exact(&mut buf).await.is_ok() {
                    let _ = sock.write_all(&buf).await;
                }
            }
        });

        let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_addr = proxy.local_addr().unwrap();
        tokio::spawn(serve_forwarder(proxy, upstream_addr));

        let mut client = TcpStream::connect(proxy_addr).await.unwrap();
        let pulse = [0x1b, 0x70, 0x00, 0x19, 0x19];
        client.write_all(&pulse).await.unwrap();
        let mut echoed = [0u8; 5];
        client.read_exact(&mut echoed).await.unwrap();
        assert_eq!(echoed, pulse);
    }
}
