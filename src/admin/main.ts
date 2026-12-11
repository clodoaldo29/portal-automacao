// Admin panel: people, the projects released to each one, requests waiting and the log (API in worker/index.ts).

interface Project { id: string; name?: string; client?: string; status?: string }
interface User {
  id: number; email: string; nome: string | null; empresa: string | null; funcao: string | null; setor: string | null; telefone: string | null;
  admin: number; status: 'convidado' | 'pendente' | 'ativo' | 'bloqueado' | 'recusado'; acesso_ate: string | null;
  criado: number; ultimo: number | null; travado_ate: number | null; projetos: string[]; pedidos: string[];
}
interface State { eu: number; usuarios: User[]; projetos: Project[] }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...kids: (Node | string | null)[]) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const k of kids) if (k !== null) e.append(k);
  return e;
}

const STATUS: Record<User['status'], string> = { convidado: 'Convidado', pendente: 'Pendente', ativo: 'Ativo', bloqueado: 'Bloqueado', recusado: 'Recusado' };
const EVENTS: Record<string, string> = {
  login: 'Entrou', 'login-falha': 'Senha errada', ativou: 'Ativou o acesso', 'trocou-senha': 'Trocou a senha', abriu: 'Abriu o projeto',
  pedido: 'Pediu acesso', 'admin-cadastrou': 'Admin cadastrou', 'admin-editou': 'Admin editou', 'admin-aprovou': 'Admin liberou',
  'admin-recusou': 'Admin recusou', 'admin-bloqueou': 'Admin bloqueou', 'admin-desbloqueou': 'Admin desbloqueou',
  'admin-gerou-link': 'Admin gerou link', 'admin-excluiu': 'Admin excluiu',
};
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const brDate = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—');
const today = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

let state: State = { eu: 0, usuarios: [], projetos: [] };
const projectName = (id: string) => state.projetos.find(p => p.id === id)?.name || id;

async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.href = `/entrar?volta=${encodeURIComponent(location.pathname)}`; throw new Error('sessão'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { erro?: string }).erro || `Erro ${r.status}`);
  return data as T;
}

// ---------- tabs ----------
const TABS = ['usuarios', 'pendentes', 'registro'] as const;
function showTab(t: (typeof TABS)[number]) {
  for (const x of TABS) {
    $(`t-${x}`).setAttribute('aria-selected', String(x === t));
    $(`p-${x}`).hidden = x !== t;
  }
  if (t === 'registro') loadLog();
}
TABS.forEach(t => { $(`t-${t}`).onclick = () => showTab(t); });

// ---------- projects picker (grouped by client; a client box only helps to tick all its current projects) ----------
function picker(box: HTMLElement, checked: Set<string>, asked: Set<string> = new Set()) {
  box.textContent = '';
  const clients = [...new Set(state.projetos.map(p => p.client || 'Sem cliente'))];
  for (const c of clients) {
    const own = state.projetos.filter(p => (p.client || 'Sem cliente') === c);
    const all = el('input', { type: 'checkbox' });
    const list = el('div', { className: 'list' });
    const boxes = own.map(p => {
      const cb = el('input', { type: 'checkbox', value: p.id, checked: checked.has(p.id) || asked.has(p.id) });
      list.append(el('label', { className: asked.has(p.id) ? 'asked' : '' }, cb, p.name || p.id));
      return cb;
    });
    const sync = () => { const n = boxes.filter(b => b.checked).length; all.checked = n === boxes.length; all.indeterminate = n > 0 && n < boxes.length; };
    boxes.forEach(b => b.addEventListener('change', sync));
    all.addEventListener('change', () => { boxes.forEach(b => { b.checked = all.checked; }); sync(); });
    sync();
    box.append(el('fieldset', {}, el('legend', {}, el('label', { title: 'Marca os projetos atuais deste cliente; projetos novos são liberados um a um' }, all, c)), list));
  }
}
const picked = (box: HTMLElement) => [...box.querySelectorAll<HTMLInputElement>('.list input:checked')].map(b => b.value);

