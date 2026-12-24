# Backend v2: desenho

Branch `v2`. Objetivo: um backend mais simples de manter, com um modelo de dados único para dinheiro, em vez de várias tabelas que cada uma guarda um pedaço do saldo.

## Por que refazer

O backend atual cresceu em 22 migrações. Hoje o dinheiro está espalhado em `transactions`, `transfers`, `installments`, `investment_movements` e `goal_contributions`. Cada tela soma essas tabelas de um jeito, e é daí que vieram os bugs de saldo, duplicidade e "o que conta no total". Sobraram também tabelas do app antigo (`students`, `charges`).

## Princípio central: um livro-razão (ledger)

Toda movimentação de dinheiro é uma linha em `entries`. Saldo, extrato, relatórios, orçamento, metas e investimentos são consultas sobre `entries`. Não existe mais soma em tabela paralela.

```
accounts   (id, user_id, name, kind, opening_cents, archived_at)
             kind: checking | cash | card | benefit | investment | goal
entries    (id, user_id, account_id, occurred_on, amount_cents, category_id,
            description, kind, transfer_id, installment_id, external_id,
            keep_separate, created_at)
             amount_cents: positivo entra, negativo sai. Sempre inteiro em centavos.
             kind: normal | transfer | opening_adjust | yield
```

- Transferência: duas linhas (uma saída, uma entrada) com o mesmo `transfer_id`, criadas na mesma transação.
- Cartão de crédito: conta `card`, saldo negativo é a fatura. Fica fora do total, como hoje.
- Vale: conta `benefit`, fora do total e fora da conta padrão, como hoje.
- Investimento: conta `investment`. Aporte é transferência para ela. "Quanto vale hoje" gera uma linha `yield` com a diferença.
- Meta: conta `goal` com `target_cents` e `target_on`. Guardar é transferência para ela. O progresso é o saldo da conta.
- Saldo da conta = `opening_cents` + soma de `entries.amount_cents`. Total do painel = soma das contas `checking` e `cash`.

## Demais tabelas

```
users              (id, display_name, email, password_hash, created_at)
passkeys           (id, user_id, credential_id, public_key, counter, transports, label)
sessions           (id_hash, user_id, expires_at, created_at)
recovery_codes     (id, user_id, code_hash, used_at)
login_attempts     (key_hash, count, window_start)       -- sem RLS
categories         (id, user_id, name, parent_id, color)
category_rules     (id, user_id, pattern, category_id)
budgets            (user_id, category_id, limit_cents)
contracts          (id, user_id, name, direction, category_id)
installments       (id, contract_id, due_on, amount_cents, status, entry_id)
push_subscriptions (id, user_id, endpoint, p256dh, auth)
push_sent          (user_id, key, sent_on)
calendar_tokens    (user_id, token_hash)
audit_log          (id, user_id, action, at)
```

`installments.entry_id` liga a parcela paga à linha do livro-razão. Pagar a parcela cria a entry e marca a parcela, na mesma transação.

## Segurança (mantida do atual)

- RLS em todas as tabelas com `user_id`, via `app.user_id` por transação (`withUser`). Papel de runtime sem BYPASSRLS.
- Passkey (WebAuthn) mais e-mail e senha opcional (argon2id/scrypt), códigos de recuperação, bloqueio de tentativas no banco.
- Mutações exigem `Origin` igual ao configurado. Cookie `session` HttpOnly, SameSite=Lax, Secure.
- CSP estrita no front, sem estilos inline.
- Dinheiro sempre em inteiros. Validação com zod em toda entrada.
- Limite de taxa nas rotas de login, importação e teste de push.

## API v2

Prefixo `/api/v2`. Menos rotas, mais regulares.

```
auth      POST register/*, login/*, password/*, recovery/*, logout; GET/DELETE credentials; sessions/revoke-others
me        GET, PATCH, DELETE; GET export
accounts  GET, POST, PATCH :id, DELETE :id, POST :id/adjust (acertar saldo)
entries   GET (mês, conta, busca), POST, PATCH :id, DELETE :id
transfers POST, DELETE :id
dashboard GET (saldo, mês, para hoje, primeiros passos)
budget    GET, PUT :categoryId, DELETE :categoryId, GET suggestions
goals     GET, POST (cria conta goal), PATCH, DELETE; aportes são transfers
invest    GET, POST (cria conta investment), POST :id/value (valor de hoje)
contracts GET, POST, PATCH, DELETE; installments pay | cancel | patch
imports   POST preview, confirm (OFX, CSV, PDF); notes preview, confirm
duplicates GET, POST merge, POST auto
reports   GET (período, resumo para o contador)
categories, category-rules  CRUD
push, calendar-link, health
```

## Migração dos dados atuais

Script `api/scripts/migrate-v1-to-v2.ts`, executado por você no servidor, com backup antes:

1. wallets vira accounts (`is_benefit` vira `benefit`, `card` vira `card`).
2. transactions vira entries (despesa com sinal negativo).
3. transfers vira pares de entries com `transfer_id`.
4. investments e investment_movements viram contas `investment` mais transferências e linhas `yield`.
5. goals e goal_contributions viram contas `goal` mais transferências.
6. contracts e installments são copiados; parcelas pagas apontam para a entry correspondente.
7. Conferência no fim: saldo por conta antes e depois precisa bater, centavo a centavo. Se não bater, o script aborta e não grava nada.

## Ordem de construção

1. Schema, RLS e `withUser`, mais auth (passkey, senha, recuperação, bloqueio).
2. accounts, entries, transfers, dashboard.
3. categories, rules, budget, goals, invest.
4. contracts, installments, calendar, push.
5. imports, notes, duplicates, reports, export.
6. Script de migração e comparação de saldos.
7. Front novo (`web`) apontando para `/api/v2`.

Cada etapa só entra com testes passando. O v1 continua no ar até a migração ser conferida.
