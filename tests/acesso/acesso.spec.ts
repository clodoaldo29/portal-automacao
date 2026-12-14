import { execFileSync } from 'node:child_process';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Each run uses new e-mails: the local database keeps the people of earlier runs.
const run = Date.now().toString(36);
const mail = (who: string) => `${who}-${run}@exemplo.com`;
const PASSWORD = 'senha-de-teste-123';
const PROFILE = { nome: 'Pessoa de Teste', empresa: 'Empresa X', funcao: 'Engenheira', setor: 'Processos', telefone: '92 99999-0000' };

/** First admin, as on the day the portal goes live (script straight in the database). */
function adminLink(email: string) {
  const out = execFileSync(process.execPath, ['scripts/admin-inicial.mjs', email, '--local'], { encoding: 'utf8' });
  return /(http:\/\/localhost:8787\/entrar\/ativar\?t=\S+)/.exec(out)![1];
}

async function fillProfile(page: Page, p: Partial<typeof PROFILE> = PROFILE) {
  for (const [k, v] of Object.entries(p)) await page.fill(`#${k}`, v);
}
async function fillPassword(page: Page, pw = PASSWORD) {
  await page.fill('#senha', pw);
  await page.fill('#senha2', pw);
}
async function login(page: Page, email: string, pw = PASSWORD, back = '/') {
  await page.goto(`/entrar?volta=${encodeURIComponent(back)}`);
  await page.fill('#email', email);
  await page.fill('#senha', pw);
  await page.click('button[type=submit]');
}
const fresh = async (browser: Browser) => (await browser.newContext()).newPage();

