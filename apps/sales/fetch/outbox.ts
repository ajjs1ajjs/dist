import { createHash } from 'node:crypto';
import type { NotifiedItem } from './types';
import { normalizeNotificationSettings, type NotificationSettings } from './collector-core';
import { normalizeTelegramPhotoUrl } from './telegram';
import type { TelegramReplyMarkup } from './telegram';

export type OutboxStatus = 'pending' | 'sending' | 'delivered' | 'blocked' | 'uncertain' | 'discarded';

export interface OutboxReceipt {
  key: string;
  entry: NotifiedItem;
}

export interface OutboxMessage {
  id: string;
  createdAt: string;
  text: string;
  photoUrl?: string;
  replyMarkup?: TelegramReplyMarkup;
  disableNotification?: boolean;
  receipts: OutboxReceipt[];
  status: OutboxStatus;
  attempts: number;
  claimedAt?: string;
  nextAttemptAt?: string;
  lastError?: string;
}

export interface NotificationOutbox {
  schemaVersion: 1;
  messages: OutboxMessage[];
  notificationSettings?: NotificationSettings;
}

export const emptyOutbox = (): NotificationOutbox => ({ schemaVersion: 1, messages: [] });

export function normalizeOutbox(value: unknown): NotificationOutbox {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid notification outbox object');
  const root = value as Record<string, unknown>;
  if (root.schemaVersion !== 1 || !Array.isArray(root.messages)) throw new Error('Unsupported notification outbox schema');
  const messages = root.messages.map((candidate): OutboxMessage => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('Invalid notification outbox entry');
    const item = candidate as Record<string, unknown>;
    const validReceipts = Array.isArray(item.receipts) && item.receipts.length > 0 && item.receipts.every(receipt => {
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
      const row = receipt as Record<string, unknown>;
      if (typeof row.key !== 'string' || !row.key || !row.entry || typeof row.entry !== 'object' || Array.isArray(row.entry)) return false;
      const entry = row.entry as Record<string, unknown>;
      return typeof entry.title === 'string' && Number.isFinite(entry.price) && Number.isFinite(entry.percent) &&
        typeof entry.timestamp === 'string' && !Number.isNaN(Date.parse(entry.timestamp)) && typeof entry.type === 'string';
    });
    const validPhotoUrl = item.photoUrl === undefined ||
      (typeof item.photoUrl === 'string' && /^https?:\/\/\S+$/i.test(item.photoUrl) &&
        normalizeTelegramPhotoUrl(item.photoUrl) !== undefined);
    const validReplyMarkup = item.replyMarkup === undefined || isValidReplyMarkup(item.replyMarkup);
    const validDisableNotif =
      item.disableNotification === undefined || typeof item.disableNotification === 'boolean';
    const valid = typeof item.id === 'string' && typeof item.text === 'string' &&
      validPhotoUrl &&
      validReplyMarkup &&
      validDisableNotif &&
      validReceipts && typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt)) &&
      ['pending', 'sending', 'delivered', 'blocked', 'uncertain', 'discarded'].includes(String(item.status)) &&
      Number.isInteger(item.attempts) && (item.attempts as number) >= 0 &&
      (item.nextAttemptAt === undefined || (typeof item.nextAttemptAt === 'string' && !Number.isNaN(Date.parse(item.nextAttemptAt))));
    if (!valid) throw new Error('Invalid notification outbox entry');
    return candidate as OutboxMessage;
  });
  const notificationSettings = normalizeNotificationSettings(root.notificationSettings);
  return { schemaVersion: 1, messages, ...(notificationSettings ? { notificationSettings } : {}) };
}

function isValidReplyMarkup(value: unknown): value is TelegramReplyMarkup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const kb = (value as Record<string, unknown>).inline_keyboard;
  if (!Array.isArray(kb)) return false;
  return kb.every(
    (row) =>
      Array.isArray(row) &&
      row.every(
        (btn) =>
          !!btn &&
          typeof btn === 'object' &&
          !Array.isArray(btn) &&
          typeof (btn as Record<string, unknown>).text === 'string' &&
          typeof (btn as Record<string, unknown>).url === 'string' &&
          normalizeTelegramPhotoUrl((btn as Record<string, unknown>).url as string) !== undefined,
      ),
  );
}

export function pendingReceiptKeys(outbox: NotificationOutbox): Set<string> {
  return new Set(outbox.messages
    .filter(message => message.status !== 'delivered' && message.status !== 'discarded')
    .flatMap(message => message.receipts.map(receipt => receipt.key)));
}

