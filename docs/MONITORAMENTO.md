# Monitoramento do servidor (Prometheus, Alertmanager e Grafana)

Uma stack só para a VPS inteira, em `/opt/monitoring`, separada de qualquer app. Reiniciar ou fazer deploy de um app não derruba o Grafana.

## O que ele vigia

| Coletor | O que mostra | Precisa mexer no app? |
|---|---|---|
| blackbox | site no ar, tempo de resposta e validade do certificado de cada domínio | não |
| node_exporter | CPU, memória, disco e rede do servidor | não |
| cAdvisor | CPU e memória de cada container | não |
| métricas do app financeiro | requisições, erros 5xx, tempo de resposta, banco (`/metrics` com token) | já feito |
| postgres_exporter | conexões e saúde do Postgres do financeiro | já feito |

Dashboards: pasta **Servidor** (sites e containers) e pasta **Finanças** (saúde do app). Nada é publicado na internet além do Grafana, pelo seu NGINX.
As métricas do app não têm valores, e-mails, nomes nem categorias; o rótulo de rota usa o padrão (`/api/transactions/:id`).

## Instalar ou atualizar (na VPS, como root, na raiz do repositório do financeiro)

```
git pull
bash server-monitoring/install.sh grafana.a2ytecnologia.com.br
```

O script cria a rede `monitoring`, coloca o app financeiro nela (o app reinicia por alguns segundos), remove o Grafana/Prometheus antigos que viviam junto do app, copia a stack para `/opt/monitoring` e sobe tudo. Mantém a senha do Grafana que você já usa. Pode rodar de novo para atualizar.

Senha do Grafana: `grep ^GRAFANA_ADMIN_PASSWORD /opt/monitoring/.env` (usuário `admin`).
Depois do `install.sh`, os deploys do app continuam normais (`bash deploy.sh ...`): o script mantém o app na rede do monitoramento.

## Vigiar outro site

Edite `/opt/monitoring/prometheus/targets/sites.yml` e acrescente a URL. Vale em cerca de 1 minuto, sem reiniciar nada. O `install.sh` não sobrescreve esse arquivo.

## Colocar um app em Docker nas métricas dele

1. Coloque o container do app na rede externa `monitoring` (e dê um alias, ex.: `meuapp`).
2. Faça o app expor `/metrics` (com token, como o financeiro).
3. Acrescente um `job_name` em `/opt/monitoring/prometheus/prometheus.yml` e rode `cd /opt/monitoring && docker compose up -d --force-recreate prometheus`.
Sem isso o app já aparece nos sites (blackbox) e nos containers (cAdvisor).

## Subdomínio (NGINX)

Modelo pronto em `server-monitoring/nginx-grafana.conf` (copie para `/etc/nginx/sites-available/grafana`, rode `certbot --nginx -d grafana.a2ytecnologia.com.br --redirect` e depois acrescente `allow SEU.IP; deny all;`). O bloco final fica assim:

```nginx
server {
  listen 443 ssl http2;
  server_name grafana.a2ytecnologia.com.br;
  # ssl_certificate ... (igual ao do app)

  # Camada extra antes do login do Grafana: só o seu IP (o login do Grafana continua valendo).
  allow SEU.IP.AQUI;
  deny all;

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

Site fora do ar (3 min), certificado vencendo (menos de 14 dias), container com mais de 90% do limite de memória,
app fora do ar (2 min), banco inacessível (1 min), mais de 5% de erros 5xx (5 min), p95 acima de 2 s (10 min),
mais de 50 falhas de login em 10 min, disco abaixo de 15%, memória abaixo de 10%, conexões do Postgres acima de 80%.
Sem chat do Telegram configurado, eles aparecem só no Grafana (Alerting).

## Conferir

```
cd /opt/monitoring && docker compose ps
# alvos do Prometheus (todos devem estar "up"):
docker compose exec prometheus wget -qO- http://localhost:9090/api/v1/targets | head -c 800
```

## Segurança

- O `/metrics` do financeiro só existe se `METRICS_TOKEN` estiver definido, exige `Authorization: Bearer` e devolve 404 para quem erra.
- Nenhum serviço de monitoramento publica porta na internet; o Grafana aceita só o NGINX, com IP restrito e login próprio.
- O cAdvisor lê o Docker do servidor: fica só na rede interna `monitoring`. Nunca publique a porta dele.
- Se o token do financeiro vazar: apague a linha `METRICS_TOKEN` do `.env` do app, rode o `install.sh` de novo.
