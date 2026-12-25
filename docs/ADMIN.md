# Administração

O painel (Mais › Administração) só aparece para contas marcadas como admin.
Ele mostra operação: total de contas, últimos acessos, bloqueios e estado do sistema.
**Nunca** mostra lançamentos, valores nem categorias de ninguém.

## Ações
- Bloquear / liberar uma conta (bloquear derruba as sessões e impede qualquer entrada, inclusive com código de recuperação).
- Gerar códigos de recuperação novos para alguém que perdeu o acesso (confirme quem é a pessoa antes de entregar).
- Apagar uma conta a pedido da pessoa (LGPD); exige digitar o e-mail.
- Não dá para agir sobre si mesmo nem sobre outro admin. Tudo fica no log de auditoria (`admin.*`).

## Como virar admin
Não existe tela nem rota para isso, de propósito. No servidor:

```bash
cd /opt/appfincance/appFincance
docker compose -f compose.prod.yml exec db psql -U app_owner -d appfin \
  -c "update users set is_admin = true where lower(email) = lower('SEU@EMAIL');"
```
(ajuste usuário/banco ao seu `.env`). Para remover: `set is_admin = false`.
A migration `0026_admin.sql` roda sozinha no deploy.
