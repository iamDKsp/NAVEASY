FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ws-core.mjs web-client.html sw.js ./
COPY icons ./icons
ENV NODE_ENV=production
EXPOSE 8787
CMD ["node", "server.mjs"]
