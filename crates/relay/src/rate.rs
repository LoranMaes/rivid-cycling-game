//! A token bucket: a burst allowance that refills at a steady rate.

use std::time::Instant;

#[derive(Debug)]
pub struct Bucket {
    capacity: f64,
    per_second: f64,
    tokens: f64,
    filled_at: Instant,
}

impl Bucket {
    /// A full bucket holding `capacity` tokens, gaining `per_second` tokens a second.
    pub fn new(capacity: f64, per_second: f64, now: Instant) -> Self {
        Self { capacity, per_second, tokens: capacity, filled_at: now }
    }

    /// Takes one token. `false` means the sender is over its rate.
    pub fn take(&mut self, now: Instant) -> bool {
        self.take_n(1.0, now)
    }

    /// Takes `count` tokens together, or none. `false` means the sender is over its rate.
    pub fn take_n(&mut self, count: f64, now: Instant) -> bool {
        let elapsed = now.saturating_duration_since(self.filled_at).as_secs_f64();
        self.tokens = (self.tokens + elapsed * self.per_second).min(self.capacity);
        self.filled_at = now;
        if self.tokens < count {
            return false;
        }
        self.tokens -= count;
        true
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn a_burst_is_allowed_then_the_steady_rate() {
        let start = Instant::now();
        let mut bucket = Bucket::new(3.0, 2.0, start);
        assert!(bucket.take(start));
        assert!(bucket.take(start));
        assert!(bucket.take(start));
        assert!(!bucket.take(start), "the burst is spent");
        assert!(!bucket.take(start + Duration::from_millis(400)), "0.8 of a token is not a token");
        assert!(bucket.take(start + Duration::from_millis(500)));
        assert!(!bucket.take(start + Duration::from_millis(500)));
    }

    #[test]
    fn several_tokens_are_taken_together_or_not_at_all() {
        let start = Instant::now();
        let mut bucket = Bucket::new(10.0, 2.0, start);
        assert!(bucket.take_n(6.0, start));
        assert!(!bucket.take_n(6.0, start), "only 4 are left");
        assert!(bucket.take_n(4.0, start), "a refusal takes nothing");
        assert!(!bucket.take_n(2.5, start + Duration::from_secs(1)));
        assert!(bucket.take_n(2.0, start + Duration::from_secs(1)));
    }

    #[test]
    fn a_long_rest_refills_no_further_than_the_capacity() {
        let start = Instant::now();
        let mut bucket = Bucket::new(2.0, 10.0, start);
        let later = start + Duration::from_secs(3600);
        assert!(bucket.take(later));
        assert!(bucket.take(later));
        assert!(!bucket.take(later));
    }

    #[test]
    fn steady_sending_at_the_rate_never_runs_dry() {
        let start = Instant::now();
        let mut bucket = Bucket::new(5.0, 12.0, start);
        for tick in 0..600 {
            assert!(bucket.take(start + Duration::from_millis(100 * tick)), "tick {tick}");
        }
    }
}
