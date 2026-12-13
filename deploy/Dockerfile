FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY apps ./apps
RUN mkdir /data && chown node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DATA_FILE=/data/junction.json
VOLUME /data
USER node
EXPOSE 4173
HEALTHCHECK CMD wget -qO- http://127.0.0.1:4173/healthz || exit 1
# Prototype only: it has demo sign-in. Do not expose it publicly (docs/08-security.md).
CMD ["node", "apps/server/src/server.js"]
