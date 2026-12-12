# Chai Catch - a small, production-style container image.
# Build:  docker build -t chai-catch:v1 .
# Run:    docker run --rm -p 8080:8080 chai-catch:v1   ->  http://localhost:8080
FROM node:22-alpine

# Run as an unprivileged user (Kubernetes "restricted" Pod Security expects it)
WORKDIR /app
ENV NODE_ENV=production PORT=8080

# Copy the manifest first so this layer stays cached until dependencies change.
# (Chai Catch has none, but your next app will.)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.js ./
COPY public ./public

USER 1000
EXPOSE 8080
# Exec form: node becomes PID 1 and receives SIGTERM directly -> graceful shutdown
CMD ["node", "server.js"]
