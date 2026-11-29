FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx@4
COPY src ./src
COPY migrations ./migrations
ENV DATABASE_PATH=/data/usdc-invoice.db PORT=8787
VOLUME /data
EXPOSE 8787
CMD ["npx", "tsx", "src/node.ts"]