// ---------- users ----------
function renderUsers() {
  const q = $<HTMLInputElement>('q').value.trim().toLowerCase();
  const body = $('users');
  body.textContent = '';
  const list = state.usuarios.filter(u => !q || [u.nome, u.email, u.empresa, u.funcao, u.setor].join(' ').toLowerCase().includes(q));
  for (const u of list) {
    const expired = u.acesso_ate && u.acesso_ate < today();
    const status = el('td', {}, el('span', { className: `chip ${u.status}`, textContent: STATUS[u.status] }));
    if (u.admin) status.append(' ', el('span', { className: 'chip admin', textContent: 'Admin' }));
    if (u.travado_ate && u.travado_ate > Date.now()) status.append(el('small', { textContent: 'travado por senha errada' }));
    const names = u.projetos.map(projectName);
    const acts = el('td', { className: 'acts' });
    const btn = (label: string, fn: () => void, cls = '') => acts.append(el('button', { textContent: label, className: cls, onclick: fn }));
    btn('Editar', () => openUser(u));
    if (u.status === 'convidado' || u.status === 'ativo') btn(u.status === 'convidado' ? 'Link de ativação' : 'Link de senha', () => newLink(u));
    if (u.id !== state.eu) {
      if (u.status === 'bloqueado') btn('Desbloquear', () => act(u, 'bloquear', { bloquear: false }));
      else if (u.status !== 'pendente') btn('Bloquear', () => act(u, 'bloquear', { bloquear: true }));
      btn('Excluir', () => remove(u), 'danger');
    }
    body.append(el('tr', {},
      el('td', {}, u.nome || '(a preencher)', el('small', { textContent: u.email })),
      el('td', {}, u.empresa || '—', el('small', { textContent: [u.funcao, u.setor].filter(Boolean).join(' · ') })),
      status,
      el('td', { title: names.join('\n') }, u.admin ? 'Todos (admin)' : String(names.length), u.admin ? null : el('small', { textContent: names.slice(0, 2).join(', ') + (names.length > 2 ? '…' : '') })),
      el('td', {}, brDate(u.acesso_ate), expired ? el('small', { textContent: 'vencido' }) : null),
      el('td', {}, when(u.ultimo)),
      acts));
  }
  if (!list.length) body.append(el('tr', {}, el('td', { colSpan: 7, className: 'state', textContent: q ? 'Ninguém com essa busca.' : 'Nenhum usuário ainda.' })));
}
$('q').addEventListener('input', renderUsers);

// ---------- new / edit ----------
let editing: User | null = null;
const dlg = $<HTMLDialogElement>('d-user'), f = $<HTMLFormElement>('f-user');
const input = (n: string) => f.elements.namedItem(n) as HTMLInputElement;
const FIELDS = ['nome', 'empresa', 'funcao', 'setor', 'telefone'] as const;

function openUser(u: User | null) {
  editing = u;
  f.reset();
  $('d-title').textContent = u ? `Editar ${u.nome || u.email}` : 'Novo usuário';
  $('d-hint').hidden = !!u;
  input('email').readOnly = !!u;
  input('email').value = u?.email || '';
  for (const k of FIELDS) input(k).value = u?.[k] || '';
  input('acesso_ate').value = u?.acesso_ate || '';
  picker($('d-projects'), new Set(u?.projetos || []));
  $('d-projects').closest('form')!.querySelector('h3')!.hidden = !!u?.admin;
  $('d-projects').hidden = !!u?.admin;
  $('d-erro').textContent = '';
  dlg.showModal();
}
$('b-novo').onclick = () => openUser(null);
$('d-cancel').onclick = () => dlg.close();
f.addEventListener('submit', async e => {
  e.preventDefault();
  const data: Record<string, unknown> = Object.fromEntries(FIELDS.map(k => [k, input(k).value]));
  data.acesso_ate = input('acesso_ate').value || null;
  if (!editing?.admin) data.projetos = picked($('d-projects'));
  try {
    if (editing) {
      await api(`/api/admin/usuarios/${editing.id}`, 'PUT', data);
      dlg.close();
      await load();
    } else {
      data.email = input('email').value;
      const r = await api<{ link: string; tipo: string }>('/api/admin/usuarios', 'POST', data);
      dlg.close();
      await load();
      showLink(String(data.email), r.link, r.tipo);
    }
  } catch (err) {
    $('d-erro').textContent = (err as Error).message;
  }
});

