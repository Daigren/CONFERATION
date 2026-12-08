export function createRateLimiter({ windowMs = 60_000, max = 30, enabled = true } = {}) {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) hits.delete(key);
      else hits.set(key, recent);
    }
  }, windowMs);
  cleanup.unref?.();

  return (req, res, next) => {
    if (!enabled) return next();

    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= max) {
      return res.status(429).json({
        message: 'Слишком много запросов. Повторите попытку позже.',
      });
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
