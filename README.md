# appFincance

App de finanças para autônomos, feito para a rotina de uma personal trainer: **alunos e cobranças**, **carteira Negócio** e **carteira Pessoal** separadas, lançamento rápido pelo iPhone. Código próprio, sem Supabase.

Estão prontas as **Fases 1 e 2** (núcleo, cobranças, contratos e parcelas) e a **Fase 3** (importação de extrato, orçamento, metas e investimentos).

## O que já funciona

- **Login sem senha:** passkeys (Face ID no iPhone) por WebAuthn. O primeiro usuário se cadastra; depois o cadastro fecha (`ALLOW_REGISTRATION=false`).
- **Duas carteiras** (Negócio e Pessoal) criadas no cadastro, com categorias iniciais. Funcionam como etiqueta: quando a conta bancária é uma só, cada lançamento pode ser trocado de carteira pelo Início.
- **Lançamentos** de entrada e saída em centavos, com categoria, data e descrição.
- **Alunos** com plano, valor e dia de vencimento (1 a 28).
- **Cobranças:** gera o mês para todos os alunos ativos (idempotente), marca como paga (cria a receita na carteira Negócio, sem duplicar) e abre o WhatsApp com a mensagem de lembrete pronta. "Atrasada" é calculada, não gravada.
- **Contratos e parcelas:** contratos a receber (atléticas, eventos) ou a pagar (aluguel de quadra, equipamento), em parcelas iguais (a soma fecha no centavo, com o dia do vencimento preservado mês a mês) ou uma a uma, com data e valor próprios. "Recebi" e "Paguei" criam o lançamento na carteira, sem duplicar. Atraso é calculado. O contrato se encerra sozinho quando não resta parcela pendente. Cancelar o contrato cancela só o que está pendente. Há uma projeção de entradas e saídas dos próximos 6 meses.
- **Importar extrato (OFX ou CSV do Nubank):** a prévia separa o que é novo, o que já foi importado e o que confere com um lançamento manual (mesmo tipo e valor, até 3 dias de diferença). Duplicados e conciliações valem em qualquer carteira. Confirmar concilia os manuais, em vez de duplicar, e importa o resto sem categoria. Repetir o mesmo arquivo não duplica, porque cada linha do banco tem identificador único. Dá para classificar qualquer lançamento pelo Início.
- **Orçamento:** limite mensal por categoria (carteira Pessoal), sugestão de limites pela média dos meses fechados e o cartão "hoje você pode gastar" (o que sobra do limite do mês, sem contar hoje, dividido pelos dias que faltam).
- **Como contar meu dinheiro:** configuração que decide se orçamento, "posso gastar hoje" e sobra das metas contam as duas carteiras (padrão, não exige classificar nada) ou só a Pessoal.
- **Investimentos:** serve para qualquer tipo. Ela registra aplicações e resgates e, quando quiser, informa o valor de hoje; o rendimento é a diferença. Sem o valor de hoje o app não inventa rendimento. Não mexe nas carteiras.
- **Metas:** valor, prazo e aportes. O app calcula quanto guardar por mês, arredondando para cima, e compara o total com a sobra média da carteira Pessoal.
- **Resumo do mês:** saldo e movimento por carteira; a receber, atrasado e recebido.
- **PWA:** instala pela Tela de Início do iPhone; o service worker guarda só o app, nunca dados da API.

## Estrutura

```
api/          Fastify + TypeScript + Postgres (Drizzle)
  migrations/ SQL versionado: esquema, RLS e permissões
  src/auth/   passkeys, sessões, seed de carteiras
  src/routes/ lançamentos, resumo, alunos, cobranças, contratos
  test/       testes de integração contra Postgres real
web/          React + Vite, PWA mobile-first
Dockerfile    API + web numa imagem só (mesma origem)
```

## Segurança: o que está implementado

| Camada | Medida |
| --- | --- |
| Login | Passkeys com verificação de usuário obrigatória; challenge de uso único e expira em 5 min |
| Sessão | Token aleatório de 256 bits; só o hash SHA-256 vai ao banco; cookie `HttpOnly`, `Secure`, `SameSite=Strict` (`__Host-` em produção); janela de 30 dias |
| CSRF | `SameSite=Strict` e checagem de `Origin` em toda mutação |
| Isolamento | RLS **forçada** em todas as tabelas financeiras, por `app.user_id` definido em cada transação. Sem ele, nenhuma linha aparece |
| Papéis | O app conecta como `app_runtime` (sem superuser, sem `BYPASSRLS`). Migrações rodam com outro usuário, o dono |
| Integridade | Chaves estrangeiras compostas `(user_id, id)`: não dá para apontar para a carteira de outro usuário. Valores em centavos, sempre positivos |
| Auditoria | `audit_log` só aceita INSERT pelo runtime |
| HTTP | CSP restrita à própria origem, HSTS em produção, `no-store` na API, rate limit (mais rígido nas rotas de login), corpo limitado a 100 KB |
| Validação | Toda entrada passa por zod; erros internos não vazam detalhes |

