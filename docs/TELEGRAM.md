# Bot do Telegram

Anota ganhos e gastos por mensagem, sem abrir o app. Fica desligado até você configurar os três valores abaixo.

## Ligar (uma vez, por você)

1. No Telegram, converse com o **@BotFather**, envie `/newbot` e siga os passos. Ele entrega um **token**.
   **Nunca cole o token em chat, e-mail ou no repositório.** Ele vai só no arquivo de ambiente do servidor.
2. Gere um segredo de webhook (16 a 256 letras, números, `_` ou `-`):
   `openssl rand -hex 24`
3. No `.env` do servidor (VPS), acrescente:
   ```
   TELEGRAM_BOT_TOKEN=<token do BotFather>
   TELEGRAM_WEBHOOK_SECRET=<segredo gerado>
   TELEGRAM_BOT_USERNAME=<nome do bot, sem @>
   ```
4. Faça o deploy e, no servidor, registre o endereço onde o Telegram vai entregar as mensagens:
   ```
   curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
     --data-urlencode "url=https://finance.a2ytecnologia.com.br/api/telegram/webhook" \
     --data-urlencode "secret_token=$TELEGRAM_WEBHOOK_SECRET" \
     --data-urlencode 'allowed_updates=["message"]'
   ```

## Conectar uma pessoa

No app: Mais › Telegram › "Gerar código". Enviar o código ao bot (ou `/start CÓDIGO`). O código vale 10 minutos e só funciona uma vez.

## O que o bot entende

`gastei 35,90 no mercado` · `paguei 40 uber ontem` · `recebi 250 aula da Marina` · `12 padaria` (sem verbo = gasto) · `+250 aula`
`saldo` · `resumo` · `desfazer` (apaga o último que ele anotou, até 24 h) · `ajuda`

## Segurança

- O webhook só aceita requisições com o segredo no cabeçalho `X-Telegram-Bot-Api-Secret-Token` (comparação em tempo constante). Sem ele, responde 404.
- Só conversas privadas. Grupos são ignorados.
- Cada conversa só enxerga e altera os dados do usuário conectado a ela (RLS no banco).
- O código de conexão é de uso único, guardado só como hash, e nunca é uma palavra comum.
- Mensagens repetidas pelo Telegram não duplicam lançamentos.
- O token nunca aparece em log nem em mensagem de erro.

## Limite que vale saber

O Telegram **não** usa criptografia ponta a ponta em conversas com bots. Quem conecta aceita que valores como o saldo passem pelo Telegram. Por isso o bot só mostra saldo e resumo quando a pessoa pede, e o app tem o botão de desconectar.
