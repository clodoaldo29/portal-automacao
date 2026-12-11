// First administrators of the portal (the panel needs an admin to exist), straight in the D1 database:
//   node scripts/admin-inicial.mjs <email> [<email> ...] [--local] [--site https://endereço-do-portal]
// Each e-mail becomes an admin and gets a single-use link (8 h): activation for a new person, password change for
// one already active. The password is made by the person on that link; it never goes through this script.
// --local works on the local copy of the database (npx wrangler dev); without it, on the one at Cloudflare.

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const local = args.includes('--local');
const siteAt = args.indexOf('--site');
const site = (siteAt >= 0 ? args[siteAt + 1] : local ? 'http://localhost:8787' : '').replace(/\/$/, '');
const emails = args.filter((a, i) => !a.startsWith('--') && !(siteAt >= 0 && i === siteAt + 1)).map(e => e.trim().toLowerCase());
if (!emails.length) {
  console.error('Uso: node scripts/admin-inicial.mjs <email> [<email> ...] [--local] [--site https://endereço-do-portal]');
  process.exit(1);
}
for (const e of emails) {
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)) { console.error(`E-mail inválido: ${e}`); process.exit(1); }
}

const dir = mkdtempSync(join(tmpdir(), 'admin-inicial-'));
function d1(sql) {
  const file = join(dir, 'q.sql');
  writeFileSync(file, sql);
  // wrangler's own script run by node: no shell in between
  const wrangler = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const r = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'portal-automacao-acesso', local ? '--local' : '--remote', '--file', file, '--json'], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('wrangler d1 execute falhou'); }
  // with --remote and --file wrangler prints upload progress before the JSON
  return JSON.parse(r.stdout.slice(r.stdout.search(/^\[/m)));
}

try {
  const now = Date.now(), expires = now + 8 * 3600e3;
  for (const email of emails) {
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    // e-mails were checked above (letters, digits and . _ % + - @ only), so they go in the SQL as they are
    d1(`
INSERT INTO usuarios (email, admin, status, criado) VALUES ('${email}', 1, 'convidado', ${now})
  ON CONFLICT(email) DO UPDATE SET admin = 1,
    status = CASE WHEN status IN ('ativo', 'convidado') THEN status WHEN senha IS NULL THEN 'convidado' ELSE 'ativo' END;
INSERT INTO links (hash, usuario, tipo, expira)
  SELECT '${hash}', id, CASE status WHEN 'convidado' THEN 'ativar' ELSE 'senha' END, ${expires} FROM usuarios WHERE email = '${email}';`);
    // the status in a call of its own (with --remote and --file, wrangler does not return the rows of a SELECT)
    const out2 = d1(`SELECT status FROM usuarios WHERE email = '${email}';`);
    // the status comes from the SELECT, wherever wrangler puts its rows (one result per statement, or only the last)
    const status = out2.flatMap(r => r.results || []).find(r => r && 'status' in r)?.status;
    if (!status) throw new Error(`Não foi possível ler a situação de ${email}`);
    const kind = status === 'convidado' ? 'ativar' : 'senha';
    console.log(`\n${email} (admin, ${status === 'convidado' ? 'ativar o acesso' : 'trocar a senha'}; vale 8 h, uma vez só):`);
    console.log(`  ${site || '<endereço do portal>'}/entrar/${kind}?t=${token}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
