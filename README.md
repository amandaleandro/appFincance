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
- **Importar extrato (OFX ou CSV do Nubank ou do Mercado Pago):** a prévia separa o que é novo, o que já foi importado e o que confere com um lançamento manual (mesmo tipo e valor, até 3 dias de diferença). Duplicados e conciliações valem em qualquer carteira. Confirmar concilia os manuais, em vez de duplicar, e importa o resto sem categoria. Repetir o mesmo arquivo não duplica, porque cada linha do banco tem identificador único. Dá para classificar qualquer lançamento pelo Início.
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

**Verificado:** a API compilada, com só as dependências de produção, rodando com `NODE_ENV=production`: migrações, `/api/health`, o app web na mesma origem, rota desconhecida do app caindo no `index.html`, `/api/*` inexistente dando 404, POST sem `Origin` recusado (403), HSTS, CSP, `no-store` na API e `sw.js` sem cache longo.
**Não verificado:** o `Dockerfile` (não havia Docker onde isto foi feito), o Cloud Run/Cloud SQL de verdade e o passkey em iPhone real. O primeiro deploy é, na prática, o teste.

Passos sugeridos (ajuste nomes, projeto e região):

```bash
# 1. Banco: Cloud SQL Postgres 16, com backup automático e PITR ligados
gcloud sql instances create appfin --database-version=POSTGRES_16 --region=southamerica-east1 \
  --tier=db-f1-micro --backup --enable-point-in-time-recovery
gcloud sql databases create appfin --instance=appfin

# 2. Segredos (valores só aqui, nunca no repositório)
printf '%s' "$SENHA_RUNTIME" | gcloud secrets create app-runtime-password --data-file=-
printf '%s' "postgres://app_runtime:$SENHA_RUNTIME@/appfin?host=/cloudsql/PROJETO:southamerica-east1:appfin" \
  | gcloud secrets create database-url --data-file=-
printf '%s' "postgres://dono:SENHA_DONO@/appfin?host=/cloudsql/PROJETO:southamerica-east1:appfin" \
  | gcloud secrets create migration-database-url --data-file=-

# 3. Imagem e migrações (job separado, com o usuário dono)
gcloud builds submit --tag southamerica-east1-docker.pkg.dev/PROJETO/app/appfin .
gcloud run jobs create appfin-migrate --image IMAGEM --command node --args dist/db/migrate.js \
  --set-secrets MIGRATION_DATABASE_URL=migration-database-url:latest,APP_RUNTIME_PASSWORD=app-runtime-password:latest \
  --set-cloudsql-instances PROJETO:southamerica-east1:appfin
gcloud run jobs execute appfin-migrate --wait

# 4. Serviço. ORIGIN e RP_ID precisam ser a URL final (o passkey fica preso a esse domínio)
gcloud run deploy appfin --image IMAGEM --region southamerica-east1 --allow-unauthenticated \
  --set-env-vars NODE_ENV=production,TRUST_PROXY=true,ORIGIN=https://SEU.DOMINIO,RP_ID=SEU.DOMINIO \
  --set-secrets DATABASE_URL=database-url:latest \
  --add-cloudsql-instances PROJETO:southamerica-east1:appfin
```

- Sem domínio próprio, use a URL `*.run.app` que o Cloud Run devolve (já é HTTPS). **Trocar de domínio depois invalida os passkeys**; por isso gere os códigos de recuperação antes.
- O primeiro cadastro é livre; depois disso, novos só com `ALLOW_REGISTRATION=true`. Cadastre a Larissa e deixe desligado.
- Teste o passkey no iPhone dela, pelo Safari, e use "Adicionar à Tela de Início".

## Roadmap

1. **Fase 1 (pronta):** núcleo, alunos e cobranças.
2. **Fase 2 (pronta):** contratos com atléticas, parcelas a receber e a pagar, projeção de caixa.  Recebimentos são marcados à mão ("Recebi"); não há integração de Pix.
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


## Navegação (simplificada)

O app tem três abas: **Início** (quanto entrou, saiu e sobrou), **A pagar** (contas e parcelas: lançar avulso, parcelado ou mensal e dar baixa com "Paguei") e **Mais**. As telas de alunos, cobranças mensais e contratos deixaram de aparecer; o código e a API continuam no repositório e o "Lançar" da aba Parcelas usa a mesma estrutura de contratos.

**Conciliação com contas a pagar:** ao importar o extrato, uma saída só é ligada a uma parcela a pagar se o valor for exatamente o mesmo e a data estiver até 5 dias do vencimento. Empate entre parcelas iguais não sugere nada. A prévia não grava nada; ao confirmar, a parcela fica paga e a linha do extrato vira o lançamento (sem duplicar), e reimportar o arquivo cai em "já importado".

