// The few Cloudflare types the Worker uses (instead of the whole @cloudflare/workers-types package).

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Database {
  prepare(query: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
}
export interface Env {
  DB: D1Database;
  /** The site's files (dist/), served after the access check. */
  ASSETS: { fetch(request: Request | string): Promise<Response> };
  /** Secret (wrangler secret put SESSION_KEY): mixed into every password hash. */
  SESSION_KEY?: string;
}

/** A row of usuarios. */
export interface User {
  id: number; email: string; nome: string | null; empresa: string | null; funcao: string | null; setor: string | null;
  telefone: string | null; admin: number; status: 'convidado' | 'pendente' | 'ativo' | 'bloqueado' | 'recusado';
  acesso_ate: string | null; senha: string | null; falhas: number; travado_ate: number | null; criado: number; ultimo: number | null;
}
