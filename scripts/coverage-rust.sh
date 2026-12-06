#!/usr/bin/env bash
# Rust test coverage for the whole workspace, measured with cargo-llvm-cov.
#
#   scripts/coverage-rust.sh          # summary table on stdout
#   scripts/coverage-rust.sh --html   # also writes target/llvm-cov/html/index.html
#   scripts/coverage-rust.sh --lcov   # also writes target/llvm-cov/lcov.info
#   scripts/coverage-rust.sh --json   # also writes target/llvm-cov/summary.json (used for the README badge)
#
# Needs: cargo install cargo-llvm-cov --locked  and  rustup component add llvm-tools-preview.
# With a Homebrew rustc (no rustup llvm-tools) the script falls back to Homebrew's llvm.
#
# Files excluded from the numbers, because nothing in them can run without hardware/the OS:
#   crates/core/src/ble.rs        Bluetooth LE transport (btleplug): needs a real BLE adapter and a
#                                 powered StompStation. Its pure helpers (is_stomp_name, chunks,
#                                 ble_err) are still unit tested, they just do not count here.
#   app/src-tauri/src/main.rs     two-line entry point that calls the Tauri runtime.
#   app/src-tauri/src/bridge_hw_tests.rs  the #[ignore]d MIDI-loopback / real-pedal tests included into bridge.rs's
#                                 test module; they only run by hand with an IAC port or a pedal attached.
# Left IN the numbers but not fully coverable (each spot carries a `// coverage:` comment):
#   app/src-tauri/src/lib.rs     run() builds the real Tauri app and window, so it is not covered at all.
#   app/src-tauri/src/{session,discovery,export,tuner,tone3000/mod}.rs
#                                 the #[tauri::command] wrappers are generic over the runtime and called in
#                                 src/command_tests.rs on Tauri's mock runtime; what stays uncovered is the real
#                                 window events, the system Save dialog, the scans (USB/BLE/mDNS), opening the
#                                 browser or file manager, and the sign-in's fixed callback port.
#   crates/core/src/serial.rs     opening a real USB port needs the device (the transport itself
#                                 is tested over a pseudo-terminal).
#   crates/core/src/net.rs        discover() needs a pedal announcing itself over mDNS.
#   crates/simserver/src/main.rs  main() runs forever; everything it calls is tested.
set -euo pipefail
cd "$(dirname "$0")/.."

IGNORE='(crates/core/src/ble\.rs|app/src-tauri/src/main\.rs|app/src-tauri/src/bridge_hw_tests\.rs)$'

if ! cargo llvm-cov --version >/dev/null 2>&1; then
  echo "cargo-llvm-cov is not installed: cargo install cargo-llvm-cov --locked" >&2
  exit 1
fi
if [ -z "${LLVM_COV:-}" ] && [ -x /opt/homebrew/opt/llvm/bin/llvm-cov ] \
   && [ -z "$(find "$(rustc --print sysroot)" -name llvm-cov -print -quit 2>/dev/null)" ]; then
  export LLVM_COV=/opt/homebrew/opt/llvm/bin/llvm-cov
  export LLVM_PROFDATA=/opt/homebrew/opt/llvm/bin/llvm-profdata
fi

extra=()
for a in "$@"; do
  case "$a" in
    --html) extra+=(--html) ;;
    --json) extra+=(--json --summary-only --output-path target/llvm-cov/summary.json) ;;
    --lcov) extra+=(--lcov --output-path target/llvm-cov/lcov.info) ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

mkdir -p target/llvm-cov
# A floor, so coverage cannot quietly erode: line coverage must stay at or above MIN_LINES (default 89; the
# measured figure is about 91, the rest being hardware/OS code marked `// coverage:`). Raise it as tests grow.
cargo llvm-cov --workspace --ignore-filename-regex "$IGNORE" --summary-only --fail-under-lines "${MIN_LINES:-89}"
if [ ${#extra[@]} -gt 0 ]; then
  cargo llvm-cov report --ignore-filename-regex "$IGNORE" "${extra[@]}" >/dev/null
fi
