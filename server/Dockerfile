FROM node:24-bookworm-slim
WORKDIR /app
COPY server.cjs catalog.cjs discovery.cjs network.cjs version.json .
COPY dashboard ./dashboard
RUN mkdir -p /data /public /games && chown -R node:node /data /public /games /app
USER node
ENV HOST=0.0.0.0 PORT=8787 ARKV2_DATA_DIR=/data ARKV2_PUBLIC_DIR=/public ARKV2_GAMES_DIR=/games
EXPOSE 8787
CMD ["node", "server.cjs"]