**Extrato em PDF:** além de OFX e CSV, o import aceita o PDF baixado do app do banco (precisa ter texto; foto ou PDF escaneado não funciona). O servidor lê as linhas, e se não souber se um valor sem sinal é entrada ou saída, recusa o arquivo em vez de adivinhar. Foi feito a partir de layouts prováveis (tabela com data, descrição, valor e saldo, ou dia em cabeçalho), sem ter visto um PDF real do Nubank ou do Mercado Pago, então o OFX/CSV continuam sendo o caminho mais seguro.

**Simplificação (alunos e contratos saem da tela):** o app tem só entradas e saídas. Em *Agenda* cada uma pode ser *uma vez*, *parcelada* ou *todo mês*, com categoria opcional; ao pagar/receber (ou ao importar o extrato com mesmo valor e data perto), vira lançamento já categorizado. *Mais > Economizar* mostra o gasto por categoria contra a média, quanto sobra cortando 10/20/30% e o que já está agendado. As telas e rotas antigas de alunos, cobranças e contratos não aparecem mais; o código de API delas continua no repositório.

**PDF do Mercado Pago (testado com um extrato real de 209 linhas):** o sinal de cada valor sai da coluna *Saldo* (subiu = entrada, desceu = saída), e a soma lida precisa bater com *Entradas* e *Saídas* do cabeçalho; se não bater, nada é importado. O ID da operação vira o identificador, o mesmo do CSV do Mercado Pago, então importar o PDF e depois o CSV não duplica.

**Subcategorias e importação mais esperta:** categorias têm um nível de subcategorias (Alimentação › Mercado, Transporte › Combustível…); o orçamento e a tela Economizar somam as subcategorias na categoria de cima. Ao importar, a categoria é sugerida só por palavras claras da descrição (supermercado, drogaria, posto…) e Pix para pessoas fica sem categoria. Pix com o nome da própria pessoa (nome cadastrado ou titular do PDF) é tratado como transferência entre contas e fica de fora, a menos que ela marque "Contar mesmo assim". Quem já tinha conta cria as subcategorias em *Mais > Categorias > Adicionar as categorias sugeridas*.

## Equipe

Em Mais › Equipe, o dono da conta cria um convite (link de uso único, vale 7 dias) para outra pessoa entrar com o próprio login e ver os mesmos dados. Funciona também com o cadastro fechado.

| | Dono | Vê e lança | Só vê |
| --- | --- | --- | --- |
| Ver tudo, relatórios e planilha CSV | sim | sim | sim |
| Lançar, corrigir, apagar, importar | sim | sim | não |
| Equipe, avisos, calendário, Telegram, arquivo completo (JSON) | sim | não | não |

- Os dados continuam no nome do dono, então a RLS não mudou. O login do convidado aponta para o dono (`team_members`), e as rotas de dados trocam `req.userId` pelo dono em um lugar só (`useOwnerData`). Rota nova de dados entra nesse grupo em `api/src/app.ts`.
- Tirar alguém da equipe apaga o login e derruba as sessões. O que a pessoa lançou fica. Se alguém esquecer a senha e não tiver código de emergência, tire e convide de novo.
- `audit_log` guarda quem fez (`user_id`) e de quem são os dados (`owner_id`).
- Limites: cada login participa de uma conta só, até 20 pessoas, e o app ainda não mostra na tela quem fez cada lançamento. Quem já tem conta própria precisa usar outro e-mail.

## Marca do cliente e uso na empresa

Nome, cor, logo, ícones e categorias iniciais de empresa são configuração, sem mexer no código: [docs/MARCA.md](docs/MARCA.md).

## Backup, privacidade e edição

- **Backup**: `bash backup.sh` faz um `pg_dump` compactado em `backups/` e guarda os últimos 14. Agende na VPS com `crontab -e`:
  `0 3 * * * cd /opt/appfincance/appFincance && bash backup.sh >> backups/backup.log 2>&1`.
  Restaurar: `bash backup.sh --restore backups/arquivo.sql.gz` (apaga o banco atual, pede confirmação). Copie a pasta `backups/` para fora da VPS de vez em quando.
