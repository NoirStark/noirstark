# NoirStark matcher · docker build -t noirstark-matcher -f matcher/Dockerfile .
FROM node:22-alpine
WORKDIR /app
COPY sdk/package.json sdk/
COPY matcher/package.json matcher/
RUN cd sdk && npm i --omit=dev --silent && cd ../matcher && npm i --omit=dev --silent
COPY sdk sdk
COPY matcher matcher
COPY deployments deployments
ENV PORT=8787 BATCH_MS=60000 MODE=strk20 REFERENCE=avnu
EXPOSE 8787
WORKDIR /app/matcher
CMD ["node", "server.js"]
