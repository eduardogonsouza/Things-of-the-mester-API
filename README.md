# Things of the Mester — API

Backend do Mester Tabletop. Fornece autenticação por e-mail e código TOTP, campanhas, mesas, biblioteca global do mestre, armazenamento de imagens e sincronização de snapshots.

O editor continua sendo local-first: o backend recebe snapshots coalescidos, nunca movimentos individuais.

Estado atual: **Fase 1 do plano de implementação**. O código está completo e compila, mas nenhuma migration foi aplicada e nenhum fluxo foi exercitado contra um projeto Supabase real — veja [Validação pendente](#validação-pendente).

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

Gere a chave de cifragem e coloque em `CREDENTIAL_ENCRYPTION_KEY`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

> [!WARNING]
> Trocar `CREDENTIAL_ENCRYPTION_KEY` depois que houver contas criadas torna todas elas inacessíveis: a senha interna deixa de ser decifrável e nenhum login completa. Guarde a chave junto com os demais segredos de produção.

Preencha `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` com os valores do painel do projeto.

## Preparação do banco

As migrations assumem um banco vazio. Rode uma única vez:

```bash
npx supabase init          # cria config.toml, preserva supabase/migrations
npx supabase link --project-ref <ref-do-projeto>
npx supabase db push
```

Depois, no painel do Supabase, em **Authentication → Providers**, mantenha o provedor de e-mail ativo (o backend usa `signInWithPassword` internamente) e desative confirmação por e-mail — as contas já nascem com `email_confirm: true`.

> [!NOTE]
> A migration `006` cria o bucket e as policies em `storage.objects`. Dependendo das permissões do papel usado pela CLI, esse trecho pode ser recusado. Se isso acontecer, crie o bucket `user-assets` como privado pelo painel e aplique as quatro policies daquele arquivo em **Storage → Policies**; o restante da migration não depende disso.

| Migration | Conteúdo |
| --- | --- |
| `001_user_credentials.sql` | Senha interna cifrada, códigos de recuperação e as funções `auth_user_id_by_email` e `auth_totp_factor_id`. |
| `002_profiles.sql` | Perfil, trigger de criação automática e função compartilhada `set_updated_at`. |
| `003_campaigns.sql` | Campanhas. |
| `004_tabletops.sql` | Mesas, snapshot JSONB e contador `revision`. |
| `005_library.sql` | Biblioteca de tokens e de objetos. |
| `006_assets.sql` | Imagens, deduplicação por SHA-256, cota e bucket do Storage. |
| `007_rls_policies.sql` | Todas as policies de RLS. |
| `008_idempotency_keys.sql` | Chaves de idempotência (adição ao plano). |

## Comandos

| Comando | Finalidade |
| --- | --- |
| `npm run dev` | Servidor com recarga automática. |
| `npm run build` | Compila para `dist`. |
| `npm start` | Executa a distribuição compilada. |
| `npm test` | Testes unitários com Vitest. |
| `npm run typecheck` | Verificação TypeScript. |
| `npm run check` | Verificação TypeScript e testes. |

Um teste isolado: `npx vitest run src/modules/auth/credentials.test.ts`, ou por nome com `npx vitest run -t "trecho do nome"`.

## Autenticação

O usuário informa o **e-mail apenas como identificador**. A autenticação real acontece pelo **código TOTP** do aplicativo autenticador. Nenhum e-mail é enviado em nenhum momento: sem OTP, sem magic link, sem confirmação.

O Supabase só aceita TOTP como segundo fator, então precisa existir um primeiro. O backend gera uma **senha interna aleatória de 256 bits**, invisível ao usuário, guardada cifrada com AES-256-GCM em `user_credentials`. Ela serve unicamente para abrir a sessão AAL1 que antecede o desafio TOTP.

### Cadastro

1. `POST /auth/register { email }`
2. O backend cria a conta, guarda a credencial cifrada, gera 10 códigos de recuperação e inscreve um fator TOTP.
3. A resposta traz `qrCodeSvg`, `totpUri`, `secret` e `recoveryCodes`.
4. O usuário registra o segredo no autenticador.
5. `POST /auth/verify-totp { email, code }` ativa o fator e devolve a sessão AAL2.

Os `recoveryCodes` aparecem **uma única vez**, nessa resposta. No banco ficam apenas hashes bcrypt.

### Login

1. `POST /auth/login { email }` → `{ factorId }`
2. `POST /auth/verify-totp { email, code }` → sessão AAL2

### Perda do autenticador

`POST /auth/recover-mfa { email, recoveryCode }` consome um código de recuperação, remove o fator antigo e devolve um QR Code novo. Cada código vale uma troca.

### Diferença em relação ao plano

O plano previa que o frontend recebesse a sessão AAL1 e chamasse `auth.mfa.challengeAndVerify` por conta própria. Aqui a verificação acontece **no servidor**, em `/auth/verify-totp`.

O motivo é que as duas exigências do plano são incompatíveis entre si: ele pede que `/auth/login` responda de forma idêntica para e-mails existentes e inexistentes, e ao mesmo tempo que essa resposta contenha tokens AAL1 reais — que só é possível produzir para contas que existem. Verificando no servidor, `/auth/login` devolve apenas um `factorId` (aleatório quando o e-mail é desconhecido), com tempo de resposta constante, e o frontend só recebe tokens depois que a posse do autenticador foi comprovada.

## Endpoints

Todas as rotas de dados exigem `Authorization: Bearer <access_token>` com sessão **AAL2**. Uma sessão AAL1 não alcança nenhum dado do usuário.

| Método | Rota | Auth | Descrição |
| --- | --- | :---: | --- |
| GET | `/health` | — | Verificação de disponibilidade. |
| POST | `/auth/register` | — | Cria a conta e devolve o QR Code e os códigos de recuperação. |
| POST | `/auth/login` | — | Primeira etapa; devolve `factorId`. |
| POST | `/auth/verify-totp` | — | Valida o código e devolve a sessão AAL2. |
| POST | `/auth/recover-mfa` | — | Troca o autenticador com um código de recuperação. |
| GET | `/profile` | AAL2 | Dados do perfil. |
| PATCH | `/profile` | AAL2 | Edita o nome de exibição. |
| DELETE | `/profile` | AAL2 | Exclui a conta. Exige o código TOTP no corpo. |
| GET | `/campaigns` | AAL2 | Lista campanhas. |
| GET | `/campaigns/:id` | AAL2 | Uma campanha. |
| POST | `/campaigns` | AAL2 | Cria campanha. |
| PATCH | `/campaigns/:id` | AAL2 | Edita campanha. |
| DELETE | `/campaigns/:id` | AAL2 | Exclui campanha e suas mesas. |
| GET | `/campaigns/:campaignId/tabletops` | AAL2 | Lista mesas da campanha. |
| POST | `/campaigns/:campaignId/tabletops` | AAL2 | Cria mesa. |
| GET | `/tabletops/:id` | AAL2 | Metadados da mesa, sem o snapshot. |
| PATCH | `/tabletops/:id` | AAL2 | Renomeia a mesa. |
| DELETE | `/tabletops/:id` | AAL2 | Exclui a mesa. |
| GET | `/tabletops/:id/snapshot` | AAL2 | Baixa o snapshot. |
| PUT | `/tabletops/:id/snapshot` | AAL2 | Grava o snapshot com concorrência otimista. |
| GET | `/library/tokens` | AAL2 | Lista a biblioteca de tokens. |
| POST | `/library/tokens` | AAL2 | Cria item de token. |
| PATCH | `/library/tokens/:id` | AAL2 | Edita item de token. |
| DELETE | `/library/tokens/:id` | AAL2 | Exclui item de token. |
| GET | `/library/objects` | AAL2 | Lista a biblioteca de objetos. |
| POST | `/library/objects` | AAL2 | Cria item de objeto. |
| PATCH | `/library/objects/:id` | AAL2 | Edita item de objeto. |
| DELETE | `/library/objects/:id` | AAL2 | Exclui item de objeto. |
| POST | `/assets/upload` | AAL2 | Envia imagem (multipart, campo `file`). |
| GET | `/assets/:id` | AAL2 | Metadados e URL assinada. |
| POST | `/assets/sign` | AAL2 | Assina várias imagens de uma vez. |
| DELETE | `/assets/:id` | AAL2 | Remove imagem do Storage e do banco. |
| POST | `/guest/upload-campaign` | AAL2 | Sobe uma campanha inteira do modo convidado. |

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
| Senha interna | 256 bits aleatórios, cifrados com AES-256-GCM. Nunca sai do backend. |
| Service role key | Apenas no backend. Usada só para criar conta, ler credenciais, gerenciar MFA e excluir conta. |
| Isolamento entre contas | RLS no banco. Cada tabela nasce com RLS habilitada; as policies estão em `007`. |
| `user_credentials` e `idempotency_keys` | RLS habilitada e **nenhuma policy**: inalcançáveis por `anon` e `authenticated`. |
| Enumeração no login | `/auth/login` responde 200 com formato idêntico e duração mínima constante (`AUTH_CONSTANT_RESPONSE_MS`). |
| Exclusão de conta | Exige o código TOTP no momento da ação, não apenas uma sessão AAL2 aberta. |
| Rate limiting | Global e mais restrito nas rotas de autenticação. |
| Erros | Falhas inesperadas nunca devolvem a mensagem original; o detalhe fica no log. |

> [!IMPORTANT]
> `POST /auth/register` revela se um e-mail já está cadastrado, ao responder `409`. Isso é inerente ao produto: sem envio de e-mail, não existe forma de aceitar o cadastro e avisar o dono do endereço depois. O plano original descreve o mesmo comportamento.

## Validação pendente

Nenhum projeto Supabase existe ainda, então os itens abaixo **não foram exercitados**:

- Aplicação das migrations e criação do bucket.
- Comportamento real das policies de RLS.
- Fluxos de cadastro, login, recuperação e exclusão de conta ponta a ponta.
- Upload e assinatura de imagens contra o Storage.
- Concorrência otimista do snapshot com duas sessões simultâneas.

O que foi verificado: `tsc -b` sem erros, 26 testes unitários passando, servidor subindo e respondendo `/health` com 200 e rotas protegidas com 401.

## Adições ao plano

Além do que a Fase 1 previa:

- `008_idempotency_keys.sql` e o helper correspondente, exigidos pela retomada do envio de campanha do convidado.
- `POST /assets/sign`, para resolver todas as referências `asset://` de uma cena em uma requisição.
- `GET /campaigns/:id` e `GET /tabletops/:id`, que o plano não listava.
- Checagem de posse da campanha na policy de escrita de `tabletops`, que impede criar uma mesa dentro da campanha de outra conta.
- Zod 4 em vez de 3, exigido por `fastify-type-provider-zod` 5.
