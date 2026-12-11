# Portal de Projetos de Automação

Portfólio de simulações 3D de linhas robotizadas. Vite + TypeScript + three.js, publicado no Cloudflare
(Workers com arquivos estáticos). Cada envio para a branch `main` gera o site e publica.

## Estrutura

```
index.html                          portal (clientes de public/clientes.json, projetos de public/projetos.json)
projetos/<id>/index.html            página de cada simulação
src/
  sim/                              biblioteca compartilhada pelas simulações
    stage.ts                        renderizador, câmera, luz, piso espelhado, qualidade
    hall.ts                         galpão, cerca, faixas no piso
    track.ts · conveyor.ts          pista (linhas e arcos) e geometria das esteiras, elevadores
    line.ts                         esteira de acumulação com batentes (estações)
    sequencer.ts                    fila de movimentos dos robôs
    robots/ur-kinematics.ts         cinemática e IK numérico do UR10e e UR30
    robots/ur-arm.ts                braço na cena, modelos 3D originais, HDRI
    robots/grippers.ts              garras (gancho, placa de ventosas), cabeça de câmera
    andon.ts · labels.ts · views.ts torre de sinalização, etiquetas, câmeras e tour
    kpi.ts                          UPH e OEE (funções puras)
    shot.ts                         PNG em alta resolução
    room.ts                         sala de produção em volta de uma célula (piso ESD, paredes, luminárias)
    des.ts                          eventos discretos: fila no tempo e sorteio com semente (dias em milissegundos)
    paths.ts                        rotas no piso: grafo de corredores, menor caminho, posição na rota (AGV, AMR, carrinho)
    beacons.ts · merge.ts           luzes de estado instanciadas; junção da geometria estática por material
    robots/collision.ts             folga entre o braço (elos, ferramenta, carga) e os equipamentos: o robô não pode encostar
    ui/                             sim.css (layout das páginas), dom.ts, shot-modal.ts (diálogo do PNG),
                                    page.ts (moldura de página: câmeras, controles, abas, laço; use nos projetos novos)
  projects/transfer-flow/           Transfer Flow 3D
    config.ts                       medidas, layout, modelos de TV, câmeras, etiquetas
    world.ts                        monta a linha, alimenta, avança no tempo, reinicia
    transfers.ts                    Transfer 1 e 2: divisão do trabalho, poses, intertravamento
    inspection.ts                   célula de inspeção com IA
    products.ts                     TV, gabarito da montagem (base colchão, o mesmo do Intellifix), pallet de teste
    rollers.ts                      esteira de roletes da linha de TV (a mesma no Intellifix e no Transfer Flow)
    clearance.ts                    verificação de colisão: elos, garra e a TV carregada contra o próprio braço, TVs,
                                    gabaritos, pallets, esteiras, elevadores e o outro robô (o bench exige folga > 0)
    ui/                             painel de indicadores, parâmetros
    main.ts                         liga tudo e roda o laço
  projects/memory-flow/             Memory Flow 3D (planta de memórias da Adata Technology)
    layout.ts                       áreas, 219 equipamentos e corredores da planta baixa Rev. C (troque pelo DXF quando chegar)
    process.ts                      famílias, roteiro de 35 operações, tempos (provisórios), cenários
    engine.ts                       fluxo de lotes por eventos discretos: filas, falhas, frota, indicadores
    machines.ts · plant3d.ts        modelos dos equipamentos e a planta em 3D
    projects-layer.ts               camada Projetos: onde atua cada projeto do portfólio, com link para a página dele
    in-plant.ts                     células dos projetos dentro da planta (projetos/memory-flow-3d/<projeto>/,
                                    body data-in-plant="1"): posição, área ocupada e o que a célula substitui;
                                    06 AMR e 04 NPI têm versões em projetos/memory-flow-3d/movimentacao e /npi
    projects-menu.ts · .css         menu "Projetos Adata" e botão "Planta" (planta e páginas dos projetos)
    actors.ts                       lotes, operadores com carrinho e AMRs
    ui/                             indicadores, comparação de cenários, parâmetros, cartão do equipamento
    cell/                           célula de inspeção pós-corte com IA: na planta (projetos/memory-flow-3d/inspecao/)
                                    e avulsa (projetos/adata-inspecao-pos-corte/, body data-standalone="1")
      wafer.ts                      mapa de dies e defeitos do wafer (funções puras, com semente)
      cell.ts · main.ts             UR10e com garra de garfo, cassetes, mesa XY com câmera, AMR; painel
  projects/adata-movimentacao/      Adata 06 · movimentação com AMR (usa o motor e a planta da Memory Flow)
  projects/adata-embalagem/         Adata 05 · embalagem final (dry pack) com UR10e e verificação de etiqueta
  projects/adata-retrabalho/        Adata 03 · inspeção 3D de ICs retrabalhados (ics.ts: medição das esferas, puro)
  projects/adata-substratos/        Adata 02 · inspeção de substratos, RGB + espectral (substrate.ts: modelo da tira, puro)
  projects/adata-microscopia/       Adata 01 · microscopia digital: bancada de hoje × digital (model.ts: tempos e imagens, puro)
  projects/adata-npi/               Adata 04 · plataforma NPI: protótipo de telas, sem 3D (data.ts: regras do fluxo, puro)
  projects/intellifix/              Intellifix AI · parafusamento final de TVs (LTV01) com 2 UR10e frente a frente
    model.ts                        7 modelos, TVs por pallet, pontos de fixação (provisórios) (puro)
    balance.ts                      divisão dos parafusos entre os robôs, ordem, faixa central exclusiva, ciclo (puro)
    cell.ts · tool.ts               célula 3D (esteira de roletes, cabine, robôs, alimentadores, IHM) e parafusadeira
    sim.ts · main.ts                pallets, robôs, torque/ângulo, inspeção, Torque Flow, painel; ?fluxo=integrado
                                    põe a célula logo antes da inspeção do Transfer Flow, na mesma esteira e base
  projects/grid-eparts/             Grid E-parts · Denso (DNAZ): armazém vertical LOGIMAT para os rolos SMD do estoque de eletrônicos
    model.ts                        bandejas 80/20 (caixas KB-02 e KB-04), capacidade × necessidade, peso por bandeja, posições das
                                    bandejas nas colunas, tempo do elevador (puro)
    cell.ts · main.ts               LOGIMAT com duas aberturas (armazém abastece, linha retira), 2 câmeras fixas por abertura que
                                    conferem a mão do operador, bipagem na entrada e na saída, visão em primeira pessoa do operador,
                                    painel Grid E-parts, nobreak e climatização; ciclo WMS → Gateway → WAMAS → operador → visão → SDACK
  portal/                           portal
public/
  projetos.json                     lista de projetos do portal
  capas/<id>.png                    capas dos cartões
  assets/ur10e/*.dae · assets/env/  modelos originais do UR10e e HDRI do galpão
  licencas/                         licenças de terceiros
tests/
  unit/                             Vitest: pista, esteira, IK, indicadores, rotas, eventos, planta e fluxo da Memory Flow
  e2e/                              Playwright: páginas sem erros, vazão e fluxo de referência, portal
  e2e/capa.spec.ts                  gera a capa de um projeto (só com CAPA=<id>)
```

