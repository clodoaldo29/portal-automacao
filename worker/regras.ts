// Access rules with no Cloudflare in them (unit tested): what a path needs, what a person sees, dates, form fields.

/** What a path needs: nothing (the login pages), a person logged in, the admin, or access to one project. */
export type Need = 'publico' | 'usuario' | 'admin' | { projeto: string };

export function need(path: string): Need {
  const p = path.toLowerCase();
  if (p === '/entrar' || p.startsWith('/entrar/') || p === '/favicon.svg' || p === '/robots.txt') return 'publico';
  if (p === '/admin' || p.startsWith('/admin/') || p.startsWith('/api/admin/')) return 'admin';
  // a project's pages and files, its sub-pages included (/projetos/memory-flow-3d/inspecao/ is memory-flow-3d)
  let m = /^\/projetos\/([^/]+)/.exec(p);
  if (m) return { projeto: m[1] };
  // a project's cover: /capas/<project id>.png
  m = /^\/capas\/([^/]+?)(\.[a-z0-9]+)?$/.exec(p);
  if (m) return { projeto: m[1] };
  return 'usuario';
}

/** Where to go after the login: only a path of this site (never //other-site or a full address). */
export function safeBack(v: string | null | undefined): string {
  if (!v || !v.startsWith('/') || v.startsWith('//') || v.startsWith('/\\') || /[\r\n]/.test(v)) return '/';
  return v;
}

/** Project a path belongs to, if any (to note which project a request for access came from). */
export function projectOf(path: string): string | null {
  const n = need(path.split('?')[0]);
  return typeof n === 'object' ? n.projeto : null;
}

/** Today in Manaus (UTC−4, no daylight saving), YYYY-MM-DD: "access until" ends at the end of that day there. */
export const today = (now = Date.now()) => new Date(now - 4 * 3600e3).toISOString().slice(0, 10);

/** Access still in date: no end, or the end day not passed yet. */
export const inDate = (until: string | null | undefined, now = Date.now()) => !until || until >= today(now);

/** dd/mm/aaaa from YYYY-MM-DD. */
export const brDate = (d: string) => d.split('-').reverse().join('/');

export interface Project { id: string; client?: string; name?: string; status?: string; [k: string]: unknown }
export interface Client { id: string; name: string; [k: string]: unknown }

/** projetos.json for one person: only the projects they may see ('*' = all, the admin). */
export const visibleProjects = (all: Project[], allowed: Set<string> | '*') =>
  allowed === '*' ? all : all.filter(p => allowed.has(p.id));

/** clientes.json for one person: only the clients of the projects they see (the admin sees every client). */
export const visibleClients = (all: Client[], projects: Project[], admin: boolean) =>
  admin ? all : all.filter(c => projects.some(p => p.client === c.name));

/** Profile fields of the forms, trimmed and cut to a sane length; email in lower case. */
export const FIELDS = ['nome', 'empresa', 'funcao', 'setor', 'telefone'] as const;
export type Profile = Record<(typeof FIELDS)[number], string>;

export const clean = (v: unknown, max = 120) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
export const validEmail = (e: string) => /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e) && e.length <= 160;

/** First problem of a profile (all fields required), or null. */
export function profileProblem(p: Partial<Profile>): string | null {
  const names: Profile = { nome: 'o nome', empresa: 'a empresa', funcao: 'a função', setor: 'o setor', telefone: 'o telefone' };
  for (const f of FIELDS) if (!p[f]) return `Preencha ${names[f]}.`;
  return null;
}

/** Password rules: at least 10 characters, with letters and numbers; the two entries equal. */
export function passwordProblem(a: string, b: string): string | null {
  if (a.length < 10) return 'A senha precisa ter pelo menos 10 caracteres.';
  if (a.length > 200) return 'A senha é longa demais.';
  if (!/[A-Za-zÀ-ÿ]/.test(a) || !/\d/.test(a)) return 'Use letras e números na senha.';
  if (a !== b) return 'As duas senhas não são iguais.';
  return null;
}
