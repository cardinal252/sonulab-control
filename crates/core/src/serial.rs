//! USB serial transport (CDC-ACM). Baud rate is irrelevant for the PRO's USB port.

use crate::client::Transport;
use crate::error::{Error, Result};
use crate::frame::{encode, FrameReader};
use std::io::{Read, Write};
use std::time::{Duration, Instant};

const USB_VID: u16 = 0x1d6b;
const USB_PID: u16 = 0x0104;

/// Serial ports that look like a StompStation (product name or USB IDs).
pub fn find_ports() -> Result<Vec<String>> {
    let ports = serialport::available_ports().map_err(|e| Error::Protocol(e.to_string()))?;
    Ok(ports
        .into_iter()
        .filter(|p| match &p.port_type {
            serialport::SerialPortType::UsbPort(u) => {
                u.product
                    .as_deref()
                    .is_some_and(|n| n.to_lowercase().contains("stompstation"))
                    || (u.vid == USB_VID && u.pid == USB_PID)
            }
            _ => false,
        })
        .map(|p| p.port_name)
        // macOS lists both tty.* and cu.*; prefer cu.* (no carrier wait)
        .filter(|n| !n.contains("/tty."))
        .collect())
}

pub struct SerialTransport {
    port: Box<dyn serialport::SerialPort>,
    reader: FrameReader,
    /// Give up when no byte arrives for this long.
    timeout: Duration,
}

/// Hard cap for one reply, however steadily it trickles in (the tree is ~96 KB).
const TOTAL_TIMEOUT: Duration = Duration::from_secs(90);

impl SerialTransport {
    pub fn open(path: &str) -> Result<Self> {
        let mut port = serialport::new(path, 115_200)
            .timeout(Duration::from_millis(50))
            .open()
            .map_err(|e| Error::Protocol(format!("{path}: {e}")))?;
        let _ = port.write_data_terminal_ready(true);
        let _ = port.write_request_to_send(true);
        let _ = port.clear(serialport::ClearBuffer::All);
        Ok(Self {
            port,
            reader: FrameReader::new(),
            timeout: Duration::from_secs(5),
        })
    }

    /// Open the first StompStation found.
    pub fn open_first() -> Result<Self> {
        let p = find_ports()?.into_iter().next().ok_or(Error::NoDevice)?;
        Self::open(&p)
    }
}

impl Transport for SerialTransport {
    fn request(&mut self, lines: &[String]) -> Result<String> {
        // Forget anything left from an earlier (timed-out) request, so a late reply or a
        // partial frame can never be mistaken for this request's answer.
        self.reader = FrameReader::new();
        let _ = self.port.clear(serialport::ClearBuffer::Input);
        self.port.write_all(&encode(lines))?;
        self.port.flush()?;
        let started = Instant::now();
        let mut last_data = started;
        let mut buf = [0u8; 4096];
        while last_data.elapsed() < self.timeout && started.elapsed() < TOTAL_TIMEOUT {
            match self.port.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => {
                    last_data = Instant::now();
                    // One request has one reply frame; anything after it is stale and is dropped
                    // (the next request starts from a clean reader).
                    if let Some(frame) = self.reader.push(&buf[..n])?.into_iter().next() {
                        return Ok(frame);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) => return Err(e.into()),
            }
        }
        Err(Error::Timeout)
    }
}
