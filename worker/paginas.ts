// Login pages, written by the Worker: plain forms (no script, no file of the site), in the portal's look.

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const CSS = `
:root { --band:#0b3a6b; --band-2:#0a3260; --accent:#f2c230; --ink:#0f2238; --muted:#5a6e85; --line:#d6dfe9; --bg:#edf1f5; --link:#0f5aa8; --bad:#b03a3a; --ok:#1f7a4c; }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body { font: 15px/1.5 "Inter", "Segoe UI", Arial, sans-serif; color: var(--ink); background: var(--bg); }
header { background: linear-gradient(160deg, var(--band), var(--band-2)); color: #fff; border-bottom: 4px solid var(--accent); padding: 22px 16px; }
header div { max-width: 460px; margin: 0 auto; }
header small { font: 500 12px/1 Consolas, monospace; letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
header h1 { margin: 6px 0 0; font: 700 30px/1.05 "Barlow Semi Condensed", "Segoe UI", Arial, sans-serif; }
main { max-width: 460px; margin: 26px auto 40px; padding: 0 16px; }
.card { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 22px; box-shadow: 0 8px 22px rgba(15,34,56,.07); }
h2 { margin: 0 0 6px; font: 700 22px/1.2 "Barlow Semi Condensed", "Segoe UI", Arial, sans-serif; }
p { margin: 0 0 14px; color: var(--muted); }
label { display: block; margin: 12px 0 4px; font-weight: 600; font-size: 13.5px; }
input { width: 100%; padding: 10px 12px; border: 1px solid #b9c6d4; border-radius: 7px; font: inherit; color: inherit; background: #fff; }
input:focus { outline: 2px solid #3a86d8; outline-offset: 0; border-color: #3a86d8; }
input[readonly] { background: #f2f5f8; color: var(--muted); }
button { margin-top: 18px; width: 100%; padding: 11px; border: 0; border-radius: 7px; background: var(--band); color: #fff; font: 600 15px/1 inherit; font-family: inherit; cursor: pointer; }
button:hover { background: #0f4a87; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
.msg { padding: 10px 12px; border-radius: 7px; margin-bottom: 14px; font-size: 14px; }
.msg.erro { background: #fbeaea; color: var(--bad); border: 1px solid #f0c4c4; }
.msg.ok { background: #e7f5ee; color: var(--ok); border: 1px solid #bfe3cf; }
.links { margin-top: 16px; display: flex; justify-content: space-between; gap: 12px; font-size: 14px; flex-wrap: wrap; }
a { color: var(--link); }
.hint { font-size: 12.5px; color: var(--muted); margin-top: 4px; }
.hp { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
`;

/** Whole page: band with the portal name, then one card. */
export function page(title: string, body: string, status = 200) {
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)} · Projetos de Automação</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${CSS}</style></head>
<body><header><div><small>Portfólio · Automação industrial</small><h1>Projetos de Automação</h1></div></header>
<main><div class="card">${body}</div></main></body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const msg = (m?: { erro?: string; ok?: string }) =>
  m?.erro ? `<div class="msg erro" role="alert">${esc(m.erro)}</div>` : m?.ok ? `<div class="msg ok" role="status">${esc(m.ok)}</div>` : '';

const field = (name: string, label: string, value = '', type = 'text', extra = '') =>
  `<label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" value="${esc(value)}" ${extra}>`;

type Vals = Record<string, string | null | undefined>;

const profileFields = (v: Vals) => `
${field('nome', 'Nome completo', v.nome || '', 'text', 'required maxlength="120" autocomplete="name"')}
${field('empresa', 'Empresa', v.empresa || '', 'text', 'required maxlength="120" autocomplete="organization"')}
<div class="row"><div>${field('funcao', 'Função', v.funcao || '', 'text', 'required maxlength="120" autocomplete="organization-title"')}</div>
<div>${field('setor', 'Setor', v.setor || '', 'text', 'required maxlength="120"')}</div></div>
${field('telefone', 'Telefone', v.telefone || '', 'tel', 'required maxlength="40" autocomplete="tel"')}`;

