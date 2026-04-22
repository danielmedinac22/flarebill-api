type Level = 'debug' | 'info' | 'warn' | 'error';

const levelRank: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const threshold: Level =
  (process.env.LOG_LEVEL as Level | undefined) ?? 'info';

function shouldLog(level: Level): boolean {
  return levelRank[level] >= levelRank[threshold];
}

function format(level: Level, msg: string, ctx?: Record<string, unknown>) {
  const time = new Date().toISOString();
  const base = `[${time}] [${level.toUpperCase()}] ${msg}`;
  if (!ctx) return base;
  try {
    return `${base} ${JSON.stringify(ctx)}`;
  } catch {
    return `${base} [unserializable context]`;
  }
}

export const logger = {
  debug(msg: string, ctx?: Record<string, unknown>) {
    if (shouldLog('debug')) console.debug(format('debug', msg, ctx));
  },
  info(msg: string, ctx?: Record<string, unknown>) {
    if (shouldLog('info')) console.info(format('info', msg, ctx));
  },
  warn(msg: string, ctx?: Record<string, unknown>) {
    if (shouldLog('warn')) console.warn(format('warn', msg, ctx));
  },
  error(msg: string, ctx?: Record<string, unknown>) {
    if (shouldLog('error')) console.error(format('error', msg, ctx));
  },
  withRequestId(requestId: string) {
    return {
      debug: (msg: string, ctx?: Record<string, unknown>) =>
        logger.debug(msg, { ...ctx, requestId }),
      info: (msg: string, ctx?: Record<string, unknown>) =>
        logger.info(msg, { ...ctx, requestId }),
      warn: (msg: string, ctx?: Record<string, unknown>) =>
        logger.warn(msg, { ...ctx, requestId }),
      error: (msg: string, ctx?: Record<string, unknown>) =>
        logger.error(msg, { ...ctx, requestId }),
    };
  },
};
