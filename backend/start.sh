#!/bin/sh
set -e

echo "Waiting for database DNS..."
until python -c "import socket; socket.gethostbyname('db')"; do
  sleep 1
done

echo "Waiting for database connections..."
until python -c "import os, psycopg2; psycopg2.connect(os.environ['DATABASE_URL']).close()"; do
  echo "database not accepting connections yet..."
  sleep 2
done

echo "Running migrations..."
alembic upgrade head

echo "Starting backend..."
# Auto-reload only in dev (ENV unset counts as dev); staging/production/typos
# must never run under the reload supervisor.
if [ "${ENV:-development}" = "development" ]; then
  exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
else
  exec uvicorn app.main:app --host 0.0.0.0 --port 8000
fi
