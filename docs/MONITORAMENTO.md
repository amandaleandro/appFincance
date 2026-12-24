# Monitoramento (Prometheus, Alertmanager e Grafana)

O app expõe métricas **operacionais** em `/metrics` (requisições, erros, tempo de resposta, estado do banco).
Não há valores, e-mails, nomes ou categorias nelas. O rótulo de rota usa o padrão (`/api/transactions/:id`), nunca o endereço real.

## O que sobe

| Serviço | Para quê | Exposição |
|---|---|---|
| prometheus | coleta e guarda 30 dias | só na rede do Docker |
| alertmanager | manda os alertas (Telegram, opcional) | só na rede do Docker |
| grafana | painéis e consulta | `127.0.0.1:3108`, o proxy reverso publica o subdomínio |
| node_exporter | CPU, memória, disco do servidor | só na rede do Docker |
| postgres_exporter | conexões e saúde do Postgres | só na rede do Docker, usuário `appfin_monitor` (somente leitura, `pg_monitor`) |

## Instalar (na VPS, na raiz do repositório)

```
git pull
bash monitoring/setup.sh grafana.a2ytecnologia.com.br
```

O script gera as senhas sozinho (só vão para `.env` e `monitoring/secrets/`, fora do Git), cria o usuário do banco para as métricas e sobe os contêineres.
Ele pergunta o ID do seu chat no Telegram para os alertas (Enter pula). Para descobrir o ID, mande uma mensagem ao bot **@userinfobot**.
A partir daí, atualize o app sempre com o monitoramento junto:

```
docker compose -f compose.prod.yml -f compose.monitoring.yml up -d --build
```

(O `deploy.sh` sobe só o app; os serviços de monitoramento continuam rodando.)

A senha do Grafana: `grep ^GRAFANA_ADMIN_PASSWORD .env` (usuário `admin`). Troque depois do primeiro login.

## Subdomínio (NGINX)

Crie o registro DNS `grafana.a2ytecnologia.com.br` e emita o certificado como você já faz para o app. Exemplo de bloco:

```nginx
server {
  listen 443 ssl http2;
  server_name grafana.a2ytecnologia.com.br;
  # ssl_certificate ... (igual ao do app)

  # Camada extra antes do login do Grafana: só o seu IP e senha do proxy.
  allow SEU.IP.AQUI;
  deny all;
  auth_basic "Monitoramento";
  auth_basic_user_file /etc/nginx/.htpasswd-grafana;   # htpasswd -c /etc/nginx/.htpasswd-grafana seu_usuario

  location / {
    proxy_pass http://127.0.0.1:3108;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
  }
  location /api/live/ {   # websocket do Grafana
    proxy_pass http://127.0.0.1:3108;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
  }
}
```

No bloco do **app** (`finance...`), bloqueie o `/metrics` de fora, por garantia (ele já exige token e responde 404 sem ele):

```nginx
location = /metrics { return 404; }
```

## Alertas já configurados

App fora do ar (2 min), banco inacessível (1 min), mais de 5% de erros 5xx (5 min), p95 acima de 2 s (10 min),
mais de 50 falhas de login em 10 min, disco abaixo de 15%, memória abaixo de 10%, conexões do Postgres acima de 80%.
Sem chat do Telegram configurado, eles aparecem só no Grafana (Alerting).

## Conferir

```
docker compose -f compose.prod.yml -f compose.monitoring.yml ps
# alvos do Prometheus (todos devem estar "up"), de dentro do servidor:
docker compose -f compose.prod.yml -f compose.monitoring.yml exec prometheus wget -qO- http://localhost:9090/api/v1/targets | head -c 600
```

## Segurança

- O `/metrics` só existe se `METRICS_TOKEN` estiver definido, exige `Authorization: Bearer` e devolve 404 para quem erra.
- Nenhum serviço de monitoramento publica porta na internet; o Grafana aceita só o proxy, com IP restrito, senha do proxy e login próprio.
- Se o token vazar: apague a linha `METRICS_TOKEN` do `.env`, rode `bash monitoring/setup.sh grafana...` de novo e suba com o comando acima.