Os testes provam o isolamento: com a RLS desligada de propósito, os testes de isolamento falham.

## Rodar local

Requisitos: Node 22+, Docker (ou um Postgres 16).

```bash
docker compose up -d

cd api
cp .env.example .env        # ajuste as senhas
npm ci
npm run migrate             # cria o esquema e o papel app_runtime
npm run dev                 # API em http://localhost:3000

cd ../web
npm ci
npm run dev                 # app em http://localhost:5173 (proxy para a API)
```

Com `npm run dev` no web, deixe `ORIGIN=http://localhost:5173` no `.env` da API. Para servir o app pela própria API, rode `npm run build` no web e use `ORIGIN=http://localhost:3000`.

**Passkeys exigem contexto seguro.** `localhost` funciona no computador. Para testar no iPhone é preciso HTTPS (um túnel como o `cloudflared`, ou o deploy).

## Testes

```bash
# crie um banco separado: os testes APAGAM as tabelas
docker compose exec db createdb -U app_owner appfin_test

cd api
TEST_OWNER_URL=postgres://app_owner:dev_owner_password@localhost:5432/appfin_test \
TEST_RUNTIME_URL=postgres://app_runtime:test_runtime_pw@localhost:5432/appfin_test \
npm test

cd ../web && npm test
```

## Deploy (sugestão: Cloud Run + Cloud SQL)

- Imagem pelo `Dockerfile`. Variáveis: `NODE_ENV=production`, `ORIGIN=https://seu.dominio`, `RP_ID=seu.dominio`, `TRUST_PROXY=true`, `DATABASE_URL` (como `app_runtime`).
- Segredos (`DATABASE_URL`, `MIGRATION_DATABASE_URL`, `APP_RUNTIME_PASSWORD`) no Secret Manager. Nada disso entra no repositório.
- Migrações: `npm run migrate:prod` com o usuário dono, num job separado do serviço.
- Ligue backup automático e recuperação pontual (PITR) no Cloud SQL.

## Roadmap

1. **Fase 1 (pronta):** núcleo, alunos e cobranças.
2. **Fase 2 (pronta):** contratos com atléticas, parcelas a receber e a pagar, projeção de caixa. Falta o webhook do Asaas para Pix recebido.
3. **Fase 3 (pronta):** orçamento, "posso gastar hoje", metas, investimentos e importação do extrato com conciliação.
4. **Fase 4:** agregador de banco (Pluggy ou Belvo), só se a importação manual não bastar.

## Limitações conhecidas

- **O leitor de extrato foi testado com arquivos que escrevi seguindo o formato OFX e o CSV de conta do Nubank, não com um arquivo real.** Antes de confiar, importe um extrato real e confira a prévia. O CSV da fatura do cartão tem outro formato e não é lido.
- **Aplicações no extrato contam como gasto.** A linha do Nubank "Aplicação" entra como saída e pesa no orçamento e na sobra, porque investimentos não estão ligados às carteiras. Dá para pular a linha na importação ou classificar o lançamento.
- "Posso gastar hoje" conta todos os gastos no escopo escolhido, inclusive os sem categoria e os de categorias sem limite.

- **Os fluxos de verificação de passkey (cadastro e login) não têm teste automatizado**, porque exigem um autenticador. Os testes cobrem challenge, regras de cadastro e sessão. Teste cadastro e login num aparelho real antes de usar.
- **Recuperação de acesso:** em Mais, Segurança, dá para cadastrar outros aparelhos, remover os antigos (a última passkey não sai) e gerar 10 códigos de recuperação de uso único. Sem passkey, ela entra com e-mail e um código ("Perdi meus aparelhos") e cadastra um aparelho novo. Se perder os aparelhos e nunca tiver gerado códigos, a recuperação é manual no banco. Gerar os códigos logo no começo é o que evita isso.
- Parcelas de contrato não têm categoria: o lançamento criado ao pagar fica sem categoria. As parcelas pagas valem só para a carteira escolhida (Negócio por padrão), sem estorno pela tela.
- Criptografia por campo com KMS entra junto com os primeiros dados sensíveis (tokens de agregador, na fase 4). Hoje não há esse tipo de dado.
- O `Dockerfile` e o PWA instalado no iPhone não foram testados neste ambiente. O build web, a CSP e a API servindo o app foram.
