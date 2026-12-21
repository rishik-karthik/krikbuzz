FROM node:22-alpine AS client-builder
WORKDIR /build/client
COPY client/package.json ./
RUN npm install
COPY client/ ./
RUN npm run build

FROM node:22-alpine
WORKDIR /app/server
COPY server/package.json ./
RUN npm install --omit=dev
COPY server/src ./src
COPY --from=client-builder /build/client/dist /app/client/dist

ENV NODE_ENV=production
EXPOSE 3001

CMD ["node", "src/index.js"]
