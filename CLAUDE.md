# Portal de Projetos de Automação

Portal do Instituto Conecthus com simulações 3D de linhas automatizadas, para estudos internos e para clientes.
O usuário escreve em português. Responda em português, inclusive nas mensagens curtas de andamento.

## Onde está

- Repositório: github.com/clodoaldo29/portal-automacao (privado).
- Site: https://portal-automacao.clodoaldo-fmelo.workers.dev, no Cloudflare Workers.
- **Cada push no `main` publica sozinho em cerca de 1 min.** Quem faz isso é o app "Cloudflare Workers and Pages",
  instalado no repositório. Se um push não gerar build, confira esse app primeiro.
- **O site exige login** desde 11/12/2026 (ver "Login e acesso" abaixo). Cada pessoa vê só os projetos liberados.
- O CI (`.github/workflows/ci.yml`) roda typecheck, testes unitários, build e o Playwright a cada push.

## Regras de trabalho (combinadas com o usuário)

- **Trabalhe sempre num branch novo** e faça push dele.
  - **Só suba para o `main` quando o usuário autorizar explicitamente** ("pode subir pra main").
  - Frases vagas não contam como autorização. O `main` é o site no ar, e um commit vazio também publica.
- **Antes de aplicar uma mudança grande**, apresente o plano ou relatório e espere a aprovação.
- **Não mexa no que funciona.**
  - Uma variante fica atrás do parâmetro dela (ex.: `?garra=direta`).
  - Não troque o padrão validado sem pedido. Se achar um problema na versão validada, relate e pergunte.
- **Testes proporcionais:**
  - Mudança isolada: typecheck, build e os specs da página.
  - Lógica de um projeto: os specs daquele projeto.
  - Biblioteca compartilhada (`src/sim`, portal, estilos comuns): a suíte toda.
  - Diga quais testes rodou. A validação principal é a visual, feita pelo usuário.
- **Simulações:**
  - Nada colide nem se sobrepõe, nem o próprio braço. O movimento é mínimo e natural (a base gira; nada de
    acrobacia).
  - Folga medida com as cápsulas dos elos (`src/sim/robots/collision.ts`), e o teste exige folga > 0.
  - Etiquetas começam desligadas e não há botão de qualidade (alta no computador, leve no celular).
  - A barra de botões de cada simulação cabe numa linha, junto com o título.
- **Textos do portal:** descrição de cliente em no máximo 3 linhas, objetiva. Logo sem fundo branco.
- **Senhas:** nunca grave senha em código, configuração ou anotação. Cada pessoa cria a sua no link de ativação.
- Commits terminam com a linha `Co-Authored-By` indicada pelo Claude Code na sessão.
- Não há `gh` CLI. Permissões no GitHub e no painel da Cloudflare ficam com o usuário. O `wrangler` está logado na
  conta Cloudflare dele.

## Arquitetura

Vite 8 + TypeScript 5.9 + three.js r128 (npm, `three/examples/jsm`). Site de várias páginas.

- `index.html` + `src/portal/`: o portal.
  - Abre nos cartões de cliente (`public/clientes.json`, logos em `public/clientes/`).
  - Cada cartão abre os projetos daquele cliente (`public/projetos.json`, capas em `public/capas/`).
- `projetos/<id>/index.html`: a página de cada simulação, registrada em `vite.config.ts` (`pages`).
  - O código fica em `src/projects/<id>/`, com teste e2e próprio em `tests/e2e/`.
  - **O estilo da página vai num arquivo `.css` ligado depois do `sim.css`, nunca num `<style>` inline.** No build,
    o Vite põe o CSS compartilhado depois do inline e desfaz os ajustes.
- `src/sim/`: biblioteca compartilhada. Reaproveite estas peças em vez de copiar código:
  - `stage.ts`: renderizador, câmera, luz, piso espelhado e PNG.
  - `hall.ts`, `room.ts`: galpão e salas.
  - `track.ts`, `conveyor.ts`, `line.ts`: pistas, esteiras e acumulação.
  - `sequencer.ts`: fila de movimentos.
  - `des.ts`: simulação de eventos discretos.
  - `robots/`: cinemática e IK (UR10e, UR30, JAKA Zu 50), braço na cena, garras e colisão.
  - `andon.ts`, `labels.ts`, `views.ts`: torre de sinalização, etiquetas, câmeras e tour.
  - `kpi.ts`: UPH e OEE, como funções puras.
  - `ui/`: painel, parâmetros e o `sim.css`.