// ---------- links ----------
const ldlg = $<HTMLDialogElement>('d-link');
function showLink(email: string, link: string, tipo: string) {
  $('l-title').textContent = tipo === 'ativar' ? 'Link de ativação' : 'Link de troca de senha';
  $('l-hint').textContent = `Envie este link para ${email} (WhatsApp, Teams ou e-mail). Vale 8 horas e uma vez só; ${
    tipo === 'ativar' ? 'a pessoa confere os dados, completa o que faltar e cria a senha.' : 'a pessoa cria uma nova senha e as sessões antigas são encerradas.'}`;
  $<HTMLInputElement>('l-url').value = link;
  $('l-copy').textContent = 'Copiar';
  ldlg.showModal();
}
$('l-copy').onclick = async () => {
  const i = $<HTMLInputElement>('l-url');
  try { await navigator.clipboard.writeText(i.value); } catch { i.select(); document.execCommand('copy'); }
  $('l-copy').textContent = 'Copiado';
};
$('l-close').onclick = () => ldlg.close();
async function newLink(u: User) {
  try {
    const r = await api<{ link: string; tipo: string }>(`/api/admin/usuarios/${u.id}/link`, 'POST', {});
    await load();
    showLink(u.email, r.link, r.tipo);
  } catch (err) { alert((err as Error).message); }
}

async function act(u: User, what: string, body: unknown = {}) {
  try { await api(`/api/admin/usuarios/${u.id}/${what}`, 'POST', body); await load(); } catch (err) { alert((err as Error).message); }
}
async function remove(u: User) {
  if (!confirm(`Excluir ${u.nome || u.email}? A pessoa perde o acesso e o cadastro é apagado.`)) return;
  try { await api(`/api/admin/usuarios/${u.id}`, 'DELETE'); await load(); } catch (err) { alert((err as Error).message); }
}

// ---------- pending: new people waiting, and people already in who asked for more projects ----------
function renderPending() {
  const box = $('pending');
  box.textContent = '';
  const list = state.usuarios.filter(u => u.status === 'pendente' || u.pedidos.length);
  $('n-pendentes').textContent = list.length ? String(list.length) : '';
  if (!list.length) { box.append(el('p', { className: 'state', textContent: 'Nenhum pedido aguardando.' })); return; }
  for (const u of list) {
    const pick = el('div', { className: 'projects' });
    picker(pick, new Set(u.projetos), new Set(u.pedidos));
    const until = el('input', { type: 'date', value: u.acesso_ate || '' });
    const fresh = u.status === 'pendente';
    box.append(el('div', { className: 'card' },
      el('h3', { textContent: `${u.nome || u.email}${fresh ? ' · novo cadastro' : ' · pede mais projetos'}` }),
      el('div', { className: 'data', textContent: [u.email, u.empresa, u.funcao, u.setor, u.telefone].filter(Boolean).join(' · ') + ` · pedido em ${when(u.criado)}` }),
      pick,
      el('div', { className: 'row' },
        el('label', {}, 'Acesso até (opcional) ', until),
        el('span', { className: 'sp' }),
        el('button', { textContent: fresh ? 'Recusar' : 'Recusar pedido', onclick: () => act(u, 'recusar') }),
        el('button', { className: 'primary', textContent: 'Liberar projetos marcados', onclick: () => act(u, 'aprovar', { projetos: picked(pick), acesso_ate: until.value || null }) }))));
  }
}

// ---------- log ----------
async function loadLog() {
  const body = $('log');
  try {
    const rows = await api<{ quando: number; email: string | null; evento: string; detalhe: string | null; ip: string | null }[]>('/api/admin/registro');
    body.textContent = '';
    for (const r of rows) {
      const detail = r.evento === 'abriu' || r.evento === 'pedido' ? projectName(r.detalhe || '') : r.detalhe || '';
      body.append(el('tr', {}, el('td', { textContent: when(r.quando) }), el('td', { textContent: r.email || '—' }),
        el('td', { textContent: EVENTS[r.evento] || r.evento }), el('td', { textContent: detail }), el('td', { textContent: r.ip || '' })));
    }
    if (!rows.length) body.append(el('tr', {}, el('td', { colSpan: 5, className: 'state', textContent: 'Nada registrado ainda.' })));
  } catch (err) { body.textContent = (err as Error).message; }
}

async function load() {
  try {
    state = await api<State>('/api/admin/estado');
    const me = state.usuarios.find(u => u.id === state.eu);
    $('me').textContent = me?.nome || me?.email || '';
    $('n-usuarios').textContent = String(state.usuarios.length);
    $('state').textContent = '';
    renderUsers();
    renderPending();
  } catch (err) {
    $('state').textContent = `Não foi possível carregar: ${(err as Error).message}`;
  }
}
load();