// Reuse the existing offer cooldown without recording a discarded post as delivered.
export function historyForSelection(
  history: Record<string, NotifiedItem>,
  outbox: NotificationOutbox,
): Record<string, NotifiedItem> {
  const selectionHistory = { ...history };
  for (const message of outbox.messages) {
    if (message.status !== 'discarded') continue;
    for (const { key, entry } of message.receipts) {
      const currentTime = Date.parse(selectionHistory[key]?.timestamp ?? '');
      if (!Number.isFinite(currentTime) || Date.parse(entry.timestamp) > currentTime) {
        selectionHistory[key] = entry;
      }
    }
  }
  return selectionHistory;
}

export function enqueueMessage(
  outbox: NotificationOutbox,
  text: string,
  receipts: OutboxReceipt[],
  now = new Date(),
  photoUrl?: string,
  opts?: { replyMarkup?: TelegramReplyMarkup; disableNotification?: boolean },
): OutboxMessage | undefined {
  const alreadyQueued = pendingReceiptKeys(outbox);
  const freshReceipts = receipts.filter(receipt => !alreadyQueued.has(receipt.key));
  if (freshReceipts.length === 0) return undefined;
  const normalizedPhotoUrl = normalizeTelegramPhotoUrl(photoUrl);
  const photoSegment = normalizedPhotoUrl ? `\0${normalizedPhotoUrl}` : '';
  const receiptKeys = freshReceipts.map(receipt => receipt.key).join('\0');
  if (outbox.messages.some(message => message.status === 'discarded' &&
    message.text === text && message.photoUrl === normalizedPhotoUrl &&
    message.receipts.map(receipt => receipt.key).join('\0') === receiptKeys)) return undefined;
  const createdAt = now.toISOString();
  const id = createHash('sha256')
    .update(`${createdAt}\0${text}${photoSegment}\0${receiptKeys}`)
    .digest('hex').slice(0, 24);
  if (outbox.messages.some(message => message.id === id)) return undefined;
  const message: OutboxMessage = {
    id,
    createdAt,
    text,
    ...(normalizedPhotoUrl ? { photoUrl: normalizedPhotoUrl } : {}),
    ...(opts?.replyMarkup && isValidReplyMarkup(opts.replyMarkup) ? { replyMarkup: opts.replyMarkup } : {}),
    ...(opts?.disableNotification ? { disableNotification: true } : {}),
    receipts: freshReceipts,
    status: 'pending',
    attempts: 0,
  };
  outbox.messages.push(message);
  return message;
}

/** A prior `sending` record is ambiguous after a process restart. Never resend it silently. */
export function claimNextMessage(outbox: NotificationOutbox, now = new Date()): OutboxMessage | undefined {
  for (const message of outbox.messages) {
    if (message.status === 'sending') {
      message.status = 'uncertain';
      message.lastError = 'Previous process ended before the delivery result was committed.';
    }
  }
  const next = outbox.messages.find(message =>
    message.status === 'pending' && (!message.nextAttemptAt || Date.parse(message.nextAttemptAt) <= now.getTime()));
  if (!next) return undefined;
  next.status = 'sending';
  next.attempts += 1;
  next.claimedAt = now.toISOString();
  delete next.nextAttemptAt;
  delete next.lastError;
  return next;
}

export type DeliveryOutcome =
  | { kind: 'delivered' }
  | { kind: 'retry'; error: string; retryAt: Date }
  | { kind: 'blocked'; error: string }
  | { kind: 'uncertain'; error: string };

export function classifyDeliveryFailure(code: string | undefined, error: string, now = new Date()): DeliveryOutcome {
  const httpStatus = /^HTTP_(\d{3})$/.exec(code ?? '')?.[1];
  if (httpStatus === '429') return { kind: 'retry', error, retryAt: new Date(now.getTime() + 15 * 60 * 1000) };
  if (httpStatus && Number(httpStatus) >= 500) return { kind: 'uncertain', error };
  if (httpStatus) return { kind: 'blocked', error };
  return { kind: 'uncertain', error };
}

export function recordDeliveryOutcome(outbox: NotificationOutbox, id: string, outcome: DeliveryOutcome): OutboxMessage {
  const message = outbox.messages.find(item => item.id === id);
  if (!message || message.status !== 'sending') throw new Error(`No claimed outbox message: ${id}`);
  if (outcome.kind === 'delivered') {
    message.status = 'delivered';
    message.lastError = undefined;
  } else {
    message.status = outcome.kind === 'retry' ? 'pending' : outcome.kind;
    message.lastError = outcome.error;
    if (outcome.kind === 'retry') message.nextAttemptAt = outcome.retryAt.toISOString();
  }
  return message;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function pruneFinalized(
  outbox: NotificationOutbox,
  now = new Date(),
  { deliveredMs = 3 * DAY_MS, discardedMs = 30 * DAY_MS } = {},
): void {
  outbox.messages = outbox.messages.filter(message => {
    const age = now.getTime() - Date.parse(message.createdAt);
    if (message.status === 'delivered') return age <= deliveredMs;
    if (message.status === 'discarded') return age <= discardedMs;
    return true;
  });
}
