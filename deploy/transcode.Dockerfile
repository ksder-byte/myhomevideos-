FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY queue.js worker.js encode.js renditions.js catalog.js ./
USER node
ENTRYPOINT ["/usr/bin/tini","-g","--"]
CMD ["node","worker.js"]
