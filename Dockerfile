FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg imagemagick webp \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm install --omit=dev --legacy-peer-deps --no-audit --no-fund

COPY . .
# Patch the library in the image, so it applies however the bot is started.
RUN node -e "console.log(require('./lib/chatThemePatch').patchChatTheme())"

EXPOSE 3000
CMD ["npm", "start"]
