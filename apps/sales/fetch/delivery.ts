import fs from 'fs';
import { CONFIG, DEALS_PATH, HISTORY_PATH, OUTBOX_PATH, logger, sanitizeLog } from './config';
import { writeJsonAtomically } from './persistence';
import { normalizeTelegramPhotoUrl } from './telegram';
import type { TelegramReplyMarkup } from './telegram';
import { claimNextMessage, classifyDeliveryFailure, emptyOutbox, normalizeOutbox, recordDeliveryOutcome } from './outbox';
import type { NotificationOutbox, OutboxReceipt } from './outbox';
import type { DealsData, NotifiedItem } from './types';

async function postTelegramEndpoint(
  token: string,
  endpoint: 'sendMessage' | 'sendPhoto',
  payload: Record<string, unknown>,
): Promise<{ response: Response; logSafeUrl: string }> {
  const url = `https://api.telegram.org/bot${token}/${endpoint}`;
  const logSafeUrl = `https://api.telegram.org/bot[REDACTED]/${endpoint}`;

  // Each outbox claim gets one HTTP request per endpoint attempt. If the response
  // is lost, retrying inside this helper could duplicate a Telegram post before
  // Git records an outcome; the caller marks that case uncertain for operator review.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CONFIG.tgTimeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { response, logSafeUrl };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const sanitized = message.split(token).join('[REDACTED]');
    logger.warn({ url: logSafeUrl, attempt: 1, attempts: 1, err: sanitized }, 'telegram api network error');
    throw new Error(`Telegram send failed: ${sanitized}`, { cause: err });
  } finally {
    clearTimeout(timeout);
  }
}

async function sendTelegramMessage(
  text: string,
  photoUrl?: string,
  opts?: { replyMarkup?: TelegramReplyMarkup; disableNotification?: boolean },
): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    logger.info('⚠️ Telegram credentials not found (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID). Skipping notification.');
    return false;
  }

  const normalizedPhotoUrl = normalizeTelegramPhotoUrl(photoUrl);
  const commonOpts = {
    ...(opts?.replyMarkup ? { reply_markup: opts.replyMarkup } : {}),
    ...(opts?.disableNotification ? { disable_notification: true } : {}),
  };
  const textPayload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...commonOpts,
  };

  let result = normalizedPhotoUrl
    ? await postTelegramEndpoint(token, 'sendPhoto', {
        chat_id: chatId,
        photo: normalizedPhotoUrl,
        caption: text,
        parse_mode: 'HTML',
        ...commonOpts,
      })
    : await postTelegramEndpoint(token, 'sendMessage', textPayload);

  if (normalizedPhotoUrl && result.response.status === 400) {
    const errBody = await result.response.text().catch(() => '');
    logger.warn(
      { url: result.logSafeUrl, status: result.response.status, errBody: sanitizeLog(errBody).slice(0, 300) },
      'telegram sendPhoto returned 400, falling back to sendMessage',
    );
    result = await postTelegramEndpoint(token, 'sendMessage', textPayload);
  }

  const { response, logSafeUrl } = result;
  if (!response.ok) {
    // M1: тихий пропуск гірший за падіння рану — невідправлене маркувалось
    // sent і чекало кулдауну 30 днів. Кидаємо зі статусом: викликач вирішує
    // (429/5xx — перервати ран і повторити наступного разу; решта 4xx —
    // перманентно, маркувати щоб не отруїти чергу).
    const errBody = await response.text().catch(() => '');
    const redactedErrBody = errBody.split(token).join('[REDACTED]');
    logger.error(
      { url: logSafeUrl, status: response.status, errBody: sanitizeLog(redactedErrBody).slice(0, 300) },
      'telegram api error',
    );
    const err = new Error(`Telegram send failed: HTTP ${response.status}`);
    (err as NodeJS.ErrnoException).code = `HTTP_${response.status}`;
    throw err;
  }
  logger.info('✅ Telegram message sent successfully.');
  return true;
}

