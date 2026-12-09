FROM node:20-bookworm-slim

# Install curl, git, ca-certificates (OpenClaw CLI installer needs these)
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    git \
    ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Install OpenClaw CLI using the official installer
RUN curl -fsSL https://openclaw.ai/install-cli.sh | bash

# Ensure openclaw binary is in PATH
ENV PATH="/root/.openclaw/bin:${PATH}"

# Install official OpenClaw Microsoft Teams channel plugin
RUN /root/.openclaw/bin/openclaw plugins install @openclaw/msteams

WORKDIR /app

# Copy workspace, configs, entrypoint
COPY workspace/ /app/workspace/
COPY openclaw.json /app/openclaw.json
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh \
 && mkdir -p /root/.openclaw \
 && cp /app/openclaw.json /root/.openclaw/openclaw.json

# Zoho leave skill is plain Node (fetch only) — no extra npm install needed

# Expose OpenClaw WebSocket Gateway (18790) and Teams Webhook endpoint (3979)
EXPOSE 18790 3979

# Entrypoint syncs openclaw.json + optional first-boot doctor, then runs the gateway
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["gateway", "run", "--port", "18790", "--bind", "lan", "--allow-unconfigured"]
