FROM alpine:3.23
RUN apk add --no-cache nodejs git ca-certificates && adduser -D app && mkdir /data && chown app:app /data
WORKDIR /app
COPY package.json keys.js github.js db.js server.js repo.js scope.js user.js ./
COPY server ./server
COPY public ./public
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
USER app
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
