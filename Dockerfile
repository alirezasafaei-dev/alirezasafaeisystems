FROM node:20-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

FROM deps AS db-migrate
ENV RUNTIME_ENV_VALIDATION_MODE=container
COPY scripts/validate-runtime-env.mjs ./scripts/validate-runtime-env.mjs
RUN mkdir -p /var/lib/my-portfolio && chown 1001:1001 /var/lib/my-portfolio
USER 1001:1001
CMD ["sh", "-ec", "node scripts/validate-runtime-env.mjs && exec node node_modules/prisma/build/index.js migrate deploy"]

FROM deps AS builder
WORKDIR /app
COPY . .
RUN pnpm run db:generate && pnpm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV RUNTIME_ENV_VALIDATION_MODE=container
ENV HOSTNAME=0.0.0.0
RUN apk add --no-cache libc6-compat

RUN (groupadd --system --gid 1001 nodejs || addgroup -g 1001 -S nodejs) \
  && (useradd --system --uid 1001 --gid 1001 nextjs || adduser -S -D -u 1001 -G nodejs nextjs)

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/scripts/validate-runtime-env.mjs ./scripts/validate-runtime-env.mjs

RUN mkdir -p /var/lib/my-portfolio \
  && chown -R nextjs:nodejs /app /var/lib/my-portfolio
USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["sh", "-ec", "node scripts/validate-runtime-env.mjs && exec node server.js"]
