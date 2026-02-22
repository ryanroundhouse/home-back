class SlidingWindowRateLimiter {
  constructor({ windowMs, maxEvents }) {
    this.windowMs = windowMs;
    this.maxEvents = maxEvents;
    this.timestamps = [];
  }

  allow(now = Date.now()) {
    const cutoff = now - this.windowMs;
    while (this.timestamps.length && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
    if (this.timestamps.length >= this.maxEvents) {
      return false;
    }
    this.timestamps.push(now);
    return true;
  }
}

module.exports = {
  SlidingWindowRateLimiter
};