- **Meus dados** (Mais › Meus dados): baixar lançamentos em CSV, tudo em JSON, ou apagar a conta (`DELETE /api/me` com `{"confirm":"APAGAR"}`; apaga em cascata, o `audit_log` mantém só o registro).
- **Regras aprendidas**: "Sempre classificar assim" num lançamento grava uma regra (`category_rules`) que a importação aplica antes das palavras-chave do app.
- **Editar**: parcelas pendentes da Agenda (valor, vencimento, "repetir nas próximas"), nome e categoria do item; categorias podem ser renomeadas e apagadas (os lançamentos ficam sem categoria).
- Uma carteira só na interface. As rotas e tabelas antigas de alunos e cobranças foram removidas da API (as tabelas continuam no banco, sem uso).
- **Aplicação e resgate no extrato**: linhas como "Aplicação RDB", "Caixinha", "Resgate" são detectadas na importação e podem ir direto para um investimento (movimento com o identificador do banco, sem duplicar). Elas não contam como gasto nem ganho. Sem escolher investimento, seguem como lançamento comum.

## Painel, Agenda e relatórios

- **Relatórios** (Mais › Relatórios): mês, ano ou período, com gráficos, comparação com o período anterior, PDF (imprimir) e extrato em CSV por período.
- **Colar do Notas** (Mais › Colar do Notas): lê texto livre (`05/12 aluguel 1.200,00`, títulos de mês, "Entradas"/"Saídas"), mostra a prévia e não duplica o que já existe. Aceita datas passadas.
- **Painel**: gráficos dos últimos meses e por categoria, sugestão de contas que se repetem (`GET /api/recurring-suggestions`), comemoração de meta e botão de esconder valores (guardado só no aparelho).
- **Vencimentos** (antes chamada Agenda) em lista ou calendário. Cada categoria principal tem uma cor fixa nas listas.

## Saldo da conta

O Painel mostra o **saldo na conta**: saldo de partida + entradas − saídas − aplicações + resgates (`GET /api/balance`). Para acertar com o banco: "Acertar saldo" no Painel (`POST /api/balance`) ou, ao importar um extrato que informa o saldo (OFX com `LEDGERBAL`, PDF com "Saldo final"), marcar "Usar o saldo do extrato". Migration `0013` cria `wallets.opening_cents`.

## Segurança dos dados

- **Backups criptografados** (`backup.sh`): AES-256, chave em `/root/.appfin-backup.key` (criada na primeira execução; guarde uma cópia fora da VPS). Cada backup é aberto e conferido antes de ser aceito. `bash backup.sh --check ARQ` testa um arquivo; `--restore ARQ` restaura. Cópia para fora da VPS: `APPFIN_BACKUP_REMOTE="usuario@servidor:/pasta"` (scp por chave SSH).
- **VPS** (`harden-vps.sh`): firewall (22, 80, 443), fail2ban, atualizações de segurança automáticas e, opcionalmente, SSH só por chave.
- **Contêiner**: `no-new-privileges`, sem capacidades extras, limite de processos e memória; banco sem porta publicada.

## Contas, calendário e lembretes

- **Várias contas** (Mais › Contas): cada conta tem saldo próprio (`/api/accounts`); transferir entre contas não conta como entrada nem saída (`/api/transfers`). Ao lançar ou importar escolhe-se a conta. Aplicações e resgates descontam/devolvem na conta principal. Migration `0014` (remove a regra de uma carteira por tipo).
- **Calendário do iPhone** (Mais › Lembretes e calendário): link secreto `webcal` (`/api/calendar/<código>.ics`); no banco fica só o hash do código, que pode ser trocado ou desligado a qualquer hora. Migration `0015`.
- **Avisos de vencimento** (Web Push): uma notificação por dia, depois das 9h, para contas a pagar de hoje, amanhã ou atrasadas há até 7 dias. As chaves VAPID são geradas na primeira execução e guardadas em `app_secrets`; os endereços de push aceitos são só os de Apple, Google, Mozilla e Microsoft. O agendador roda dentro do app (a cada 15 minutos) e usa a função SQL `push_due_targets`, que precisa ser criada pelo dono do banco (o `app_owner` do compose é superusuário, então ignora o RLS). No iPhone exige o app instalado na tela inicial e iOS 16.4 ou mais novo. Migration `0016`.

## Senha opcional e perfil

Além da passkey (Face ID), dá para criar conta e entrar com **e-mail e senha**. A passkey continua sendo o caminho principal.

