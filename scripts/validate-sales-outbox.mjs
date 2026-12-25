import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.argv[1], '..', '..');
const outboxPath = resolve(root, 'sales', 'data', 'notification-outbox.json');
const dealsPath = resolve(root, 'sales', 'data', 'deals.json');

const errors = [];

if (!existsSync(outboxPath)) {
  errors.push('missing sales/data/notification-outbox.json');
} else {
  try {
    const outbox = JSON.parse(readFileSync(outboxPath, 'utf8'));
    const messages = Array.isArray(outbox.messages) ? outbox.messages : [];
    const stuck = messages.filter((m) => m.status === 'uncertain' || m.status === 'blocked');
    if (stuck.length > 0) {
      errors.push(`${stuck.length} outbox message(s) are uncertain/blocked: ${stuck.map((m) => m.id).join(', ')}`);
    }
    const invalid = messages.filter((m) => !['pending', 'sending', 'delivered', 'blocked', 'uncertain', 'discarded'].includes(m.status));
    if (invalid.length > 0) {
      errors.push(`${invalid.length} outbox message(s) have an unknown status`);
    }
  } catch (error) {
    errors.push(`invalid notification-outbox.json: ${error.message}`);
  }
}

if (!existsSync(dealsPath)) {
  errors.push('missing sales/data/deals.json');
} else {
  try {
    const deals = JSON.parse(readFileSync(dealsPath, 'utf8'));
    if (typeof deals.lastUpdated !== 'string' || !deals.lastUpdated) {
      errors.push('sales/data/deals.json must contain a lastUpdated timestamp');
    }
    const hasDeals = ['steam', 'gamepass', 'playstation'].some((key) => Array.isArray(deals[key]) && deals[key].length > 0);
    if (!hasDeals) {
      errors.push('sales/data/deals.json must contain at least one non-empty deals collection');
    }
  } catch (error) {
    errors.push(`invalid deals.json: ${error.message}`);
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Sales outbox and data contract passed.');
}