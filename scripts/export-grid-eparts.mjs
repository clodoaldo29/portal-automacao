// Exporta a simulação do Grid E-parts num único arquivo HTML, para enviar ao cliente (Denso).
// Tudo vai dentro do arquivo: código, three.js, estilos, fonte, iluminação (HDRI), ícone e os logos da Denso e da
// Conecthus. O arquivo abre com dois cliques, sem internet e sem o portal.
//
// DESATIVADO: o cliente acessa pelo link do portal (login e acesso por projeto). Só roda com --habilitar.
// Uso: node scripts/export-grid-eparts.mjs --habilitar [<arquivo de saída>]
// Padrão: export/out/grid-eparts-denso.html (pasta ignorada pelo git).
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

if (!process.argv.includes('--habilitar')) {
  console.error('Exportador desativado: o cliente acessa pelo link do portal. Para um caso excepcional, rode com --habilitar.');
  process.exit(1);
}
process.argv = process.argv.filter(a => a !== '--habilitar');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const kit = join(root, 'export/grid-eparts');
const out = resolve(process.argv[2] ?? join(root, 'export/out/grid-eparts-denso.html'));

const dataUri = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;

const FOOTER = `<footer>Arraste para girar · role para zoom · botão direito move<br><br>
      Simulação 3D do Grid E-parts: armazém vertical para os carretéis SMD do estoque de eletrônicos da DNAZ, com uma
      abertura para abastecimento (lado do armazém) e outra para retirada (lado da linha), caixas KB-02 e KB-04 nas
      bandejas, bipagem de cada carretel na entrada e na saída e conferência por câmeras da posição em que o operador
      coloca ou retira o carretel. Os tempos são estimativas e podem ser ajustados na aba Parâmetros.<br><br>
      Instituto Conecthus · Denso (DNAZ)</footer>`;

const fonts = [500, 600, 700].map(w => `@font-face { font-family: 'Barlow Semi Condensed'; font-style: normal;
  font-weight: ${w}; font-display: swap; src: url(${dataUri(join(kit, `barlow-semi-condensed-${w}.woff2`), 'font/woff2')}) format('woff2'); }`).join('\n');

// Logos num selo branco no canto inferior direito da cena. A marca da Conecthus vem de um cartão 300 × 300 com moldura: o recorte mostra só
// a faixa do logo (x 16–284, y 121–176 no original, medida pelos pixels).
const conecthus = dataUri(join(kit, 'conecthus.jpg'), 'image/jpeg');
const brandCss = `
  .brands { position: absolute; right: 12px; bottom: 12px; z-index: 2; display: flex; align-items: center; gap: 12px; background: rgba(255,255,255,.94);
    border-radius: 8px; padding: 6px 12px; box-shadow: 0 2px 8px rgba(15,24,36,.18); pointer-events: none; }
  .brands .denso { height: 18px; width: auto; display: block; }
  .brands .sep { width: 1px; height: 24px; background: #d5dbe2; }
  .brands .conecthus { width: 132px; height: 27px; background: url(${conecthus}) no-repeat; background-size: 147.3px 147.3px;
    background-position: -7.9px -59.4px; }
  @media (max-width: 720px) { .brands { padding: 4px 8px; gap: 8px; } .brands .denso { height: 14px; }
    .brands .conecthus { width: 97.5px; height: 20px; background-size: 109.1px 109.1px; background-position: -5.8px -44px; } }`;
const denso = readFileSync(join(root, 'public/clientes/denso.svg'), 'utf8');
const brands = `<div class="brands" aria-label="Denso e Instituto Conecthus">
        <img class="denso" alt="DENSO" src="data:image/svg+xml;base64,${Buffer.from(denso).toString('base64')}">
        <span class="sep" aria-hidden="true"></span>
        <span class="conecthus" role="img" aria-label="Instituto Conecthus"></span>
      </div>`;

function replaceOnce(text, find, by, what) {
  const i = text.indexOf(find);
  if (i < 0 || text.indexOf(find, i + 1) >= 0) throw new Error(`exportação: não achei (ou achei mais de um) ${what}`);
  return text.slice(0, i) + by + text.slice(i + find.length);
}

/** Ajusta o HTML da página para o cliente: sem portal, sem fonte externa, descrição neutra e os logos. */
const clientPage = {
  name: 'grid-eparts-cliente',
  transformIndexHtml(html) {
    html = html.replace(/<link rel="preconnect"[^>]*>\s*/, '').replace(/<link rel="stylesheet" href="https:\/\/fonts[^>]*>\s*/, '');
    html = html.replace(/<link rel="icon"[^>]*>/, `<link rel="icon" type="image/svg+xml" href="${dataUri(join(root, 'public/favicon.svg'), 'image/svg+xml')}">`);
    html = html.replace('<meta name="robots" content="noindex, nofollow">\n', '');
    html = replaceOnce(html, '</head>', `<style>\n${fonts}\n${brandCss}\n</style>\n</head>`, 'o fim do <head>');
    html = html.replace(/<footer>[\s\S]*?<\/footer>/, FOOTER);
    // logos as a badge in the lower right corner of the scene: the header keeps title and buttons on one line
    html = replaceOnce(html, '<div id="stage">\n', `<div id="stage">\n    ${brands}\n`, 'a área da cena');
    return html;
  },
};

const tmp = mkdtempSync(join(tmpdir(), 'grid-eparts-'));
try {
  await build({
    root, configFile: false, base: './', publicDir: false, logLevel: 'warn',
    plugins: [clientPage],
    build: {
      target: 'es2022', outDir: tmp, emptyOutDir: true, modulePreload: false, cssCodeSplit: false,
      assetsInlineLimit: Number.MAX_SAFE_INTEGER, chunkSizeWarningLimit: 4000,
      rollupOptions: { input: join(root, 'projetos/grid-eparts/index.html'), output: { codeSplitting: false } },
    },
  });

  let html = readFileSync(join(tmp, 'projetos/grid-eparts/index.html'), 'utf8');
  const assets = join(tmp, 'assets');
  const files = readdirSync(assets);
  const js = files.filter(f => f.endsWith('.js'));
  const css = files.filter(f => f.endsWith('.css'));
  if (js.length !== 1) throw new Error(`exportação: esperava 1 arquivo .js, veio ${js.length}`);

  // A iluminação (HDRI) é pedida em tempo de execução; vai como data URI, que o fetch lê também em file://.
  let code = readFileSync(join(assets, js[0]), 'utf8');
  const hdr = `data:application/octet-stream;base64,${readFileSync(join(root, 'public/assets/env/empty_warehouse_01_1k.hdr')).toString('base64')}`;
  code = replaceOnce(code, './assets/env/empty_warehouse_01_1k.hdr', hdr, 'o caminho do HDRI no código');
  code = code.replaceAll('</script', '<\\/script');

  html = html.replace(/<script type="module" crossorigin src="[^"]*"><\/script>/, () => '');
  for (const f of css) {
    const style = readFileSync(join(assets, f), 'utf8');
    html = html.replace(new RegExp(`<link rel="stylesheet" crossorigin href="[^"]*${f.replace('.', '\\.')}">`), () => `<style>\n${style}\n</style>`);
  }
  if (/src="[^"d]|href="\.\.?\//.test(html)) throw new Error('exportação: sobrou referência a arquivo externo no HTML');
  html = html.replace('</body>', () => `<script type="module">\n${code}\n</script>\n</body>`);

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`Grid E-parts exportado: ${out} (${(Buffer.byteLength(html) / 1048576).toFixed(1)} MB)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