- Senha guardada só como hash `scrypt` (salt aleatório, custo N=32768). Mínimo 10 caracteres; recusa senhas comuns, repetidas e que contenham o e-mail.
- Erro de entrada é sempre a mesma resposta (exista ou não o e-mail) e gasta o mesmo tempo. Depois de 5 erros seguidos o e-mail fica bloqueado por 5 min, dobrando até 1 h. O bloqueio fica em memória, então zera ao reiniciar o container.
- Criar a primeira senha numa conta só com passkey exige entrada recente (15 min). Trocar a senha pede a atual e desconecta os outros aparelhos. Só dá para remover a senha se houver ao menos uma passkey.
- Esqueceu a senha: entre com a passkey ou com um código de recuperação (não há e-mail de redefinição, pois não há servidor de e-mail).
- Em Mais › Segurança a pessoa também edita o nome de exibição (`PATCH /api/me`).
- Migração `0017_password.sql` (coluna `users.password_hash`).

## Novidades: alertas, atalho do iPhone, conta em tudo

- **Alertas do orçamento**: o Painel mostra as categorias que passaram de 80% do limite do mês (ou estouraram).
- **Lançar rápido pelo Atalhos do iPhone**: abrir `https://SEU-DOMINIO/?novo=gasto&valor=25,90&desc=Padaria` (ou `novo=ganho`) abre o app com o lançamento preenchido. Instruções em Mais › Lembretes e calendário.
- **Conta escolhida** também no Colar do Notas e nas aplicações/resgates (migração `0018_movement_wallet.sql`; sem conta informada vale a conta principal, como antes).
- **Aporte em meta pelo extrato**: na importação, uma aplicação pode ser contada como aporte numa meta (`goals` no `POST /api/imports/confirm`).
- Histórico completo (até 200) de aportes e de aplicações nas telas de editar. Regras de categoria: Carrefour, Assaí e Atacadão como Mercado.

## Cartão de crédito

Em Mais › Contas, marque "É um cartão de crédito" e informe o dia que a fatura fecha e o dia que vence (1 a 28).
- Compras entram como gasto na data da compra (orçamento e relatórios continuam certos). Importar a fatura do cartão (OFX/CSV) funciona escolhendo essa conta.
- O cartão fica fora do "saldo total" (é dívida). A tela mostra quanto deve, a fatura fechada e a aberta, com as datas.
- "Pagar fatura" registra uma transferência de uma conta para o cartão: abate a dívida e não vira gasto de novo.
- Migração `0019_card.sql`.

## Vale alimentação / refeição

Em Mais › Contas, tipo "Vale alimentação / refeição". O saldo fica separado do dinheiro em conta (não entra no saldo total) e o Painel mostra o saldo do vale e quanto já foi gasto no mês. O crédito mensal é uma entrada nessa conta (dá para cadastrar como entrada recorrente em Vencimentos escolhendo a conta) e os gastos são lançados escolhendo a conta do vale. Migração `0020_benefit.sql`.

## Repetidos se arrumam sozinhos

Um lançamento digitado (ou colado do Notas) que repete um do extrato (mesma conta, data, tipo e valor) é juntado automaticamente: fica o do banco, e a categoria escolhida à mão passa para ele. Isso roda quando o app abre (`POST /api/duplicates/auto`) e ao final de cada importação e de cada Colar do Notas. Cada lançamento do extrato casa com no máximo um digitado, então dois gastos iguais no mesmo dia só somem se o extrato também trouxe dois. Se a pessoa marcou "não é o mesmo lançamento" na importação, isso é respeitado (`transactions.keep_separate`, migração `0021`). A tela Mais › Lançamentos repetidos continua como plano B.

## Busca e primeiros passos

- Em Lançamentos há uma busca por nome (`GET /api/transactions/search?q=`) que procura em todos os meses, até 100 resultados.
- O Painel mostra "Primeiros passos" para quem ainda não colocou lançamentos, vencimentos ou metas. Dá para esconder; some sozinho quando tudo estiver feito.

## Desfazer ao apagar

Ao apagar um lançamento, ele some da lista e aparece "Desfazer" por 6 segundos. Só depois disso o app chama a API para apagar de verdade. Se a pessoa sair da tela ou fechar o app, a exclusão é feita na hora. O Resumo para o contador já existe em Relatórios (escolher o período e "Salvar PDF").

## Bloqueio de senha no banco e testes automáticos

- As tentativas erradas de senha ficam na tabela `login_attempts` (chave = hash do e-mail), então reiniciar o servidor não zera o bloqueio. Migração `0022`.
- `.github/workflows/ci.yml` roda tipos, testes e build da API e do web a cada push.

## Indicações e apoio (monetização sem cobrar o usuário)

`web/src/partners.ts` guarda os parceiros e a chave Pix de apoio. Enquanto estiver vazio, a tela não aparece no menu. A tela mostra aviso de publicidade, abre os links fora do app e não envia nenhum dado do usuário aos parceiros.
