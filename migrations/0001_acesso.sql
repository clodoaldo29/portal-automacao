-- Portal access: who may enter and which projects each person sees.
-- Applied with: npx wrangler d1 migrations apply portal-automacao-acesso --remote   (--local for the local copy)

-- status: convidado (link sent, not activated yet), pendente (asked for access, waiting for the admin),
--         ativo, bloqueado, recusado (request turned down)
CREATE TABLE usuarios (
  id          INTEGER PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nome        TEXT,
  empresa     TEXT,
  funcao      TEXT,
  setor       TEXT,
  telefone    TEXT,
  admin       INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL CHECK (status IN ('convidado', 'pendente', 'ativo', 'bloqueado', 'recusado')),
  acesso_ate  TEXT,                -- last day of access (YYYY-MM-DD, Manaus time); NULL = no end
  senha       TEXT,                -- pbkdf2$<iterations>$<salt b64url>$<hash b64url>
  falhas      INTEGER NOT NULL DEFAULT 0,
  travado_ate INTEGER,             -- ms: wrong passwords lock the login until then
  criado      INTEGER NOT NULL,    -- ms
  ultimo      INTEGER              -- last login, ms
);

-- projects a person sees (projetos.json ids); a client is never granted as a whole: each new project is marked when ready
CREATE TABLE acessos (
  usuario INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  projeto TEXT NOT NULL,
  PRIMARY KEY (usuario, projeto)
);

-- projects a person asked for (new person through a link, or someone already in who opens a project they cannot see)
CREATE TABLE pedidos (
  usuario INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  projeto TEXT NOT NULL,
  criado  INTEGER NOT NULL,
  PRIMARY KEY (usuario, projeto)
);

-- single-use links: activation (ativar) and password change (senha); only the SHA-256 of the token is kept
CREATE TABLE links (
  hash    TEXT PRIMARY KEY,
  usuario INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo    TEXT NOT NULL CHECK (tipo IN ('ativar', 'senha')),
  expira  INTEGER NOT NULL,        -- ms
  usado   INTEGER                  -- ms
);

-- sessions: only the SHA-256 of the cookie value is kept
CREATE TABLE sessoes (
  hash    TEXT PRIMARY KEY,
  usuario INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criado  INTEGER NOT NULL,
  visto   INTEGER NOT NULL
);
CREATE INDEX sessoes_usuario ON sessoes (usuario);

-- what happened: logins, refused logins, projects opened, requests, admin changes
CREATE TABLE registro (
  id      INTEGER PRIMARY KEY,
  quando  INTEGER NOT NULL,
  usuario INTEGER,
  email   TEXT,
  evento  TEXT NOT NULL,
  detalhe TEXT,
  ip      TEXT
);
CREATE INDEX registro_quando ON registro (quando);
CREATE INDEX registro_ip ON registro (ip, evento, quando);
