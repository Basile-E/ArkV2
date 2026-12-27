FROM node:24-bookworm-slim
WORKDIR /app
COPY server.cjs .
RUN mkdir -p /data /public && chown -R node:node /data /public /app
USER node
ENV HOST=0.0.0.0 PORT=8787 ARKV2_DATA_DIR=/data ARKV2_PUBLIC_DIR=/public
EXPOSE 8787
CMD ["node", "server.cjs"]
