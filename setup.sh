#!/usr/bin/env bash
# Dựng hoặc cập nhật server TeamLens trên Linux:
#   git clone https://github.com/MakitJenamin/TeamLens.git && cd TeamLens && ./setup.sh
# Hỏi tên miền, mật khẩu Postgres, TEAMLENS_SECRET_KEY (Enter để tự sinh), ghi deploy/.env,
# cài Docker nếu chưa có, kiểm tra DNS rồi build và chạy. Chạy lại để cập nhật: giữ mật khẩu và khóa cũ.
set -euo pipefail

cd "$(dirname "$0")/deploy"

random_password() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
random_key() { head -c 32 /dev/urandom | base64; }
is_valid_key() { [ "$(printf '%s' "$1" | base64 -d 2>/dev/null | wc -c)" -eq 32 ]; }

current_domain=""
if [ -f .env ]; then
  current_domain="$(sed -n 's/^TEAMLENS_DOMAIN=//p' .env)"
fi

domain=""
while [ -z "$domain" ]; do
  if [ -n "$current_domain" ]; then
    read -rp "Tên miền [$current_domain]: " domain
    domain="${domain:-$current_domain}"
  else
    read -rp "Tên miền (vd. teamlens.congty.com): " domain
  fi
  domain="${domain#http://}"
  domain="${domain#https://}"
  domain="${domain%%/*}"
done

if [ -f .env ]; then
  sed -i "s|^TEAMLENS_DOMAIN=.*|TEAMLENS_DOMAIN=$domain|" .env
else
  while true; do
    read -rsp "Mật khẩu Postgres (Enter để tự sinh): " password
    echo
    password="${password:-$(random_password)}"
    if [[ "$password" =~ ^[A-Za-z0-9._~-]{12,}$ ]]; then break; fi
    echo "Cần ít nhất 12 ký tự, chỉ gồm chữ, số và . _ ~ -"
  done
  while true; do
    read -rsp "TEAMLENS_SECRET_KEY (Enter để tự sinh): " key
    echo
    key="${key:-$(random_key)}"
    if is_valid_key "$key"; then break; fi
    echo "Khóa sai định dạng. Bấm Enter để tự sinh."
  done
  cat > .env <<EOF
TEAMLENS_DOMAIN=$domain
POSTGRES_PASSWORD=$password
TEAMLENS_SECRET_KEY=$key
EOF
  chmod 600 .env
  echo "Hãy sao lưu deploy/.env. Mất file này thì mọi người phải nhập lại API key AI."
fi

sudo_if_needed() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}
if ! command -v docker >/dev/null 2>&1; then
  echo "Đang cài Docker..."
  curl -fsSL https://get.docker.com | sudo_if_needed sh >/dev/null
fi
docker=(docker)
if ! docker info >/dev/null 2>&1; then
  docker=(sudo_if_needed docker)
fi

if [ "$domain" != "localhost" ]; then
  resolved="$(getent ahostsv4 "$domain" | awk '{print $1; exit}' || true)"
  if [ -z "$resolved" ]; then
    echo "$domain chưa trỏ về máy này. Tạo bản ghi A trỏ về IP của VPS."
  elif ! hostname -I 2>/dev/null | tr ' ' '\n' | grep -qx "$resolved"; then
    echo "$domain đang trỏ về $resolved, máy này là $(hostname -I | awk '{print $1}')."
  fi
fi

"${docker[@]}" compose up -d --build --wait

echo
echo "Mở https://$domain để bắt đầu."
echo "Nhớ mở cổng 80 và 443 trên tường lửa của VPS."
