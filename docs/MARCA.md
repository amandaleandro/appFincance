# Colocar a marca do cliente

Cada cliente tem a própria instalação (domínio e banco separados). A marca vale para a instalação inteira.

## 1. Nome, cor e tipo de uso

No arquivo de variáveis do servidor, ao lado do `compose.prod.yml`:

```
APPFIN_PROFILE=business
APPFIN_BRAND_NAME="Padaria Aurora"
APPFIN_BRAND_COLOR="#b4232a"
```

- `APPFIN_PROFILE=business` cria as contas novas com categorias de empresa (Vendas, Fornecedores e estoque, Salários e encargos, Impostos e taxas...) e troca os textos da entrada. Defina **antes** do primeiro cadastro. Numa conta que já existe, Mais › Categorias completa a lista, sem apagar as antigas.
- `APPFIN_BRAND_NAME` tem até 40 letras. No celular, nomes com mais de 12 aparecem cortados embaixo do ícone.
- `APPFIN_BRAND_COLOR` é uma cor só, no formato `#rrggbb`, sempre entre aspas (sem elas, o `#` vira comentário). O app calcula os tons do tema claro e do noturno e escurece ou clareia a cor quando o texto ficaria difícil de ler.

## 2. Logo e ícones

Na pasta `marca/`, com estes nomes. Todos são opcionais: o que faltar usa o padrão.

| Arquivo | Onde aparece |
| --- | --- |
| `logo.svg` ou `logo.png` | Tela de entrada, sobre fundo escuro: use a versão clara da logo |
| `favicon.svg` | Aba do navegador |
| `apple-touch-icon.png` (180x180) | Ícone no iPhone |
| `icon-192.png`, `icon-512.png` | Ícone no Android |
| `icon-512-maskable.png` | Ícone no Android, com margem de 20% em volta |

Os arquivos precisam poder ser lidos por qualquer usuário do servidor: `chmod 644 marca/*`.

## 3. Aplicar

```bash
docker compose -f compose.prod.yml up -d --force-recreate app
```

Faça isso antes de entregar. Quem já instalou o app no celular pode precisar remover o ícone e adicionar de novo para ver o nome e o ícone novos.

## Limite de hoje

`publish.sh` configura um domínio por servidor. Para dois clientes na mesma máquina, a segunda instalação precisa de outra pasta, outro `COMPOSE_PROJECT_NAME`, outra `APPFIN_HOST_PORT` e um site do Nginx feito à mão.