- `worker/`: o Worker que fica na frente do site (login e acesso).
- `admin/` + `src/admin/`: o painel de acessos (`/admin/`).
- `migrations/`: tabelas do banco D1.

### Comandos

```
npm run dev            # Vite, sem login (para desenvolver as simulações)
npm run typecheck | test | build | test:e2e     # Playwright contra o vite preview: rode build antes
npm run dev:acesso     # portal com login em http://localhost:8787 (banco local; segredo em .dev.vars)
npm run test:acesso    # testes de login no Worker local (deixam usuários de teste no banco local: limpe depois)
npm run admin:inicial -- <email> [--local | --site <endereço>]   # cria um admin e mostra o link de ativação
```

O Playwright usa o Chrome instalado (`channel: 'chrome'`) com SwiftShader.

## Login e acesso (no ar desde 11/12/2026)

- **Banco:** D1 `portal-automacao-acesso`. O segredo `SESSION_KEY` é misturado ao hash das senhas; trocá-lo invalida
  todas as senhas.
- **O que cada um vê:**
  - Sem sessão, só abrem as telas de `/entrar`.
  - Com sessão, a pessoa vê só os projetos liberados: página, capa e as listas filtradas.
  - O admin vê tudo e cuida dos acessos em `/admin/`.
- **Cadastro:** o admin cadastra completo ou só o e-mail; quem chega por um link pode pedir acesso.
  - O pedido fica em "Pendentes" até o admin liberar.
  - Nome, e-mail, empresa, função, setor e telefone são obrigatórios para a pessoa.
- **Links:** de ativação e de troca de senha, uso único, 8 h. O portal não envia e-mail: o admin copia o link e
  manda.
- **Projetos novos** não são liberados para ninguém automaticamente. O admin marca cada um quando estiver pronto.
- **Para depois:** e-mail automático e verificação "não sou robô" (Turnstile).
- **Arquivo HTML do cliente:** o exportador `scripts/export-grid-eparts.mjs` está desativado (só roda com
  `--habilitar`). O cliente acessa pelo link.

## Projetos

| Cliente | Projeto | Situação |
|---|---|---|
| Grupo Multilaser | Transfer Flow 3D, Intellifix AI, Smart Solder A/B, Smart Pack | validação / estudo |
| Adata Technology | Memory Flow 3D (planta) e 7 células | estudo, uso interno |
| Denso (DNAZ) | Grid E-parts (armazém vertical LOGIMAT) | implantação |
| Honda | Honda LET – Transportador Aéreo (MDE T-D1102-98-9999-P00Y21-EA) | estudo (proposta) |

- **Transfer Flow 3D:**
  - Base aprovada: tag `transfer-flow-base`. Mudanças partem dela, uma de cada vez.
  - Padrão no ar: JAKA Zu 50 com gancho de 60 cm e OnRobot VGP30. `?garra=direta` é só uma alternativa para
    comparar.
  - Medidas reais da linha em `src/projects/transfer-flow/config.ts`.
- **Intellifix AI:** **2 UR10e, um de frente para o outro** (o PUR fala em 4, o que está errado). Pallet com 2 TVs
  de até 43″ lado a lado; divisão automática dos parafusos.
- **Smart Pack:** só as etapas 1 a 4.
  - TV em pé no pallet de teste, como no Transfer Flow, e tela para baixo na ensacadora.
  - Mesa basculante e pórtico (não trocar por robô sem pedido).
  - Pesos das TVs são estimativa provisória.
- **Grid E-parts:**
  - Duas aberturas: armazém abastece, linha retira.
  - Caixas KB-02 14 × 4 e KB-04 14 × 2.
  - 2 câmeras ZLKC 8 mm cruzadas por abertura: 1,5 m da parede, 950 mm sobre a bandeja, 32,5°.
  - Botão "Operador" mostra ou oculta operadores e carros.
  - Em aberto: alcance das fileiras do fundo (decisão em reuniões; não mudar sem pedido).
- **Referências de vazão:** cada projeto tem a sua no spec e2e (ex.: `tests/e2e/transfer-flow.spec.ts`,
  `tests/e2e/grid-eparts.spec.ts`). Se a lógica mudar **de propósito**, meça de novo e atualize no mesmo commit.

## Pendências gerais

- Atualizar o three.js r128. Isso muda luz e cores, então deve ser feito num branch próprio, com comparação visual.
- Validar com os clientes: cargas e medidas ainda estimadas (pesos das TVs, curvas de carga dos robôs, pesos das
  caixas da Denso).
