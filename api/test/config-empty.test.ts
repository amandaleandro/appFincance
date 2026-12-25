import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('config', () => {
  it('variáveis do Telegram vazias significam bot desligado, não erro', () => {
    const cfg = loadConfig({ DATABASE_URL: 'postgres://x', TELEGRAM_BOT_TOKEN: '', TELEGRAM_WEBHOOK_SECRET: '', TELEGRAM_BOT_USERNAME: '' });
    expect(cfg.TELEGRAM_BOT_TOKEN).toBeUndefined();
  });
});
