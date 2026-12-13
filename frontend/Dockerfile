# Image de développement (npm run dev). Une image de production multi-étapes sera ajoutée au jalon 12.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]
