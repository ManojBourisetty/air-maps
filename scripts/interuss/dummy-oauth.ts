/**
 * Minimal stand-in for InterUSS "dummy-oauth": issues RS256 JWTs for any scope/audience, for local testing only.
 * GET /token?grant_type=client_credentials&scope=…&intended_audience=…&issuer=…
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [keyFile, port = '8085'] = process.argv.slice(2);
const key = readFileSync(keyFile, 'utf8');
const b64 = (x: object | Buffer) => (Buffer.isBuffer(x) ? x : Buffer.from(JSON.stringify(x))).toString('base64url');

createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  if (u.pathname !== '/token') return void res.writeHead(404).end();
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: u.searchParams.get('issuer') ?? 'dummy', sub: u.searchParams.get('sub') ?? 'air-maps',
    aud: u.searchParams.get('intended_audience') ?? 'localhost', scope: u.searchParams.get('scope') ?? '',
    iat: now, nbf: now - 5, exp: now + 3600, jti: Math.random().toString(36).slice(2),
  };
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const body = b64(claims);
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ access_token: `${head}.${body}.${b64(sig)}`, token_type: 'Bearer', expires_in: 3600 }));
}).listen(Number(port), () => console.log(`dummy oauth on :${port}`));
