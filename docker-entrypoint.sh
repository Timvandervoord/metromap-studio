#!/bin/sh
set -e

echo "[MetroMap Studio] Running database migrations..."
npx prisma migrate deploy

echo "[MetroMap Studio] Starting server..."
exec "$@"
