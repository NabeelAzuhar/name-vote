FROM node:22-alpine
WORKDIR /app
COPY package.json server.js game.js ./
COPY public ./public
ENV NODE_ENV=production TRUST_PROXY=1
EXPOSE 3000
USER node
CMD ["node", "server.js"]