const passwordFields = (first = 'Senha') => `
${field('senha', first, '', 'password', 'required minlength="10" autocomplete="new-password"')}
<div class="hint">Pelo menos 10 caracteres, com letras e números.</div>
${field('senha2', 'Repita a senha', '', 'password', 'required minlength="10" autocomplete="new-password"')}`;

export const loginPage = (back: string, email = '', m?: { erro?: string; ok?: string }) => page('Entrar', `
<h2>Entrar</h2><p>Use o e-mail e a senha do seu cadastro.</p>${msg(m)}
<form method="post" action="/entrar">
<input type="hidden" name="volta" value="${esc(back)}">
${field('email', 'E-mail', email, 'email', 'required autocomplete="username" autofocus')}
${field('senha', 'Senha', '', 'password', 'required autocomplete="current-password"')}
<button type="submit">Entrar</button></form>
<div class="links"><a href="/entrar/solicitar?volta=${encodeURIComponent(back)}">Não tem acesso? Solicitar</a>
<span>Esqueceu a senha? Peça um link ao administrador.</span></div>`, m?.erro ? 401 : 200);

/** Activation: the person confirms or fills in the profile and makes the password. */
export const activatePage = (t: string, v: Vals, m?: { erro?: string }) => page('Ativar acesso', `
<h2>Ativar acesso</h2><p>Confira os seus dados e crie a sua senha. Este link vale uma vez só.</p>${msg(m)}
<form method="post" action="/entrar/ativar">
<input type="hidden" name="t" value="${esc(t)}">
${field('email', 'E-mail', v.email || '', 'email', 'readonly')}
${profileFields(v)}${passwordFields()}
<button type="submit">Ativar e entrar</button></form>`, m?.erro ? 400 : 200);

export const passwordPage = (t: string, email: string, m?: { erro?: string }) => page('Nova senha', `
<h2>Nova senha</h2><p>Crie a nova senha. Este link vale uma vez só; as sessões abertas com a senha antiga são encerradas.</p>${msg(m)}
<form method="post" action="/entrar/senha">
<input type="hidden" name="t" value="${esc(t)}">
${field('email', 'E-mail', email, 'email', 'readonly autocomplete="username"')}
${passwordFields('Nova senha')}
<button type="submit">Salvar e entrar</button></form>`, m?.erro ? 400 : 200);

export const requestPage = (back: string, v: Vals, m?: { erro?: string }) => page('Solicitar acesso', `
<h2>Solicitar acesso</h2><p>Preencha os seus dados. O administrador recebe o pedido e libera os projetos; até lá o acesso fica bloqueado.</p>${msg(m)}
<form method="post" action="/entrar/solicitar">
<input type="hidden" name="volta" value="${esc(back)}">
<div class="hp" aria-hidden="true"><label for="site">Site</label><input id="site" name="site" tabindex="-1" autocomplete="off"></div>
${field('email', 'E-mail', v.email || '', 'email', 'required maxlength="160" autocomplete="email"')}
${profileFields(v)}${passwordFields()}
<button type="submit">Enviar pedido</button></form>
<div class="links"><a href="/entrar?volta=${encodeURIComponent(back)}">Já tenho cadastro: entrar</a></div>`, m?.erro ? 400 : 200);

/** A short message with a way out. */
export const notice = (title: string, text: string, link: { href: string; label: string } = { href: '/entrar', label: 'Ir para a entrada' }, status = 200) =>
  page(title, `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="links"><a href="${esc(link.href)}">${esc(link.label)}</a></div>`, status);

/** Logged in, but the project is not released to this person: ask for it. */
export const noAccessPage = (project: string, name: string, asked: boolean) => page('Sem acesso', `
<h2>Sem acesso a este projeto</h2>
<p>${asked ? `Seu pedido de acesso a <b>${esc(name)}</b> já está com o administrador.` : `O projeto <b>${esc(name)}</b> não está liberado para o seu usuário.`}</p>
${asked ? '' : `<form method="post" action="/entrar/pedir"><input type="hidden" name="projeto" value="${esc(project)}"><button type="submit">Pedir acesso a este projeto</button></form>`}
<div class="links"><a href="/">Voltar aos projetos</a></div>`, 403);
