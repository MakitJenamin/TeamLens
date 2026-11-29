#!/usr/bin/env bash
# Dựng hoặc cập nhật server TeamLens trên Linux:
#   git clone https://github.com/MakitJenamin/TeamLens.git && TeamLens/deploy/setup.sh teamlens.congty.com
# Cài Docker nếu chưa có, tạo deploy/.env (tự sinh mật khẩu Postgres và TEAMLENS_SECRET_KEY),
# kiểm tra DNS rồi build và chạy. Chạy lại an toàn: .env đã có thì giữ mật khẩu và khóa, chỉ đổi tên miền.
set -euo pipefail

domain="${1:-}"
domain="${domain#http://}"
domain="${domain#https://}"
domain="${domain%%/*}"
if [ -z "$domain" ]; then
  echo "Thiếu tên miền. Ví dụ: $0 teamlens.congty.com" >&2
  exit 1
fi

cd "$(dirname "$0")"

sudo_if_needed() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

if ! command -v docker >/dev/null 2>&1; then
  echo "Đang cài Docker..."
  curl -fsSL https://get.docker.com | sudo_if_needed sh
fi
docker=(docker)
if ! docker info >/dev/null 2>&1; then
  docker=(sudo_if_needed docker)
fi

if [ -f .env ]; then
  sed -i "s|^TEAMLENS_DOMAIN=.*|TEAMLENS_DOMAIN=$domain|" .env
  echo "Giữ mật khẩu và khóa trong deploy/.env, tên miền: $domain"
else
  cat > .env <<EOF
TEAMLENS_DOMAIN=$domain
POSTGRES_PASSWORD=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
TEAMLENS_SECRET_KEY=$(head -c 32 /dev/urandom | base64)
EOF
  chmod 600 .env
  echo "Đã tạo deploy/.env. Cất một bản sao ở nơi an toàn: mất file này thì mọi người phải nhập lại API key AI."
fi

if [ "$domain" != "localhost" ]; then
  resolved="$(getent ahostsv4 "$domain" | awk '{print $1; exit}' || true)"
  if [ -z "$resolved" ]; then
    echo "Cảnh báo: $domain chưa trỏ về IP nào. Tạo bản ghi A trỏ về máy này, HTTPS sẽ tự có sau khi DNS cập nhật."
  elif ! hostname -I 2>/dev/null | tr ' ' '\n' | grep -qx "$resolved"; then
    echo "Lưu ý: $domain trỏ về $resolved, khác IP của máy này ($(hostname -I | awk '{print $1}')). Bỏ qua nếu VPS dùng IP public riêng."
  fi
fi

"${docker[@]}" compose up -d --build --wait

echo
echo "Xong. Mở https://$domain để tạo tài khoản leader."
echo "Cần mở cổng 80 và 443 trên tường lửa của VPS."