test.describe.serial('acesso ao portal', () => {
  let admin: Page;
  const adminMail = mail('admin');

  test('without a session only the login pages open', async ({ request }) => {
    for (const path of ['/', '/projetos/grid-eparts/', '/projetos.json', '/admin/', '/capas/grid-eparts.png']) {
      const r = await request.get(path, { maxRedirects: 0 });
      expect(r.status(), path).toBe(303);
      expect(r.headers().location).toContain('/entrar?volta=');
    }
    expect((await request.get('/api/admin/estado')).status()).toBe(401);
    expect((await request.get('/entrar')).status()).toBe(200);
  });

  test('the first admin activates the link, makes the password and sees every client', async ({ browser }) => {
    admin = await fresh(browser);
    const link = adminLink(adminMail);
    await admin.goto(link);
    await expect(admin.locator('#email')).toHaveValue(adminMail);
    await fillProfile(admin);
    // the browser stops a short password first; without that limit, the server refuses it too
    await admin.evaluate(() => document.querySelectorAll('input').forEach(i => i.removeAttribute('minlength')));
    await fillPassword(admin, 'curta1');
    await admin.click('button[type=submit]');
    await expect(admin.locator('.msg.erro')).toContainText('10 caracteres');
    await fillPassword(admin);
    await admin.click('button[type=submit]');
    await expect(admin).toHaveURL(/\/$/);
    await expect(admin.locator('#who-name')).toHaveText(PROFILE.nome);
    await expect(admin.locator('#who-admin')).toBeVisible();
    const all = await (await admin.request.get('/projetos.json')).json();
    expect(all.length).toBeGreaterThan(5);
    // the link was single use
    const again = await fresh(browser);
    await again.goto(link);
    await expect(again.locator('h2')).toHaveText('Link inválido ou vencido');
  });

  test('admin frees only the e-mail and a project; the person completes the profile and sees only that project', async ({ browser }) => {
    const email = mail('denso');
    await admin.goto('/admin/');
    await admin.click('#b-novo');
    await admin.fill('input[name=email]', email);
    await admin.locator('#d-projects label', { hasText: 'Grid E-parts' }).locator('input').check();
    await admin.click('#d-save');
    await expect(admin.locator('#l-url')).toHaveValue(/\/entrar\/ativar\?t=/);
    const link = await admin.locator('#l-url').inputValue();
    await admin.click('#l-close');
    await expect(admin.locator('#users')).toContainText(email);

    const p = await fresh(browser);
    await p.goto(link);
    await p.click('button[type=submit]'); // the browser asks for the empty fields first
    await fillProfile(p);
    await fillPassword(p);
    await p.click('button[type=submit]');
    await expect(p).toHaveURL(/\/$/);
    await expect(p.locator('#who-admin')).toBeHidden();
    const list = await (await p.request.get('/projetos.json')).json();
    expect(list.map((x: { id: string }) => x.id)).toEqual(['grid-eparts']);
    const clients = await (await p.request.get('/clientes.json')).json();
    expect(clients.map((c: { name: string }) => c.name)).toEqual(['Denso']);
    expect((await p.request.get('/projetos/grid-eparts/')).status()).toBe(200);
    expect((await p.request.get('/capas/transfer-flow-3d.png')).status()).toBe(403);
    expect((await p.request.get('/api/admin/estado')).status()).toBe(403);

    // another project: no access, and the person can ask for it
    await p.goto('/projetos/transfer-flow-3d/');
    await expect(p.locator('h2')).toHaveText('Sem acesso a este projeto');
    await p.click('button[type=submit]');
    await expect(p.locator('h2')).toHaveText('Pedido enviado');
    await admin.goto('/admin/');
    await expect(admin.locator('#n-pendentes')).not.toBeEmpty();
    await admin.click('#t-pendentes');
    const card = admin.locator('.card', { hasText: email });
    await expect(card).toContainText('pede mais projetos');
    await card.locator('button.primary').click();
    await expect(admin.locator('.card', { hasText: email })).toHaveCount(0);
    expect((await p.request.get('/projetos/transfer-flow-3d/')).status()).toBe(200);
  });

  test('someone with a link asks for access; nothing opens until the admin releases it', async ({ browser }) => {
    const email = mail('pedido');
    const p = await fresh(browser);
    await p.goto('/projetos/smart-pack/');
    await expect(p).toHaveURL(/\/entrar\?volta=/);
    await p.click('text=Não tem acesso? Solicitar');
    await p.fill('#email', email);
    await fillProfile(p);
    await fillPassword(p);
    await p.click('button[type=submit]');
    await expect(p.locator('h2')).toHaveText('Pedido enviado');
    await login(p, email);
    await expect(p.locator('.msg.erro')).toContainText('aguarda a liberação');

    await admin.goto('/admin/');
    await admin.click('#t-pendentes');
    const card = admin.locator('.card', { hasText: email });
    await expect(card).toContainText('novo cadastro');
    await expect(card.locator('label.asked')).toContainText('Smart Pack');
    // the release button has to be seen, not only clicked (it once was white on white)
    await expect(card.locator('button.primary')).toHaveText('Liberar projetos marcados');
    await expect(card.locator('button.primary')).toHaveCSS('background-color', 'rgb(11, 58, 107)');
    await card.locator('button.primary').click();
    await expect(admin.locator('.card', { hasText: email })).toHaveCount(0);

    await login(p, email, PASSWORD, '/projetos/smart-pack/');
    await expect(p).toHaveURL(/\/projetos\/smart-pack\/$/);
  });

  test('wrong passwords lock the account; blocking ends the session; an access date in the past stops the login', async ({ browser }) => {
    const email = mail('trava');
    const r = await admin.request.post('/api/admin/usuarios', { data: { email, ...PROFILE, projetos: ['grid-eparts'] } });
    const { id, link } = await r.json();
    const p = await fresh(browser);
    await p.goto(link);
    await fillPassword(p);
    await p.click('button[type=submit]');
    await expect(p).toHaveURL(/\/$/);

    // blocked: the open session stops working
    await admin.request.post(`/api/admin/usuarios/${id}/bloquear`, { data: { bloquear: true } });
    expect((await p.request.get('/projetos.json', { maxRedirects: 0 })).status()).toBe(303);
    await admin.request.post(`/api/admin/usuarios/${id}/bloquear`, { data: { bloquear: false } });

    // five wrong passwords lock it, even with the right one after
    for (let i = 0; i < 5; i++) await login(p, email, 'errada-0000');
    await login(p, email);
    await expect(p.locator('.msg.erro')).toContainText('travado');

    // access date already past
    const q = await fresh(browser);
    const other = mail('vencido');
    const made = await (await admin.request.post('/api/admin/usuarios', { data: { email: other, ...PROFILE, acesso_ate: '2020-01-31' } })).json();
    await q.goto(made.link);
    await fillPassword(q);
    await q.click('button[type=submit]');
    await login(q, other);
    await expect(q.locator('.msg.erro')).toContainText('terminou em 31/01/2020');
  });

  test('password link from the panel: new password, old sessions closed', async ({ browser }) => {
    const email = mail('senha');
    const { id, link } = await (await admin.request.post('/api/admin/usuarios', { data: { email, ...PROFILE } })).json();
    const p = await fresh(browser);
    await p.goto(link);
    await fillPassword(p);
    await p.click('button[type=submit]');
    const { link: reset } = await (await admin.request.post(`/api/admin/usuarios/${id}/link`)).json();
    expect(reset).toContain('/entrar/senha?t=');
    const q = await fresh(browser);
    await q.goto(reset);
    await fillPassword(q, 'nova-senha-456');
    await q.click('button[type=submit]');
    await expect(q).toHaveURL(/\/$/);
    expect((await p.request.get('/projetos.json', { maxRedirects: 0 })).status()).toBe(303);
    await login(p, email, 'nova-senha-456');
    await expect(p).toHaveURL(/\/$/);
    // logout
    await p.click('#who button');
    await expect(p).toHaveURL(/\/entrar$/);
    expect((await p.request.get('/projetos.json', { maxRedirects: 0 })).status()).toBe(303);
  });

  test('a form posted from another site is refused', async ({ request }) => {
    const r = await request.post('/entrar', { headers: { Origin: 'https://outro-site.com' }, form: { email: 'x@y.com', senha: 'z' } });
    expect(r.status()).toBe(403);
  });
});
