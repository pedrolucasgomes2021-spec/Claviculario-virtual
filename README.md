# 🔑 Claviculário Virtual

Sistema de controle de chaves com dois quadros — **Portaria** e **Time de FM** —
numa grade animada de chaves penduradas em ganchos, igual ao claviculário físico.

- **Perfil usuário (sem login):** toca na chave, informa o nome e retira/devolve.
  Data e horário são registrados automaticamente (exibidos em America/Sao_Paulo).
- **🔵 Chave azul (normal):** retirada direta.
- **🔴 Chave vermelha (restrita):** não sai direto. A pessoa informa o nome,
  vira uma **solicitação pendente** e o gerenciador de facilities aprova ou
  recusa. Só a aprovação registra a retirada, com quem pegou e a liberação do
  gerenciador no histórico.
- **Devolução:** simples para qualquer chave.
- **Gerenciador de facilities:** gerencia os dois quadros — cadastra, numera,
  edita e remove chaves, cadastra locais, define a cor, acompanha
  disponibilidade, solicitações pendentes e o histórico completo.

Os quadros começam **vazios**: as chaves reais são cadastradas manualmente pelo
gerenciador, direto no site.

## Como funciona (arquitetura)

| Parte | Onde roda |
| --- | --- |
| Site (React + Vite, estático) | GitHub Pages, publicado pelo GitHub Actions a cada push na `main` |
| Dados compartilhados (chaves, locais, solicitações, histórico) | Supabase (Postgres gratuito) |
| Login do gerenciador | Supabase Auth (usuário criado pelo dono no painel) |
| Regras de retirada/liberação | Funções RPC no Postgres (`supabase/setup.sql`), validadas no servidor |

O GitHub Pages não tem backend, por isso os dados vivem no Supabase: todo mundo
que escaneia o QR Code enxerga o mesmo quadro, em tempo real.

**Segurança:** a `VITE_SUPABASE_ANON_KEY` é pública por desenho (vai no site).
Quem protege os dados é o Row Level Security + as funções RPC do
`supabase/setup.sql`: visitante não escreve direto em nenhuma tabela, chave
vermelha só sai com aprovação de usuário logado e nenhuma senha fica no código.
**Nunca** coloque a `service_role` key no site nem neste repositório.

## Passo a passo para colocar no ar

### 1. Criar o projeto no Supabase

1. Acesse [supabase.com](https://supabase.com), crie a conta e um projeto novo
   (plano gratuito). Guarde a senha do banco que você definir lá — ela não vai
   para o site nem para o GitHub.
2. No painel do projeto, abra **SQL Editor → New query**, cole o conteúdo
   inteiro de [`supabase/setup.sql`](supabase/setup.sql) e clique em **Run**.
   Isso cria tabelas, RLS e as funções de retirada/solicitação/aprovação.
   Pode rodar de novo sem apagar dados (é idempotente).

### 2. Criar o usuário do gerenciador

1. No Supabase, vá em **Authentication → Users → Add user → Create new user**.
2. Crie o usuário do gerenciador de facilities com um e-mail e uma senha forte
   definidos por você, e marque **Auto Confirm User**.
3. É com esse e-mail e senha que o gerenciador entra na aba **Gerenciador FM**
   do site. A senha fica só no Supabase — nunca neste repositório.

> Dica: em **Authentication → Sign In / Providers → Email**, desative
> "Allow new users to sign up" para ninguém criar conta sozinho. Só o usuário
> que você criou consegue entrar como gerenciador.

### 3. Configurar as variáveis no GitHub

1. No Supabase, em **Project Settings → API**, copie a **Project URL** e a
   **anon public key**.
2. Neste repositório no GitHub, vá em **Settings → Secrets and variables →
   Actions → Variables → New repository variable** e crie:
   - `VITE_SUPABASE_URL` = a Project URL
   - `VITE_SUPABASE_ANON_KEY` = a anon public key

### 4. Ativar o GitHub Pages

1. No repositório, vá em **Settings → Pages**.
2. Em **Build and deployment → Source**, escolha **GitHub Actions**.
3. Vá na aba **Actions**, abra o workflow **Publicar no GitHub Pages** e clique
   em **Run workflow** (ou faça qualquer push na `main`).

URL final esperada:

**https://pedrolucasgomes2021-spec.github.io/Claviculario-virtual/**

Sem as variáveis do passo 3, o site publica mesmo assim, mas mostra a tela de
"configuração pendente" em vez de dados — é só configurar e rodar o workflow
de novo.

### 5. Cadastrar as chaves

Abra o site, entre na aba **Gerenciador FM** com o usuário do passo 2 e
cadastre as chaves de cada quadro: ambiente (Portaria ou FM), número, nome,
local (opcional) e cor (azul normal ou vermelha restrita).

### 6. QR Codes para imprimir

Gere **um QR Code para cada quadro**, apontando direto para o ambiente certo:

- **Portaria:** `https://pedrolucasgomes2021-spec.github.io/Claviculario-virtual/?board=portaria`
- **Time de FM:** `https://pedrolucasgomes2021-spec.github.io/Claviculario-virtual/?board=fm`

Imprima e cole cada um perto do claviculário físico correspondente. A pessoa
escaneia com a câmera do celular, cai direto na grade daquele quadro, toca na
chave e coloca o nome.

## Desenvolvimento local

```bash
npm install
cp .env.example .env   # preencha com a URL e a anon key do seu Supabase
npm run dev            # http://localhost:5173
npm test               # testes da lógica (cores, nomes, números, fuso)
npm run build          # build estático em dist/
```

Sem `.env`, o site local mostra a tela de configuração pendente.

## Estrutura

```
src/App.tsx            interface: grade animada, modal de retirada, área do gerenciador
src/lib/logic.ts       regras puras testáveis (quadros, cores, validações, fuso)
src/lib/supabase.ts    cliente do Supabase a partir das variáveis públicas
supabase/setup.sql     tabelas, RLS e funções RPC (rode uma vez no Supabase)
.github/workflows/     publicação automática no GitHub Pages
tests/                 testes unitários da lógica
```
