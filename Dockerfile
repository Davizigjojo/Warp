FROM node:20-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PORT=10000

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates procps \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY bridge.js /app/bridge.js
COPY start.sh /app/start.sh
RUN chmod +x /app/start.sh

EXPOSE 10000
CMD ["/app/start.sh"]
