import { describe, expect, it } from 'vitest';
import { checkPassword, hashPassword, sha256, token } from '../../worker/cripto';
import { inDate, need, passwordProblem, projectOf, safeBack, today, visibleClients, visibleProjects } from '../../worker/regras';

describe('what each path needs', () => {
  it('login pages are open; the rest needs a session; projects and covers need that project', () => {
    expect(need('/entrar')).toBe('publico');
    expect(need('/entrar/ativar')).toBe('publico');
    expect(need('/favicon.svg')).toBe('publico');
    expect(need('/')).toBe('usuario');
    expect(need('/assets/grid-eparts-abc.js')).toBe('usuario');
    expect(need('/projetos.json')).toBe('usuario');
    expect(need('/admin/')).toBe('admin');
    expect(need('/api/admin/estado')).toBe('admin');
    expect(need('/projetos/grid-eparts/')).toEqual({ projeto: 'grid-eparts' });
    expect(need('/projetos/memory-flow-3d/inspecao/')).toEqual({ projeto: 'memory-flow-3d' });
    expect(need('/PROJETOS/Grid-Eparts/index.html')).toEqual({ projeto: 'grid-eparts' });
    expect(need('/capas/smart-pack.png')).toEqual({ projeto: 'smart-pack' });
  });
  it('the way back after the login stays on this site', () => {
    expect(safeBack('/projetos/x/?a=1')).toBe('/projetos/x/?a=1');
    for (const bad of ['//mal.com', '/\\mal.com', 'https://mal.com', '', null, '/a\nSet-Cookie: x']) expect(safeBack(bad)).toBe('/');
    expect(projectOf('/projetos/smart-pack/?cliente=x')).toBe('smart-pack');
    expect(projectOf('/')).toBeNull();
  });
});

describe('what a person sees', () => {
  const projects = [{ id: 'a', client: 'Denso' }, { id: 'b', client: 'Multi' }, { id: 'c', client: 'Denso' }];
  const clients = [{ id: 'denso', name: 'Denso' }, { id: 'multi', name: 'Multi' }, { id: 'nova', name: 'Nova' }];
  it('only released projects, and only their clients; the admin sees everything', () => {
    const mine = visibleProjects(projects, new Set(['c']));
    expect(mine.map(p => p.id)).toEqual(['c']);
    expect(visibleClients(clients, mine, false).map(c => c.id)).toEqual(['denso']);
    expect(visibleProjects(projects, '*')).toHaveLength(3);
    expect(visibleClients(clients, projects, true)).toHaveLength(3);
  });
  it('"access until" lasts to the end of that day in Manaus', () => {
    const noon = Date.UTC(2026, 11, 11, 16); // 12:00 in Manaus
    expect(today(noon)).toBe('2026-12-11');
    expect(today(Date.UTC(2026, 11, 12, 3))).toBe('2026-12-11'); // 23:00 in Manaus
    expect(inDate('2026-12-11', noon)).toBe(true);
    expect(inDate('2026-12-10', noon)).toBe(false);
    expect(inDate(null, noon)).toBe(true);
  });
  it('password rules', () => {
    expect(passwordProblem('curta1', 'curta1')).toContain('10');
    expect(passwordProblem('sóletrasaqui', 'sóletrasaqui')).toContain('números');
    expect(passwordProblem('senha-boa-123', 'senha-boa-124')).toContain('iguais');
    expect(passwordProblem('senha-boa-123', 'senha-boa-123')).toBeNull();
  });
});

describe('passwords and tokens', () => {
  it('a password checks only with the same pepper; each hash has its own salt', async () => {
    const h = await hashPassword('senha-boa-123', 'pimenta');
    expect(h).toMatch(/^pbkdf2\$100000\$/);
    expect(await checkPassword('senha-boa-123', h, 'pimenta')).toBe(true);
    expect(await checkPassword('senha-boa-124', h, 'pimenta')).toBe(false);
    expect(await checkPassword('senha-boa-123', h, 'outra')).toBe(false);
    expect(await hashPassword('senha-boa-123', 'pimenta')).not.toBe(h);
    expect(await checkPassword('x', null, 'pimenta')).toBe(false);
  });
  it('tokens are long and random; the database keeps only their SHA-256', async () => {
    const a = token(), b = token();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
