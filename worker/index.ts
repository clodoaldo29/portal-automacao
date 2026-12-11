// Worker in front of the whole site: every request passes here before any file of dist/ is served.
// No session: only the login pages. With a session: the portal, filtered to the person's projects; a project page or
// cover only when that project is released to the person (the admin sees all); /admin and /api/admin only for the admin.
// Links (activation, password change) are made in the admin panel and sent by the admin; no e-mail is sent from here.

import { checkPassword, hashPassword, sha256, token } from './cripto';
import { activatePage, loginPage, noAccessPage, notice, passwordPage, requestPage } from './paginas';
import {
  brDate, clean, FIELDS, inDate, need, passwordProblem, profileProblem, projectOf, safeBack, validEmail,
  visibleClients, visibleProjects, type Client, type Profile, type Project,
} from './regras';
import type { Env, User } from './tipos';

const COOKIE = 'sessao';
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Session: ends after 12 h without use, and after 30 days in any case. */
const IDLE = 12 * HOUR, MAX_AGE = 30 * DAY;
/** Activation and password links: one use, 8 h. */
const LINK_TTL = 8 * HOUR;
/** Wrong passwords: 5 in a row lock the account for 15 min; 20 from one address in 15 min stop that address. */
const LOCK_AFTER = 5, LOCK_FOR = 15 * MIN, IP_FAILS = 20;
/** Requests for access: at most 5 per address per hour. */
const IP_REQUESTS = 5;

interface Session { user: User; projects: Set<string> }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return await handle(req, env);
    } catch (e) {
      console.error(e);
      return new Response('Erro interno. Tente de novo em instantes.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },
};

async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url), path = url.pathname;
  // forms and the API only from this site's own pages
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Origem não permitida', { status: 403 });
  }
  const route = `${req.method} ${path.replace(/\/$/, '') || '/'}`;
  switch (route) {
    case 'GET /entrar': return (await session(req, env)) ? redirect(safeBack(url.searchParams.get('volta'))) : loginPage(safeBack(url.searchParams.get('volta')));
    case 'POST /entrar': return login(req, env);
    case 'GET /entrar/ativar': return activateForm(env, url.searchParams.get('t') || '');
    case 'POST /entrar/ativar': return activate(req, env);
    case 'GET /entrar/senha': return passwordForm(env, url.searchParams.get('t') || '');
    case 'POST /entrar/senha': return newPassword(req, env);
    case 'GET /entrar/solicitar': return requestPage(safeBack(url.searchParams.get('volta')), {});
    case 'POST /entrar/solicitar': return requestAccess(req, env);
    case 'POST /sair': return logout(req, env);
    case 'POST /entrar/pedir': {
      const s = await session(req, env);
      return s ? askProject(req, env, s) : redirect('/entrar');
    }
  }

  const n = need(path);
  if (n === 'publico') return env.ASSETS.fetch(req);
  const s = await session(req, env);
  if (!s) {
    if (path.startsWith('/api/')) return json({ erro: 'Entre de novo.' }, 401);
    return redirect(`/entrar?volta=${encodeURIComponent(path + url.search)}`);
  }
  if (route === 'GET /api/eu') return json({ nome: s.user.nome, email: s.user.email, admin: !!s.user.admin });
  const admin = !!s.user.admin;
  if (n === 'admin') {
    if (!admin) return path.startsWith('/api/') ? json({ erro: 'Só o administrador.' }, 403) : notice('Sem acesso', 'Esta área é só do administrador.', { href: '/', label: 'Voltar aos projetos' }, 403);
    if (path.startsWith('/api/admin/')) return adminApi(req, env, s, url);
  }
  if (typeof n === 'object' && !admin && !s.projects.has(n.projeto)) {
    if (path.startsWith('/capas/')) return new Response('Sem acesso', { status: 403 });
    const name = (await catalog(env, url)).find(p => p.id === n.projeto)?.name || n.projeto;
    const asked = await env.DB.prepare('SELECT 1 FROM pedidos WHERE usuario = ? AND projeto = ?').bind(s.user.id, n.projeto).first();
    return noAccessPage(n.projeto, name, !!asked);
  }
  // the portal's lists, cut to what this person sees
  if (path === '/projetos.json' || path === '/clientes.json') {
    const projects = visibleProjects(await catalog(env, url), admin ? '*' : s.projects);
    if (path === '/projetos.json') return json(projects, 200, { 'Cache-Control': 'no-store' });
    const all = await (await env.ASSETS.fetch(new Request(new URL('/clientes.json', url)))).json() as Client[];
    return json(visibleClients(Array.isArray(all) ? all : [], projects, admin), 200, { 'Cache-Control': 'no-store' });
  }
  if (typeof n === 'object' && req.method === 'GET' && /\/$|\.html$/.test(path)) await note(env, req, s.user, 'abriu', n.projeto);
  const res = await env.ASSETS.fetch(req);
  // pages are per person: never kept by a shared cache
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', (out.headers.get('Content-Type') || '').includes('text/html') ? 'no-store' : 'private, max-age=3600');
  return out;
}

