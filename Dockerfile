FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY data ./data
COPY public ./public
RUN npm run eval
USER node
ENV PORT=3000 BIND_HOST=0.0.0.0
EXPOSE 3000
CMD ["node","src/server.mjs"]

