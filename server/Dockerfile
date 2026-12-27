# Build from the player root, so that the contract schema of step 1 goes into the image:
#   docker build -f server/Dockerfile -t mark-moment-server .
FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/openapi.json server/
COPY server/src server/src
COPY docs/schemas/moment_event.v1.schema.json docs/schemas/
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=8787 MOMENT_JOURNAL=/data/journal.jsonl MOMENT_CONFIG=/config/config.json
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/src/main.ts"]