## Comandos

Requer Node 22.12 ou mais novo.

```
npm install
npm run dev          servidor local com recarga automática
npm run typecheck    checagem de tipos
npm test             testes de unidade
npm run build        gera dist/
npm run test:e2e     testes no Chrome (usa o build; rode npm run build antes)
npm run check        tudo acima, em ordem
```

## Testes de vazão

`tests/e2e/transfer-flow.spec.ts` roda 10 minutos simulados de cada modelo (32", 43", 65", 75") e exige
exatamente a vazão de referência e nenhuma perda (TV boa saindo pela montagem ou pallet vazio saindo do teste).
Se a lógica da linha mudar de propósito, meça de novo e atualize os números no mesmo commit.

A página aceita `?model=65` (modelo inicial) e `?bench=10` (roda 10 minutos simulados de uma vez e publica
o resultado em `window.__bench`).

`tests/unit/memory-flow.test.ts` e `tests/e2e/memory-flow.spec.ts` rodam a Memory Flow por 14 dias, depois de
7 dias de aquecimento, nos três cenários, com os parâmetros padrão e a semente 1. Eles exigem exatamente os lotes
expedidos, o lead time e o gargalo de referência. A Memory Flow aceita `?cenario=amr` e `?bench=14` (publica em
`window.__mfBench`). Os tempos de ciclo são provisórios. Quando chegarem os dados do cliente, meça de novo e
atualize as duas tabelas no mesmo commit.

`tests/e2e/memory-flow-cell.spec.ts` roda a célula de inspeção por 45 minutos simulados (`?bench=45`, publica em
`window.__cellBench`). Ele exige os wafers, os lotes e os reprovados de referência, e erro de IK do UR10e abaixo de
5 mm, ou seja, que o robô alcance todos os pontos.

## Capa de um projeto

```
npm run build
CAPA=memory-flow-3d npx playwright test tests/e2e/capa.spec.ts
```

Gera `public/capas/<id>.png` (1600 × 900) em qualidade alta, sem barra, painel e legenda. Páginas sem 3D marcam a
área da capa com `data-capa`; uma página pode oferecer `window.__capa()` para escolher a câmera ou a tela da capa.

## Adicionar um projeto

1. Criar `src/projects/<id>/` usando a biblioteca `src/sim/`.
2. Criar `projetos/<id>/index.html` carregando `src/projects/<id>/main.ts`.
3. Registrar a página em `vite.config.ts` (`pages`).
4. Colocar a capa em `public/capas/<id>.png` e um objeto em `public/projetos.json`:

