FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
# Outils requis pour compiler better-sqlite3 lorsqu'il n'existe pas de binaire.
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
    && npm ci --omit=dev \
    && apk del .build-deps

# Ne pas embarquer les bases locales, les fichiers .env ou les modules de l'hôte.
COPY *.js ./
COPY public/ ./public/

EXPOSE 3000
CMD ["node", "index.js"]
