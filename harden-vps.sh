#!/usr/bin/env bash
# Endurecimento básico da VPS (Ubuntu/Debian). Rode como root, uma vez:
#   bash harden-vps.sh              # firewall, fail2ban e atualizações de segurança automáticas
#   bash harden-vps.sh --ssh-keys-only   # além disso, desliga a senha no SSH (só entra com chave)
#
# Segurança antes de tudo: o script NÃO desliga a senha do SSH sem você pedir, e só aceita
# o --ssh-keys-only se já existir uma chave autorizada para entrar. Antes de rodar com essa
# opção, abra OUTRA janela de SSH e teste que o login por chave funciona.
set -euo pipefail
[[ "$(id -u)" -eq 0 ]] || { echo "Rode como root."; exit 1; }
command -v apt-get >/dev/null || { echo "Este script é para Ubuntu/Debian."; exit 1; }
export DEBIAN_FRONTEND=noninteractive

ssh_port="$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')"
ssh_port="${ssh_port:-22}"

apt-get update -qq
apt-get install -y -qq ufw fail2ban unattended-upgrades >/dev/null

# 1) Firewall: só SSH, HTTP e HTTPS entram. O app e o banco já escutam só em 127.0.0.1/rede interna.
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow "${ssh_port}/tcp" >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
echo "Firewall ligado (portas ${ssh_port}, 80 e 443)."

# 2) fail2ban: bloqueia quem erra a senha do SSH várias vezes.
cat > /etc/fail2ban/jail.d/appfin.local <<JAIL
[sshd]
enabled = true
port = ${ssh_port}
maxretry = 5
findtime = 10m
bantime = 1h
JAIL
systemctl enable --now fail2ban >/dev/null 2>&1
systemctl restart fail2ban
echo "fail2ban ligado."

# 3) Atualizações de segurança automáticas.
cat > /etc/apt/apt.conf.d/20auto-upgrades <<APT
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
echo "Atualizações de segurança automáticas ligadas."

# 4) Opcional: SSH só com chave.
if [[ "${1:-}" == "--ssh-keys-only" ]]; then
  if ! grep -qsE '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys; then
    echo "NÃO desliguei a senha: não achei nenhuma chave em /root/.ssh/authorized_keys."
    echo "Coloque sua chave pública lá, teste o login por chave em outra janela e rode de novo."
    exit 1
  fi
  cat > /etc/ssh/sshd_config.d/99-appfin.conf <<SSHD
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSHD
  sshd -t
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
  echo "SSH agora só aceita chave. Mantenha esta janela aberta até testar o login em outra."
fi

echo
ufw status | head -8
echo "Pronto. Confira também: docker ps (só 127.0.0.1 e portas 80/443 expostas)."
