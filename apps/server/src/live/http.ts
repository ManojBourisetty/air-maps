/**
 * Resilient HTTP for external data feeds: timeouts, exponential backoff, Retry-After for 429s,
 * and a per-host cool-down so a rate-limited provider is left alone instead of hammered.
 */
const UA = process.env.AIRMAPS_USER_AGENT ?? 'AirMaps/0.3 (+https://github.com/ManojBourisetty/air-maps)';
const coolDownUntil = new Map<string, number>();

export class FeedError extends Error {
  constructor(message: string, public status?: number, public retryAfterMs?: number) {
    super(message);
  }
}

export function hostCoolingDown(url: string, now = Date.now()): boolean {
  return (coolDownUntil.get(new URL(url).host) ?? 0) > now;
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number; retries?: number } = {}): Promise<T> {
  const res = await fetchWithRetry(url, init);
  return (await res.json()) as T;
}

export async function fetchWithRetry(url: string, init: RequestInit & { timeoutMs?: number; retries?: number } = {}): Promise<Response> {
  const host = new URL(url).host;
  const retries = init.retries ?? 2;
  if (hostCoolingDown(url)) throw new FeedError(`${host} cooling down after rate limit`, 429);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'user-agent': UA, accept: 'application/json', ...init.headers },
        signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
      });
      if (res.ok) {
        // Respect published quotas: when nearly exhausted, pause this host until the window resets.
        const remaining = Number(res.headers.get('x-ratelimit-remaining')?.split(',')[0]);
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        if (Number.isFinite(remaining) && remaining < 10 && Number.isFinite(reset)) coolDownUntil.set(host, Date.now() + Math.min(reset, 86_400) * 1000);
        return res;
      }
      if (res.status === 429 || res.status === 503) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 5 * 60_000;
        coolDownUntil.set(host, Date.now() + Math.min(wait, 6 * 3600_000));
        throw new FeedError(`${host} rate limited (HTTP ${res.status})`, res.status, wait);
      }
      lastErr = new FeedError(`${host} HTTP ${res.status}`, res.status);
      if (res.status < 500) break;
    } catch (e) {
      if (e instanceof FeedError && e.status === 429) throw e;
      lastErr = e;
    }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
  throw lastErr instanceof Error ? lastErr : new FeedError(String(lastErr));
}

/** Small helper for polling feeds with status reporting. */
export abstract class PolledFeed {
  protected timer?: NodeJS.Timeout;
  lastOk = 0;
  lastError = '';
  constructor(protected intervalMs: number) {}
  abstract poll(): Promise<void>;
  start() {
    const run = () =>
      this.poll().then(
        () => ((this.lastOk = Date.now()), (this.lastError = '')),
        (e: Error) => (this.lastError = e.message),
      );
    run();
    this.timer = setInterval(run, this.intervalMs);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }
  detail(): string | undefined {
    return this.lastError || undefined;
  }
  status(staleAfterMs = this.intervalMs * 3): 'ok' | 'degraded' | 'offline' {
    if (!this.lastOk) return this.lastError ? 'offline' : 'degraded';
    if (Date.now() - this.lastOk > staleAfterMs) return 'offline';
    return this.lastError ? 'degraded' : 'ok';
  }
}
