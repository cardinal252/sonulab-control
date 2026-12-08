//! Reading a raw MIDI byte stream: no I/O, no clock, nothing about the pedal. Bytes go in one at a time and whole
//! events come out, so the same code can sit behind an OS MIDI port (which hands over whole messages), a serial
//! port at 31250 baud (which hands over arbitrary slices of the stream) or a test.
//!
//! This is not `client::MidiMessage`, which is the message a pedal controller link is *assigned* to send. This is
//! what the bridge *receives*. Channels are 1 to 16 throughout, as the rest of the bridge uses them.

/// The longest System Exclusive body kept (bytes between `F0` and `F7`). A longer one is dropped whole rather than cut.
pub const MAX_SYSEX: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MidiEvent {
    /// A note on with velocity 0 is reported as a note off, as the MIDI specification allows senders to write it.
    NoteOff {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    NoteOn {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    PolyPressure {
        channel: u8,
        note: u8,
        pressure: u8,
    },
    ControlChange {
        channel: u8,
        cc: u8,
        value: u8,
    },
    ProgramChange {
        channel: u8,
        program: u8,
    },
    ChannelPressure {
        channel: u8,
        pressure: u8,
    },
    /// `value` is 0 to 16383 with 8192 at rest.
    PitchBend {
        channel: u8,
        value: u16,
    },
    /// The bytes between `F0` and `F7`, neither included.
    SysEx(Vec<u8>),
    Clock,
    Start,
    Continue,
    Stop,
}

/// Turns bytes into events. Handles running status, real-time bytes inside other messages, System Exclusive, and
/// skips the system common messages it does not report (time code, song position, song select).
#[derive(Debug, Default)]
pub struct MidiParser {
    /// The channel status in force (running status); `None` after anything that cancels it.
    status: Option<u8>,
    data: [u8; 2],
    have: usize,
    /// Data bytes still to ignore after a system common status.
    skip: usize,
    /// The body of a System Exclusive message being read.
    sysex: Option<Vec<u8>>,
    sysex_too_long: bool,
}

/// Data bytes a channel status takes.
fn data_len(status: u8) -> usize {
    match status & 0xF0 {
        0xC0 | 0xD0 => 1,
        _ => 2,
    }
}

impl MidiParser {
    pub fn new() -> Self {
        Self::default()
    }

    /// Forget a half-read message, running status included (the port was reopened, a gap was noticed).
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    /// Feed a slice and collect what it completes.
    pub fn feed_all(&mut self, bytes: &[u8]) -> Vec<MidiEvent> {
        bytes.iter().filter_map(|&b| self.feed(b)).collect()
    }

    /// Feed one byte; at most one event is completed by any byte.
    pub fn feed(&mut self, b: u8) -> Option<MidiEvent> {
        if b >= 0xF8 {
            // Real-time bytes may land anywhere, even inside another message, and disturb nothing.
            return match b {
                0xF8 => Some(MidiEvent::Clock),
                0xFA => Some(MidiEvent::Start),
                0xFB => Some(MidiEvent::Continue),
                0xFC => Some(MidiEvent::Stop),
                _ => None,
            };
        }
        if b & 0x80 != 0 {
            return self.status_byte(b);
        }
        if let Some(body) = &mut self.sysex {
            if body.len() < MAX_SYSEX {
                body.push(b);
            } else {
                self.sysex_too_long = true;
            }
            return None;
        }
        if self.skip > 0 {
            self.skip -= 1;
            return None;
        }
        let status = self.status?;
        self.data[self.have] = b;
        self.have += 1;
        if self.have < data_len(status) {
            return None;
        }
        self.have = 0;
        Some(channel_event(status, self.data[0], self.data[1]))
    }

    fn status_byte(&mut self, b: u8) -> Option<MidiEvent> {
        // Any status byte ends a System Exclusive message: `F7` properly, anything else by cutting it short.
        let mut done = None;
        if let Some(body) = self.sysex.take() {
            if b == 0xF7 && !self.sysex_too_long {
                done = Some(MidiEvent::SysEx(body));
            }
            self.sysex_too_long = false;
        }
        self.have = 0;
        self.skip = 0;
        match b {
            0xF0 => {
                self.status = None;
                self.sysex = Some(Vec::new());
            }
            0xF1 | 0xF3 => {
                self.status = None;
                self.skip = 1;
            }
            0xF2 => {
                self.status = None;
                self.skip = 2;
            }
            // Tune request, the undefined ones and a stray end of System Exclusive.
            0xF4..=0xF7 => self.status = None,
            _ => self.status = Some(b),
        }
        done
    }
}

fn channel_event(status: u8, d0: u8, d1: u8) -> MidiEvent {
    let channel = (status & 0x0F) + 1;
    match status & 0xF0 {
        0x80 => MidiEvent::NoteOff {
            channel,
            note: d0,
            velocity: d1,
        },
        0x90 if d1 == 0 => MidiEvent::NoteOff {
            channel,
            note: d0,
            velocity: 0,
        },
        0x90 => MidiEvent::NoteOn {
            channel,
            note: d0,
            velocity: d1,
        },
        0xA0 => MidiEvent::PolyPressure {
            channel,
            note: d0,
            pressure: d1,
        },
        0xB0 => MidiEvent::ControlChange {
            channel,
            cc: d0,
            value: d1,
        },
        0xC0 => MidiEvent::ProgramChange {
            channel,
            program: d0,
        },
        0xD0 => MidiEvent::ChannelPressure {
            channel,
            pressure: d0,
        },
        _ => MidiEvent::PitchBend {
            channel,
            value: u16::from(d0) | (u16::from(d1) << 7),
        },
    }
}

/// Joins a 14-bit controller: CC 0 to 31 carries the high 7 bits and CC 32 to 63 the low 7 of the same controller.
/// Feed every control change; a pair completes when the low half arrives after the high half on the same channel.
/// Returns `(channel, controller 0-31, value 0-16383)`. The high half alone is still an ordinary 7-bit event for
/// whoever wants it, so this never hides anything.
#[derive(Debug, Default)]
pub struct Cc14 {
    high: [[Option<u8>; 32]; 16],
}

impl Cc14 {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn feed(&mut self, channel: u8, cc: u8, value: u8) -> Option<(u8, u8, u16)> {
        let ch = usize::from(channel.checked_sub(1)?);
        if ch >= 16 {
            return None;
        }
        match cc {
            0..=31 => {
                self.high[ch][usize::from(cc)] = Some(value);
                None
            }
            32..=63 => {
                let c = cc - 32;
                let hi = self.high[ch][usize::from(c)]?;
                Some((channel, c, (u16::from(hi) << 7) | u16::from(value)))
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(bytes: &[u8]) -> Vec<MidiEvent> {
        MidiParser::new().feed_all(bytes)
    }

    #[test]
    fn every_channel_message_kind_is_read_with_channels_from_one() {
        use MidiEvent::*;
        assert_eq!(
            parse(&[
                0x80, 60, 5, 0x91, 61, 100, 0xA2, 62, 7, 0xB3, 40, 127, 0xC4, 9, 0xD5, 33, 0xE6,
                0x00, 0x40
            ]),
            vec![
                NoteOff {
                    channel: 1,
                    note: 60,
                    velocity: 5
                },
                NoteOn {
                    channel: 2,
                    note: 61,
                    velocity: 100
                },
                PolyPressure {
                    channel: 3,
                    note: 62,
                    pressure: 7
                },
                ControlChange {
                    channel: 4,
                    cc: 40,
                    value: 127
                },
                ProgramChange {
                    channel: 5,
                    program: 9
                },
                ChannelPressure {
                    channel: 6,
                    pressure: 33
                },
                PitchBend {
                    channel: 7,
                    value: 8192
                },
            ]
        );
    }

    #[test]
    fn pitch_bend_spans_its_full_range() {
        assert_eq!(
            parse(&[0xE0, 0, 0]),
            vec![MidiEvent::PitchBend {
                channel: 1,
                value: 0
            }]
        );
        assert_eq!(
            parse(&[0xEF, 0x7F, 0x7F]),
            vec![MidiEvent::PitchBend {
                channel: 16,
                value: 16383
            }]
        );
    }

    #[test]
    fn a_note_on_with_velocity_zero_is_a_note_off() {
        assert_eq!(
            parse(&[0x90, 60, 0]),
            vec![MidiEvent::NoteOff {
                channel: 1,
                note: 60,
                velocity: 0
            }]
        );
    }

    #[test]
    fn running_status_repeats_the_last_channel_status() {
        assert_eq!(
            parse(&[0xB0, 1, 10, 2, 20, 3, 30, 0xC0, 5, 6]),
            vec![
                MidiEvent::ControlChange {
                    channel: 1,
                    cc: 1,
                    value: 10
                },
                MidiEvent::ControlChange {
                    channel: 1,
                    cc: 2,
                    value: 20
                },
                MidiEvent::ControlChange {
                    channel: 1,
                    cc: 3,
                    value: 30
                },
                MidiEvent::ProgramChange {
                    channel: 1,
                    program: 5
                },
                MidiEvent::ProgramChange {
                    channel: 1,
                    program: 6
                },
            ]
        );
    }

    #[test]
    fn a_message_split_across_feeds_is_completed_by_the_last_byte() {
        let mut p = MidiParser::new();
        assert_eq!(p.feed_all(&[0xB2, 40]), vec![]);
        assert_eq!(
            p.feed_all(&[100]),
            vec![MidiEvent::ControlChange {
                channel: 3,
                cc: 40,
                value: 100
            }]
        );
    }

    #[test]
    fn real_time_bytes_inside_a_message_do_not_break_it() {
        assert_eq!(
            parse(&[0xB0, 0xF8, 7, 0xFA, 99, 0xFC]),
            vec![
                MidiEvent::Clock,
                MidiEvent::Start,
                MidiEvent::ControlChange {
                    channel: 1,
                    cc: 7,
                    value: 99
                },
                MidiEvent::Stop,
            ]
        );
        assert_eq!(parse(&[0xFB, 0xFE, 0xFF]), vec![MidiEvent::Continue]);
    }

    #[test]
    fn sysex_is_returned_whole_and_cancels_running_status() {
        assert_eq!(
            parse(&[0xF0, 0x7D, 1, 2, 3, 0xF7]),
            vec![MidiEvent::SysEx(vec![0x7D, 1, 2, 3])]
        );
        // data after the end has no status to belong to
        assert_eq!(
            parse(&[0xB0, 1, 2, 0xF0, 9, 0xF7, 1, 2]),
            vec![
                MidiEvent::ControlChange {
                    channel: 1,
                    cc: 1,
                    value: 2
                },
                MidiEvent::SysEx(vec![9]),
            ]
        );
        // real-time inside a dump does not end it
        assert_eq!(
            parse(&[0xF0, 1, 0xF8, 2, 0xF7]),
            vec![MidiEvent::Clock, MidiEvent::SysEx(vec![1, 2])]
        );
    }

    #[test]
    fn sysex_cut_short_by_another_status_is_dropped_and_the_new_message_is_read() {
        assert_eq!(
            parse(&[0xF0, 1, 2, 0xB0, 5, 6]),
            vec![MidiEvent::ControlChange {
                channel: 1,
                cc: 5,
                value: 6
            }]
        );
    }

    #[test]
    fn a_sysex_longer_than_the_limit_is_dropped_whole_and_the_next_one_is_fine() {
        let mut bytes = vec![0xF0];
        bytes.extend(std::iter::repeat_n(1u8, MAX_SYSEX + 10));
        bytes.push(0xF7);
        bytes.extend([0xF0, 2, 0xF7]);
        assert_eq!(parse(&bytes), vec![MidiEvent::SysEx(vec![2])]);
    }

    #[test]
    fn system_common_messages_are_skipped_with_their_data() {
        // time code (1 data byte), song position (2), song select (1), tune request, then a real message
        assert_eq!(
            parse(&[0xF1, 5, 0xF2, 1, 2, 0xF3, 3, 0xF6, 0xB0, 1, 1]),
            vec![MidiEvent::ControlChange {
                channel: 1,
                cc: 1,
                value: 1
            }]
        );
        // they cancel running status: stray data after one is not a control change
        assert_eq!(
            parse(&[0xB0, 1, 1, 0xF1, 5, 2, 2]),
            vec![MidiEvent::ControlChange {
                channel: 1,
                cc: 1,
                value: 1
            },]
        );
    }

    #[test]
    fn data_bytes_with_no_status_are_ignored_and_a_new_status_restarts_a_half_message() {
        assert_eq!(parse(&[1, 2, 3]), vec![]);
        assert_eq!(
            parse(&[0xB0, 1, 0xC0, 9]),
            vec![MidiEvent::ProgramChange {
                channel: 1,
                program: 9
            }]
        );
    }

    #[test]
    fn reset_forgets_running_status() {
        let mut p = MidiParser::new();
        p.feed_all(&[0xB0, 1, 1]);
        p.reset();
        assert_eq!(p.feed_all(&[2, 2]), vec![]);
    }

    #[test]
    fn a_14_bit_controller_is_joined_when_the_low_half_follows_the_high() {
        let mut j = Cc14::new();
        assert_eq!(j.feed(1, 1, 0x40), None);
        assert_eq!(j.feed(1, 33, 0x05), Some((1, 1, (0x40 << 7) | 5)));
        // another channel has no high half yet, and CCs outside 0 to 63 are not part of a pair
        assert_eq!(j.feed(2, 33, 5), None);
        assert_eq!(j.feed(1, 64, 127), None);
        assert_eq!(j.feed(0, 1, 1), None);
        assert_eq!(j.feed(17, 33, 1), None);
        // a later low half reuses the high half until a new one arrives
        assert_eq!(j.feed(1, 33, 6), Some((1, 1, (0x40 << 7) | 6)));
    }
}