// ---------- helpers ----------

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

const redirect = (to: string, cookie?: string) => {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store' });
  if (cookie) h.append('Set-Cookie', cookie);
  return new Response(null, { status: 303, headers: h });
};

const pepper = (env: Env) => {
  if (!env.SESSION_KEY) throw new Error('SESSION_KEY não configurada (wrangler secret put SESSION_KEY)');
  return env.SESSION_KEY;
};

const ip = (req: Request) => req.headers.get('CF-Connecting-IP') || '';

async function note(env: Env, req: Request, user: Pick<User, 'id' | 'email'> | null, evento: string, detalhe = '') {
  await env.DB.prepare('INSERT INTO registro (quando, usuario, email, evento, detalhe, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(Date.now(), user?.id ?? null, user?.email ?? null, evento, detalhe, ip(req)).run();
}

async function countFromIp(env: Env, req: Request, evento: string, since: number) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM registro WHERE ip = ? AND evento = ? AND quando > ?')
    .bind(ip(req), evento, Date.now() - since).first<{ n: number }>();
  return r?.n ?? 0;
}

/** projetos.json as published (all projects). */
async function catalog(env: Env, url: URL): Promise<Project[]> {
  const r = await env.ASSETS.fetch(new Request(new URL('/projetos.json', url)));
  const d = r.ok ? await r.json() : [];
  return Array.isArray(d) ? (d as Project[]) : [];
}

async function form(req: Request) {
  const f = await req.formData();
  return (k: string, max = 120) => clean(f.get(k), max);
}

function profileFrom(get: (k: string, max?: number) => string): Profile {
  return Object.fromEntries(FIELDS.map(f => [f, get(f, f === 'telefone' ? 40 : 120)])) as Profile;
}

// ---------- sessions ----------

function cookieOf(req: Request) {
  const m = /(?:^|;\s*)sessao=([A-Za-z0-9_-]{20,})/.exec(req.headers.get('Cookie') || '');
  return m ? m[1] : null;
}

const sessionCookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(maxAge / 1000)}`;

async function startSession(env: Env, user: User) {
  const t = token(), now = Date.now();
  await env.DB.prepare('INSERT INTO sessoes (hash, usuario, criado, visto) VALUES (?, ?, ?, ?)').bind(await sha256(t), user.id, now, now).run();
  return sessionCookie(t, MAX_AGE);
}

async function session(req: Request, env: Env): Promise<Session | null> {
  const t = cookieOf(req);
  if (!t) return null;
  const h = await sha256(t), now = Date.now();
  const row = await env.DB.prepare('SELECT s.criado AS s_criado, s.visto AS s_visto, u.* FROM sessoes s JOIN usuarios u ON u.id = s.usuario WHERE s.hash = ?')
    .bind(h).first<User & { s_criado: number; s_visto: number }>();
  if (!row) return null;
  if (row.status !== 'ativo' || !inDate(row.acesso_ate) || now - row.s_visto > IDLE || now - row.s_criado > MAX_AGE) {
    await env.DB.prepare('DELETE FROM sessoes WHERE hash = ?').bind(h).run();
    return null;
  }
  if (now - row.s_visto > 5 * MIN) await env.DB.prepare('UPDATE sessoes SET visto = ? WHERE hash = ?').bind(now, h).run();
  const { results } = await env.DB.prepare('SELECT projeto FROM acessos WHERE usuario = ?').bind(row.id).all<{ projeto: string }>();
  return { user: row, projects: new Set(results.map(r => r.projeto)) };
}

async function logout(req: Request, env: Env) {
  const t = cookieOf(req);
  if (t) await env.DB.prepare('DELETE FROM sessoes WHERE hash = ?').bind(await sha256(t)).run();
  return redirect('/entrar', sessionCookie('', 0));
}

// ---------- login ----------

async function login(req: Request, env: Env) {
  const get = await form(req);
  const email = get('email', 160).toLowerCase(), password = get('senha', 200), back = safeBack(get('volta', 500));
  const fail = (erro: string) => loginPage(back, email, { erro });
  if (await countFromIp(env, req, 'login-falha', LOCK_FOR) >= IP_FAILS) return fail('Muitas tentativas a partir desta rede. Aguarde 15 minutos.');
  const user = await env.DB.prepare('SELECT * FROM usuarios WHERE email = ?').bind(email).first<User>();
  const now = Date.now();
  if (user?.travado_ate && user.travado_ate > now) {
    return fail(`Acesso travado por excesso de tentativas. Tente de novo em ${Math.ceil((user.travado_ate - now) / MIN)} min.`);
  }
  if (!user || !(await checkPassword(password, user.senha, pepper(env)))) {
    await note(env, req, user, 'login-falha', email);
    if (user) {
      const lock = user.falhas + 1 >= LOCK_AFTER;
      await env.DB.prepare('UPDATE usuarios SET falhas = ?, travado_ate = ? WHERE id = ?').bind(lock ? 0 : user.falhas + 1, lock ? now + LOCK_FOR : null, user.id).run();
    }
    return fail('E-mail ou senha incorretos.');
  }
  if (user.status === 'pendente') return fail('Seu pedido ainda aguarda a liberação do administrador.');
  if (user.status !== 'ativo') return fail('Acesso não liberado. Fale com o administrador.');
  if (!inDate(user.acesso_ate)) return fail(`Seu acesso terminou em ${brDate(user.acesso_ate!)}. Fale com o administrador.`);
  await env.DB.prepare('UPDATE usuarios SET falhas = 0, travado_ate = NULL, ultimo = ? WHERE id = ?').bind(now, user.id).run();
  await note(env, req, user, 'login');
  return redirect(back, await startSession(env, user));
}

// ---------- single-use links ----------

async function linkUser(env: Env, t: string, tipo: 'ativar' | 'senha') {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(t)) return null;
  const h = await sha256(t);
  const row = await env.DB.prepare('SELECT l.expira AS l_expira, l.usado AS l_usado, u.* FROM links l JOIN usuarios u ON u.id = l.usuario WHERE l.hash = ? AND l.tipo = ?')
    .bind(h, tipo).first<User & { l_expira: number; l_usado: number | null }>();
  if (!row || row.l_usado || row.l_expira < Date.now()) return null;
  if (tipo === 'ativar' ? row.status !== 'convidado' : row.status !== 'ativo') return null;
  return { user: row as User, hash: h };
}

const badLink = () => notice('Link inválido ou vencido', 'Este link já foi usado ou passou das 8 horas de validade. Peça um novo ao administrador.', undefined, 410);

/** New single-use link for a person: activation while invited, password change once active. */
export async function makeLink(env: Env, user: Pick<User, 'id' | 'status'>, origin: string) {
  const tipo = user.status === 'convidado' ? 'ativar' : 'senha';
  const t = token();
  await env.DB.prepare('INSERT INTO links (hash, usuario, tipo, expira) VALUES (?, ?, ?, ?)').bind(await sha256(t), user.id, tipo, Date.now() + LINK_TTL).run();
  return { link: `${origin}/entrar/${tipo}?t=${t}`, tipo, validade: LINK_TTL };
}

async function activateForm(env: Env, t: string) {
  const l = await linkUser(env, t, 'ativar');
  return l ? activatePage(t, { email: l.user.email, ...Object.fromEntries(FIELDS.map(f => [f, l.user[f]])) }) : badLink();
}

async function activate(req: Request, env: Env) {
  const get = await form(req), t = get('t', 100);
  const l = await linkUser(env, t, 'ativar');
  if (!l) return badLink();
  const p = profileFrom(get), password = get('senha', 300), again = get('senha2', 300);
  const problem = profileProblem(p) || passwordProblem(password, again);
  if (problem) return activatePage(t, { ...p, email: l.user.email }, { erro: problem });
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE usuarios SET nome = ?, empresa = ?, funcao = ?, setor = ?, telefone = ?, senha = ?, status = 'ativo', falhas = 0, travado_ate = NULL, ultimo = ? WHERE id = ?")
      .bind(p.nome, p.empresa, p.funcao, p.setor, p.telefone, await hashPassword(password, pepper(env)), now, l.user.id),
    env.DB.prepare('UPDATE links SET usado = ? WHERE usuario = ? AND usado IS NULL').bind(now, l.user.id),
  ]);
  await note(env, req, l.user, 'ativou');
  return redirect('/', await startSession(env, { ...l.user, status: 'ativo' }));
}

async function passwordForm(env: Env, t: string) {
  const l = await linkUser(env, t, 'senha');
  return l ? passwordPage(t, l.user.email) : badLink();
}

async function newPassword(req: Request, env: Env) {
  const get = await form(req), t = get('t', 100);
  const l = await linkUser(env, t, 'senha');
  if (!l) return badLink();
  const password = get('senha', 300), problem = passwordProblem(password, get('senha2', 300));
  if (problem) return passwordPage(t, l.user.email, { erro: problem });
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE usuarios SET senha = ?, falhas = 0, travado_ate = NULL, ultimo = ? WHERE id = ?').bind(await hashPassword(password, pepper(env)), now, l.user.id),
    env.DB.prepare('UPDATE links SET usado = ? WHERE usuario = ? AND usado IS NULL').bind(now, l.user.id),
    env.DB.prepare('DELETE FROM sessoes WHERE usuario = ?').bind(l.user.id),
  ]);
  await note(env, req, l.user, 'trocou-senha');
  if (!inDate(l.user.acesso_ate)) return notice('Senha salva', `Seu acesso terminou em ${brDate(l.user.acesso_ate!)}. Fale com o administrador.`);
  return redirect('/', await startSession(env, l.user));
}

// ---------- requests for access ----------

async function requestAccess(req: Request, env: Env) {
  const get = await form(req), back = safeBack(get('volta', 500));
  const email = get('email', 160).toLowerCase(), p = profileFrom(get), password = get('senha', 300);
  const sent = () => notice('Pedido enviado', 'O administrador recebeu o seu pedido. Quando o acesso for liberado, você entra com o e-mail e a senha que acabou de criar.');
  if (get('site')) return sent(); // the hidden field: only robots fill it in
  const vals = { ...p, email };
  if (await countFromIp(env, req, 'pedido', HOUR) >= IP_REQUESTS) return requestPage(back, vals, { erro: 'Muitos pedidos a partir desta rede. Tente de novo mais tarde.' });
  const problem = (validEmail(email) ? null : 'Confira o e-mail.') || profileProblem(p) || passwordProblem(password, get('senha2', 300));
  if (problem) return requestPage(back, vals, { erro: problem });
  const had = await env.DB.prepare('SELECT status FROM usuarios WHERE email = ?').bind(email).first<{ status: string }>();
  if (had) {
    return notice(had.status === 'pendente' ? 'Pedido já enviado' : 'E-mail já cadastrado',
      had.status === 'pendente' ? 'Já existe um pedido com este e-mail; ele aguarda a liberação do administrador.' : 'Este e-mail já tem cadastro. Entre com a sua senha ou fale com o administrador.',
      { href: `/entrar?volta=${encodeURIComponent(back)}`, label: 'Ir para a entrada' });
  }
  const now = Date.now();
  const row = await env.DB.prepare("INSERT INTO usuarios (email, nome, empresa, funcao, setor, telefone, senha, status, criado) VALUES (?, ?, ?, ?, ?, ?, ?, 'pendente', ?) RETURNING id")
    .bind(email, p.nome, p.empresa, p.funcao, p.setor, p.telefone, await hashPassword(password, pepper(env)), now).first<{ id: number }>();
  const project = projectOf(back);
  if (row && project) await env.DB.prepare('INSERT OR IGNORE INTO pedidos (usuario, projeto, criado) VALUES (?, ?, ?)').bind(row.id, project, now).run();
  await note(env, req, row ? { id: row.id, email } : null, 'pedido', project || '');
  return sent();
}

/** Someone already in asks for a project they cannot see. */
async function askProject(req: Request, env: Env, s: Session) {
  const get = await form(req), project = get('projeto', 80).toLowerCase();
  if (project) {
    await env.DB.prepare('INSERT OR IGNORE INTO pedidos (usuario, projeto, criado) VALUES (?, ?, ?)').bind(s.user.id, project, Date.now()).run();
    await note(env, req, s.user, 'pedido', project);
  }
  return notice('Pedido enviado', 'O administrador recebeu o seu pedido. O projeto aparece no portal assim que for liberado.', { href: '/', label: 'Voltar aos projetos' });
}

// ---------- admin API ----------

async function adminApi(req: Request, env: Env, s: Session, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/$/, '');
  const db = env.DB, now = Date.now();
  const known = new Set((await catalog(env, url)).map(p => p.id));
  const body = async () => (req.method === 'GET' ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>));
  const projectsIn = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).toLowerCase()).filter(x => known.has(x)))];
  const untilIn = (v: unknown) => {
    const d = clean(v, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  };
  const setProjects = (id: number, list: string[]) => [
    db.prepare('DELETE FROM acessos WHERE usuario = ?').bind(id),
    ...list.map(p => db.prepare('INSERT INTO acessos (usuario, projeto) VALUES (?, ?)').bind(id, p)),
  ];

  if (req.method === 'GET' && path === '/api/admin/estado') {
    const users = (await db.prepare('SELECT id, email, nome, empresa, funcao, setor, telefone, admin, status, acesso_ate, criado, ultimo, travado_ate FROM usuarios ORDER BY criado DESC').all()).results;
    const grants = (await db.prepare('SELECT usuario, projeto FROM acessos').all<{ usuario: number; projeto: string }>()).results;
    const asks = (await db.prepare('SELECT usuario, projeto, criado FROM pedidos ORDER BY criado').all<{ usuario: number; projeto: string }>()).results;
    return json({
      eu: s.user.id,
      usuarios: users.map(u => ({
        ...u,
        projetos: grants.filter(g => g.usuario === u.id).map(g => g.projeto),
        pedidos: asks.filter(a => a.usuario === u.id).map(a => a.projeto),
      })),
      projetos: (await catalog(env, url)).map(p => ({ id: p.id, name: p.name, client: p.client, status: p.status })),
    });
  }
  if (req.method === 'GET' && path === '/api/admin/registro') {
    const { results } = await db.prepare('SELECT quando, email, evento, detalhe, ip FROM registro ORDER BY quando DESC LIMIT 300').all();
    return json(results);
  }
  if (req.method === 'POST' && path === '/api/admin/usuarios') {
    const b = await body(), email = clean(b.email, 160).toLowerCase();
    if (!validEmail(email)) return json({ erro: 'Confira o e-mail.' }, 400);
    if (await db.prepare('SELECT 1 FROM usuarios WHERE email = ?').bind(email).first()) return json({ erro: 'Este e-mail já está cadastrado.' }, 409);
    const p = Object.fromEntries(FIELDS.map(f => [f, clean(b[f], f === 'telefone' ? 40 : 120) || null])) as Record<string, string | null>;
    const row = await db.prepare("INSERT INTO usuarios (email, nome, empresa, funcao, setor, telefone, acesso_ate, status, criado) VALUES (?, ?, ?, ?, ?, ?, ?, 'convidado', ?) RETURNING id")
      .bind(email, p.nome, p.empresa, p.funcao, p.setor, p.telefone, untilIn(b.acesso_ate), now).first<{ id: number }>();
    await db.batch(setProjects(row!.id, projectsIn(b.projetos)));
    await note(env, req, s.user, 'admin-cadastrou', email);
    return json({ id: row!.id, ...(await makeLink(env, { id: row!.id, status: 'convidado' }, url.origin)) }, 201);
  }
  const m = /^\/api\/admin\/usuarios\/(\d+)(?:\/([a-z]+))?$/.exec(path);
  if (!m) return json({ erro: 'Rota desconhecida.' }, 404);
  const id = Number(m[1]), action = m[2] || '';
  const u = await db.prepare('SELECT * FROM usuarios WHERE id = ?').bind(id).first<User>();
  if (!u) return json({ erro: 'Usuário não encontrado.' }, 404);
  const self = u.id === s.user.id;

  if (req.method === 'PUT' && !action) {
    const b = await body();
    const p = Object.fromEntries(FIELDS.map(f => [f, b[f] === undefined ? (u[f] as string | null) : clean(b[f], f === 'telefone' ? 40 : 120) || null]));
    const until = b.acesso_ate === undefined ? u.acesso_ate : untilIn(b.acesso_ate);
    await db.batch([
      db.prepare('UPDATE usuarios SET nome = ?, empresa = ?, funcao = ?, setor = ?, telefone = ?, acesso_ate = ? WHERE id = ?')
        .bind(p.nome, p.empresa, p.funcao, p.setor, p.telefone, until, id),
      ...(b.projetos === undefined ? [] : setProjects(id, projectsIn(b.projetos))),
    ]);
    await note(env, req, s.user, 'admin-editou', u.email);
    return json({ ok: true });
  }
  if (req.method === 'POST' && action === 'aprovar') {
    const b = await body(), list = projectsIn(b.projetos);
    await db.batch([
      ...setProjects(id, list),
      db.prepare('DELETE FROM pedidos WHERE usuario = ?').bind(id),
      db.prepare(`UPDATE usuarios SET status = ?, acesso_ate = ? WHERE id = ?`)
        .bind(u.status === 'pendente' ? 'ativo' : u.status, b.acesso_ate === undefined ? u.acesso_ate : untilIn(b.acesso_ate), id),
    ]);
    await note(env, req, s.user, 'admin-aprovou', `${u.email}: ${list.join(', ')}`);
    return json({ ok: true });
  }
  if (req.method === 'POST' && action === 'recusar') {
    await db.batch([
      db.prepare('DELETE FROM pedidos WHERE usuario = ?').bind(id),
      ...(u.status === 'pendente' ? [db.prepare("UPDATE usuarios SET status = 'recusado' WHERE id = ?").bind(id)] : []),
    ]);
    await note(env, req, s.user, 'admin-recusou', u.email);
    return json({ ok: true });
  }
  if (req.method === 'POST' && action === 'bloquear') {
    if (self) return json({ erro: 'Você não pode bloquear o próprio usuário.' }, 400);
    const block = !!(await body()).bloquear;
    if (block === (u.status === 'bloqueado')) return json({ ok: true });
    // unblocked: back to active if they had a password, else back to invited
    await db.batch([
      db.prepare('UPDATE usuarios SET status = ?, falhas = 0, travado_ate = NULL WHERE id = ?').bind(block ? 'bloqueado' : u.senha ? 'ativo' : 'convidado', id),
      ...(block ? [db.prepare('DELETE FROM sessoes WHERE usuario = ?').bind(id)] : []),
    ]);
    await note(env, req, s.user, block ? 'admin-bloqueou' : 'admin-desbloqueou', u.email);
    return json({ ok: true });
  }
  if (req.method === 'POST' && action === 'link') {
    if (u.status !== 'convidado' && u.status !== 'ativo') return json({ erro: 'Libere ou desbloqueie o usuário antes de gerar um link.' }, 400);
    await note(env, req, s.user, 'admin-gerou-link', u.email);
    return json(await makeLink(env, u, url.origin));
  }
  if (req.method === 'DELETE' && !action) {
    if (self) return json({ erro: 'Você não pode excluir o próprio usuário.' }, 400);
    await db.batch([
      db.prepare('DELETE FROM sessoes WHERE usuario = ?').bind(id),
      db.prepare('DELETE FROM links WHERE usuario = ?').bind(id),
      db.prepare('DELETE FROM acessos WHERE usuario = ?').bind(id),
      db.prepare('DELETE FROM pedidos WHERE usuario = ?').bind(id),
      db.prepare('DELETE FROM usuarios WHERE id = ?').bind(id),
    ]);
    await note(env, req, s.user, 'admin-excluiu', u.email);
    return json({ ok: true });
  }
  return json({ erro: 'Rota desconhecida.' }, 404);
}