```json
{
  "id": "meu-projeto",
  "client": "Cliente",
  "name": "Nome do Projeto",
  "status": "estudo",
  "description": "O que é e o que resolve.",
  "metrics": { "uph": "", "robots": "", "models": "", "stations": "" },
  "cover": "capas/meu-projeto.png",
  "url": "projetos/meu-projeto/",
  "updatedAt": "2026-11-17"
}
```

Status aceitos: `estudo`, `validacao`, `aprovado`, `implantacao`, `pausado`.

Os cartões aparecem na ordem do `projetos.json`: acrescente o projeto novo no fim da lista.

O portal abre nos cartões dos clientes; o cartão do cliente abre os projetos dele (`/?cliente=<id>`). Os clientes
ficam em `public/clientes.json`, ligados aos projetos pelo nome (`"client"` do projeto = `"name"` do cliente):

```json
{ "id": "multilaser", "name": "Grupo Multilaser", "initials": "GM", "color": "#c43d3d",
  "logo": "clientes/multi.svg", "description": "O que fazemos para o cliente." }
```

Texto do cartão (`description`): **no máximo 3 linhas curtas e objetivas** (cerca de 80 caracteres), o que o
cliente é e o que fazemos para ele; o teste do portal falha se passar de 3 linhas. Logos em `public/clientes/`. Sem `logo`, o cartão mostra as iniciais na cor do cliente. Cliente cadastrado sem projeto
ganha cartão e área vazia, depois dos que têm projetos. Um cliente que aparece no `projetos.json` sem estar no
`clientes.json` também ganha cartão (com as iniciais do nome).

Quando os rótulos "UPH", "Robôs", "Produtos" e "Estações" não servirem, `metricLabels` troca o rótulo de cada
métrica. Exemplo: `"metricLabels": { "uph": "Capacidade" }`.

## Arquivo para o cliente (Grid E-parts)

`npm run export:grid` gera `export/out/grid-eparts-denso.html`: a simulação do Grid E-parts num arquivo único
(≈ 3 MB) que abre com dois cliques, sem internet e sem o portal. O código, o three.js, os estilos, a fonte Barlow Semi
Condensed (licença OFL), o HDRI e os logos da Denso e da Conecthus ficam dentro do arquivo. A descrição do rodapé é
neutra e não há link para o portal. Os arquivos do exportador ficam em `export/grid-eparts/` e o script em
`scripts/export-grid-eparts.mjs`. Gere de novo sempre que a simulação mudar. Para salvar em outro lugar:
`npm run export:grid -- <arquivo>`.

## Publicação

`wrangler.jsonc` roda `npm run build` e publica `dist/` com o Worker `worker/index.ts` na frente.

## Login e acesso por projeto

Todo pedido passa pelo Worker antes de qualquer arquivo. Sem sessão, só abrem as telas de entrada (`/entrar`). Com
sessão, cada pessoa vê só os projetos liberados para ela: página, capa e as listas `projetos.json`/`clientes.json`
filtradas. O administrador vê tudo e cuida dos acessos em `/admin/`. Os dados ficam no D1 `portal-automacao-acesso`
(tabelas em `migrations/`).

- **Cadastro pelo admin:** dados completos, ou só o e-mail. Nos dois casos o painel gera um link de ativação (uso
  único, 8 h) que o admin envia; a pessoa completa os dados e cria a senha. O portal não envia e-mail.
- **Pedido de acesso:** quem abre um link sem cadastro pode solicitar. O pedido fica em "Pendentes" até o admin
  liberar os projetos. Quem já entra e abre um projeto não liberado pode pedir aquele projeto.
- **Senha:** mínimo de 10 caracteres, com letras e números. Esqueceu: o admin gera um link de troca de senha.
- **Segurança:**
  - Senha com PBKDF2 mais o segredo `SESSION_KEY`.
  - Sessão em cookie HttpOnly, que vence após 12 h sem uso ou 30 dias.
  - 5 senhas erradas travam a conta por 15 min.
  - O campo opcional "acesso até" encerra o acesso no fim do dia (horário de Manaus).
  - Registro de entradas, projetos abertos e ações do admin.
- **Projetos novos:** não são liberados para ninguém automaticamente; o admin marca cada um quando estiver pronto.

Primeira publicação:
1. `npx wrangler secret put SESSION_KEY` (valor aleatório; trocá-lo invalida todas as senhas).
2. `npx wrangler d1 migrations apply portal-automacao-acesso --remote`.
3. `npm run admin:inicial -- <email> [<email>] --site https://<endereço>`: cria os administradores e mostra o link
   de ativação de cada um.

Local: `npm run dev:acesso` (portal com login em http://localhost:8787; segredo em `.dev.vars`, fora do git) e
`npm run admin:inicial -- <email> --local`. Testes: `npm run test:acesso`.

## Licenças

Modelos 3D do UR10e: ROS-Industrial `universal_robot`, licença BSD (`public/licencas/LICENSE-UR10e.txt`).
Iluminação: HDRI "Empty Warehouse 01", Poly Haven, CC0. three.js r128, licença MIT.
