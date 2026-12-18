FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
# Dữ liệu SQLite + ảnh nằm trong /app/data -> gắn volume vào đây để không mất khi cập nhật
VOLUME ["/app/data"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.mjs"]