export function readNotificationOutbox(): NotificationOutbox {
  if (!fs.existsSync(OUTBOX_PATH)) return emptyOutbox();
  return normalizeOutbox(JSON.parse(fs.readFileSync(OUTBOX_PATH, 'utf-8')));
}

async function persistDeliveredReceipts(receipts: OutboxReceipt[]) {
  let history: Record<string, NotifiedItem> = {};
  if (fs.existsSync(HISTORY_PATH)) {
    const parsed: unknown = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid notified history file');
    history = parsed as Record<string, NotifiedItem>;
  }
  for (const receipt of receipts) history[receipt.key] = receipt.entry;
  await writeJsonAtomically(HISTORY_PATH, history);

  if (fs.existsSync(DEALS_PATH)) {
    const deals = JSON.parse(fs.readFileSync(DEALS_PATH, 'utf-8')) as DealsData;
    if (!deals || typeof deals !== 'object' || !Array.isArray(deals.steam)) throw new Error('Invalid deals snapshot');
    deals.notifiedHistory = history;
    await writeJsonAtomically(DEALS_PATH, deals);
  }
}

export async function runOutboxCommand(args: string[]) {
  const command = args[0];
  const outbox = readNotificationOutbox();

  if (command === '--claim-next') {
    const message = claimNextMessage(outbox);
    await writeJsonAtomically(OUTBOX_PATH, outbox);
    if (message) console.log(`CLAIMED ${message.id}`);
    else console.log('NO_PENDING');
    return;
  }

  if (command === '--send-claimed') {
    const message = outbox.messages.find(item => item.status === 'sending');
    if (!message) { console.log('NO_CLAIM'); return; }

    let outcome: Parameters<typeof recordDeliveryOutcome>[2];
    let delivered = false;
    try {
      delivered = await sendTelegramMessage(message.text, message.photoUrl, {
        replyMarkup: message.replyMarkup,
        disableNotification: message.disableNotification,
      });
      outcome = delivered
        ? { kind: 'delivered' }
        : { kind: 'blocked', error: 'Telegram credentials are missing.' };
    } catch (err) {
      const error = sanitizeLog(err instanceof Error ? err.message : String(err));
      outcome = classifyDeliveryFailure((err as NodeJS.ErrnoException).code, error);
    }

    if (delivered) await persistDeliveredReceipts(message.receipts);
    recordDeliveryOutcome(outbox, message.id, outcome);
    await writeJsonAtomically(OUTBOX_PATH, outbox);
    console.log(`${outcome.kind.toUpperCase()} ${message.id}`);
    return;
  }

  if (command === '--resolve') {
    const [, id, resolution] = args;
    const message = outbox.messages.find(item => item.id === id);
    if (!message || !['uncertain', 'blocked'].includes(message.status)) {
      throw new Error(`Message is not awaiting operator resolution: ${id}`);
    }
    if (resolution === 'delivered') {
      await persistDeliveredReceipts(message.receipts);
      message.status = 'delivered';
      delete message.lastError;
    } else if (resolution === 'pending') {
      message.status = 'pending';
      delete message.claimedAt;
      delete message.nextAttemptAt;
      delete message.lastError;
    } else if (resolution === 'discarded') {
      message.status = 'discarded';
      delete message.nextAttemptAt;
    } else {
      throw new Error('Resolution must be delivered, pending or discarded');
    }
    await writeJsonAtomically(OUTBOX_PATH, outbox);
    console.log(`RESOLVED ${id} ${resolution}`);
    return;
  }

  if (command === '--list-outbox') {
    for (const message of outbox.messages) {
      console.log(`${message.id}\t${message.status}\t${message.receipts.map(receipt => receipt.key).join(',')}`);
    }
    return;
  }

  throw new Error(`Unknown fetcher command: ${command}`);
}
