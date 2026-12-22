FROM python:3.13-slim
WORKDIR /app
COPY server.py /app/server.py
COPY static /app/static
RUN pip install --no-cache-dir "psycopg[binary]==3.2.6" "pywebpush==2.5.0" && mkdir -p /var/data
ENV PORT=10000
ENV DATABASE_PATH=/var/data/nikolai.sqlite3
ENV REQUIRE_DATABASE=true
EXPOSE 10000
CMD ["python", "-u", "server.py"]
