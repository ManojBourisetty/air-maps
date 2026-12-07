/** Structured JSON logs (one line per event) for log aggregation; pretty in a TTY. */
const pretty = process.stdout.isTTY && process.env.LOG_FORMAT !== 'json';
function emit(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) {
  if (pretty) {
    const extra = Object.keys(fields).length ? ' ' + JSON.stringify(fields) : '';
    (level === 'error' ? console.error : console.log)(`[${level}] ${msg}${extra}`);
  } else {
    process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields }) + '\n');
  }
}
export const log = {
  info: (m: string, f?: Record<string, unknown>) => emit('info', m, f),
  warn: (m: string, f?: Record<string, unknown>) => emit('warn', m, f),
  error: (m: string, f?: Record<string, unknown>) => emit('error', m, f),
};
