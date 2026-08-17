# Things of the Mester — API

Backend do Mester Tabletop. Fornece campanhas, mesas, biblioteca global do mestre, armazenamento de imagens e sincronização de snapshots, sobre sessões emitidas pelo Supabase Auth.

O editor continua sendo local-first: o backend recebe snapshots coalescidos, nunca movimentos individuais.

Estado atual: **Fase 1 do plano de implementação**, com a camada de autenticação já migrada para o Supabase Auth nativo. O código compila e os testes passam, mas nenhuma migration foi aplicada e nenhum fluxo foi exercitado contra um projeto Supabase real — veja [Validação pendente](#validação-pendente).

## Requisitos

- Node.js 22 ou superior.
- npm.
- Um projeto Supabase (ainda não criado).
- Supabase CLI, usada via `npx supabase`.

## Instalação

```bash
npm install
cp .env.example .env
```

Preencha `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` com os valores do painel do projeto.

> [!WARNING]
> `SUPABASE_SERVICE_ROLE_KEY` ignora RLS por completo. Ela existe apenas no `.env` do backend e nunca deve aparecer em variável `VITE_*`, em log ou em resposta HTTP. Em produção, `TRUST_PROXY_HOPS` precisa refletir exatamente quantos proxies estão na frente da API: um valor maior que o real permite forjar o IP que o rate limit observa.

## Preparação do banco

As migrations assumem um banco vazio. Rode uma única vez:

```bash
npx supabase init          # cria config.toml, preserva supabase/migrations
npx supabase link --project-ref <ref-do-projeto>
npx supabase db push
```

Depois, no painel do Supabase, em **Authentication**:

- **Providers → Email**: ativo, com *Confirm email* **ligado** (o cadastro por e-mail depende do link de confirmação).
- **Providers → Google** e **Discord**: ativos, com o client ID/secret de cada aplicativo.
- **URL Configuration**: `Site URL` apontando para a origem do frontend e `Redirect URLs` contendo exatamente `https://<origem-do-frontend>/auth/callback` (mais `http://localhost:5173/auth/callback` em desenvolvimento). O frontend usa PKCE e sempre volta por essa rota.
- **Multi-Factor Authentication**: TOTP habilitado. O cadastro é opt-in pelo próprio usuário, em *Configurações* no frontend.

> [!NOTE]
> A migration `006` cria o bucket e as policies em `storage.objects`. Dependendo das permissões do papel usado pela CLI, esse trecho pode ser recusado. Se isso acontecer, crie o bucket `user-assets` como privado pelo painel e aplique as quatro policies daquele arquivo em **Storage → Policies**; o restante da migration não depende disso.

| Migration | Conteúdo |
| --- | --- |
| `001_user_credentials.sql` | Protótipo de credenciais próprias. Mantida por ordem histórica; a `009` desfaz tudo o que ela cria. |
| `002_profiles.sql` | Perfil, trigger de criação automática e função compartilhada `set_updated_at`. |
| `003_campaigns.sql` | Campanhas. |
| `004_tabletops.sql` | Mesas, snapshot JSONB e contador `revision`. |
| `005_library.sql` | Biblioteca de tokens e de objetos. |
| `006_assets.sql` | Imagens, deduplicação por SHA-256, cota e bucket do Storage. |
| `007_rls_policies.sql` | Todas as policies de RLS. |
| `008_idempotency_keys.sql` | Chaves de idempotência (adição ao plano). |
| `009_auth_hardening.sql` | Remove os resíduos da `001`, tira do papel `authenticated` as escritas que só a API pode fazer e adiciona o gate de MFA (`meets_mfa_policy`) como policy restritiva em todas as tabelas de dados. |

## Comandos

| Comando | Finalidade |
| --- | --- |
| `npm run dev` | Servidor com recarga automática. |
| `npm run build` | Compila para `dist`. |
| `npm start` | Executa a distribuição compilada. |
| `npm test` | Testes unitários com Vitest. |
| `npm run typecheck` | Verificação TypeScript. |
| `npm run check` | Verificação TypeScript e testes. |

Um teste isolado: `npx vitest run src/supabase/middleware.test.ts`, ou por nome com `npx vitest run -t "trecho do nome"`.

## Autenticação

**A API não emite sessão.** Quem autentica é o Supabase Auth, falando direto com o frontend; o backend apenas valida o `access_token` que chega em cada requisição. Não existe nenhuma rota `/auth/*` aqui.

O frontend oferece três entradas — Google, Discord e e-mail com senha — todas em **PKCE**, sempre retornando por `/auth/callback`. A verificação em duas etapas por TOTP é **opt-in**: o usuário cadastra o autenticador em *Configurações*.

### O que o guard faz por requisição

`requireAuth(minimumAal)` (`src/supabase/middleware.ts`) executa, nesta ordem:

1. Lê o `Authorization: Bearer` com um formato estrito de JWT e limite de bytes (`MAX_AUTH_TOKEN_BYTES`).
2. Decodifica as claims **sem confiar nelas** e recusa de imediato o que não fecha: `alg: none`, `sub` fora do formato UUID, `role` diferente de `authenticated`, `aud` sem `authenticated`, `exp`/`iat`/`nbf` incoerentes com a tolerância de relógio (`AUTH_CLOCK_SKEW_SECONDS`) e `amr` com carimbo no futuro.
3. Chama `auth.getUser(token)` no Supabase, que valida a **assinatura** server-side, e confere que o `sub` do token corresponde ao usuário devolvido. Uma falha 5xx do Supabase vira `502`, não `401`, para não deslogar todo mundo durante uma indisponibilidade.
4. Aplica a política de MFA: se a conta tem qualquer fator verificado, **só JWT `aal2` passa** — mesmo em rotas declaradas como `aal1`. Contas sem fator seguem em `aal1`.
5. Publica `request.auth` com o cliente Supabase do usuário (anon key + JWT, portanto sob RLS).

### Reautenticação recente

`requireRecentAuthentication` compara o `amr` do token com `SENSITIVE_AUTH_MAX_AGE_SECONDS` (15 minutos por padrão). `DELETE /profile` exige isso: uma aba esquecida aberta há horas não exclui a conta, mesmo com a sessão válida. A resposta é `403 reauthentication_required`, e o frontend orienta a entrar de novo.

### Duas camadas para a mesma regra

O gate de MFA existe no guard **e** no banco (`meets_mfa_policy()`, migration `009`, como policy restritiva). A duplicação é proposital: um JWT `aal1` de uma conta com autenticador não passa nem pela API nem por uma chamada PostgREST direta com a anon key.

### Diferença em relação ao plano

O plano descrevia autenticação por e-mail como identificador e TOTP como fator obrigatório, com senha interna cifrada em `user_credentials`. Isso foi **abandonado**: o produto passou a usar login social e senha, TOTP virou opcional, e a tabela de credenciais foi removida pela migration `009`. A `001` continua no repositório apenas para preservar a ordem das migrations em bancos que chegaram a aplicá-la.

## Endpoints

Todas as rotas de dados exigem `Authorization: Bearer <access_token>`. O nível mínimo é **AAL1**, elevado automaticamente para **AAL2** em qualquer conta que tenha um autenticador verificado.

| Método | Rota | Auth | Descrição |
| --- | --- | :---: | --- |
| GET | `/health` | — | Verificação de disponibilidade. |
| GET | `/profile` | sessão | Dados do perfil. |
| PATCH | `/profile` | sessão | Edita o nome de exibição. |
| DELETE | `/profile` | sessão + recente | Exclui a conta. Exige `confirmEmail` igual ao e-mail da conta e autenticação recente. |
| GET | `/campaigns` | sessão | Lista campanhas. |
| GET | `/campaigns/:id` | sessão | Uma campanha. |
| POST | `/campaigns` | sessão | Cria campanha. |
| PATCH | `/campaigns/:id` | sessão | Edita campanha. |
| DELETE | `/campaigns/:id` | sessão | Exclui campanha e suas mesas. |
| GET | `/campaigns/:campaignId/tabletops` | sessão | Lista mesas da campanha. |
| POST | `/campaigns/:campaignId/tabletops` | sessão | Cria mesa. |
| GET | `/tabletops/:id` | sessão | Metadados da mesa, sem o snapshot. |
| PATCH | `/tabletops/:id` | sessão | Renomeia a mesa. |
| DELETE | `/tabletops/:id` | sessão | Exclui a mesa. |
| GET | `/tabletops/:id/snapshot` | sessão | Baixa o snapshot. |
| PUT | `/tabletops/:id/snapshot` | sessão | Grava o snapshot com concorrência otimista. |
| GET | `/library/tokens` | sessão | Lista a biblioteca de tokens. |
| POST | `/library/tokens` | sessão | Cria item de token. |
| PATCH | `/library/tokens/:id` | sessão | Edita item de token. |
| DELETE | `/library/tokens/:id` | sessão | Exclui item de token. |
| GET | `/library/objects` | sessão | Lista a biblioteca de objetos. |
| POST | `/library/objects` | sessão | Cria item de objeto. |
| PATCH | `/library/objects/:id` | sessão | Edita item de objeto. |
| DELETE | `/library/objects/:id` | sessão | Exclui item de objeto. |
| POST | `/assets/upload` | sessão | Envia imagem (multipart, campo `file`). |
| GET | `/assets/:id` | sessão | Metadados e URL assinada. |
| POST | `/assets/sign` | sessão | Assina várias imagens de uma vez. |
| DELETE | `/assets/:id` | sessão | Remove imagem do Storage e do banco. |
| POST | `/guest/upload-campaign` | sessão | Sobe uma campanha inteira do modo convidado. |

### Sincronização de snapshot

`PUT /tabletops/:id/snapshot` recebe `{ expectedRevision, snapshot }`. A gravação só acontece se `revision` no banco ainda for igual a `expectedRevision`; o Postgres resolve isso em um único `UPDATE`, então duas abas não se sobrescrevem em silêncio. Use `expectedRevision: 0` na primeira gravação.

Em caso de divergência a resposta é `409` com a revisão atual em `error.details`. O cliente deve baixar o snapshot remoto e decidir o que fazer — não existe merge automático.

O servidor **não revalida o documento campo a campo**. A normalização completa vive em `model.ts`, no frontend, e roda ao salvar e ao carregar; duplicá-la aqui criaria duas fontes de verdade. O que o backend garante é: limite de tamanho do corpo, JSON de objeto, versão conhecida (1 ou 2) e isolamento por RLS.

### Imagens

No editor local as imagens são Data URLs dentro do documento. Enviá-las em cada snapshot faria o mesmo mapa subir a cada sincronização. O fluxo esperado é:

1. `POST /assets/upload` com o arquivo → devolve `id` e URL assinada.
2. No snapshot enviado ao servidor, a Data URL é substituída por `asset://<id>`.
3. Ao abrir a mesa, `POST /assets/sign` resolve todas as referências de uma vez.

A deduplicação é por SHA-256 dentro da conta: enviar o mesmo arquivo duas vezes reaproveita o registro existente.

### Idempotência

`POST /guest/upload-campaign` aceita o cabeçalho `Idempotency-Key`. Repetir a mesma chave com o mesmo corpo devolve o resultado já gravado, em vez de duplicar a campanha. Repetir com corpo diferente responde `409`.

## Segurança

| Aspecto | Medida |
| --- | --- |
| Assinatura do token | Verificada pelo Supabase em `auth.getUser`. As claims decodificadas localmente servem só para recusar cedo o que já está errado. |
| Service role key | Apenas no backend. Usada para excluir conta, escrever no Storage, gravar metadados de asset e ler chaves de idempotência. |
| Isolamento entre contas | RLS no banco. Cada tabela nasce com RLS habilitada; as policies estão em `007` e `009`. |
| Gate de MFA | `requireAuth` na API e `meets_mfa_policy()` como policy restritiva no banco. Conta com autenticador verificado exige `aal2` nas duas camadas. |
| Escrita de assets | `insert/update/delete` em `public.assets` e em `storage.objects` foram revogados de `authenticated` (migration `009`). O browser só faz `SELECT`; MIME, tamanho, hash e cota são validados pela API. |
| Exclusão de perfil | `delete` em `public.profiles` revogado de `authenticated`. Só `DELETE /profile` remove a conta, com confirmação de e-mail e autenticação recente. |
| `idempotency_keys` | RLS habilitada e **nenhuma policy**: inalcançável por `anon` e `authenticated`. |
| Rate limiting | Global, com IP confiável derivado de `TRUST_PROXY_HOPS`. |
| Cabeçalhos | `no-store`, `nosniff`, `DENY` em frame, `no-referrer` e HSTS em produção. |
| Erros | Falhas inesperadas nunca devolvem a mensagem original; o detalhe fica no log, com `authorization` e `cookie` redigidos. |

## Validação pendente

> [!IMPORTANT]
> Verificado em 15/08/2026 contra o projeto configurado no `.env.local` do frontend: o projeto **existe e responde**, com Google, Discord e e-mail habilitados, cadastro aberto e confirmação de e-mail exigida. As migrations `002`–`008` **estão aplicadas** (as tabelas respondem por PostgREST, e `idempotency_keys` recusa o papel `anon` como esperado).
>
> **A `009_auth_hardening.sql` ainda NÃO foi aplicada** — `public.user_credentials` continua existindo. Enquanto ela não rodar, o papel `authenticated` mantém as escrituras diretas em `assets`, `storage.objects` e `profiles`, e o gate de MFA existe apenas na API. Aplicar essa migration é o passo que fecha o desvio da API.

Os itens abaixo continuam **não exercitados**:

- Efeito real das policies de RLS com uma sessão autenticada de verdade.
- O gate `meets_mfa_policy()` contra um JWT `aal1` real de uma conta com autenticador.
- Criação do bucket `user-assets` e as policies de Storage.
- Login com Google, Discord e e-mail/senha ponta a ponta, incluindo o retorno PKCE em `/auth/callback`.
- Recuperação de senha (depende do SMTP do projeto) e confirmação de e-mail no cadastro.
- Cadastro, uso e remoção de um fator TOTP.
- `403 reauthentication_required` na exclusão de conta com sessão antiga.
- Upload e assinatura de imagens contra o Storage.
- Concorrência otimista do snapshot com duas sessões simultâneas.

O que foi verificado: `npm run check` verde — `tsc -b` sem erros e 50 testes unitários passando, incluindo a suíte de `middleware.test.ts` sobre parsing de token, política de MFA e reautenticação recente.

## Adições ao plano

Além do que a Fase 1 previa:

- `008_idempotency_keys.sql` e o helper correspondente, exigidos pela retomada do envio de campanha do convidado.
- `POST /assets/sign`, para resolver todas as referências `asset://` de uma cena em uma requisição.
- `GET /campaigns/:id` e `GET /tabletops/:id`, que o plano não listava.
- Checagem de posse da campanha na policy de escrita de `tabletops`, que impede criar uma mesa dentro da campanha de outra conta.
- Zod 4 em vez de 3, exigido por `fastify-type-provider-zod` 5.
- Troca do fluxo de autenticação próprio pelo Supabase Auth nativo (Google, Discord e e-mail/senha, com TOTP opcional), removendo o módulo `/auth/*` e a tabela `user_credentials`.
- `009_auth_hardening.sql`: gate de MFA no banco e revogação das escritas que só a API pode fazer.
- `requireRecentAuthentication`, exigido por `DELETE /profile`.
