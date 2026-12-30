FROM node:22-alpine
WORKDIR /app
COPY package.json giky-cli.mjs README.md LICENSE ./
RUN chmod +x /app/giky-cli.mjs
ENTRYPOINT ["node", "/app/giky-cli.mjs", "mcp"]
