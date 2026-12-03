# Runs on any host that accepts a container (AFB server, Fly.io, Railway, Azure, AWS...).
FROM node:22-alpine
ARG CLIENT=afb
WORKDIR /app
COPY . .
RUN node scripts/build.mjs $CLIENT
ENV CLIENT=$CLIENT NODE_ENV=production PORT=8080 DATA_DIR=/data
VOLUME /data
EXPOSE 8080
CMD ["node", "server/index.mjs"]
