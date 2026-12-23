// Davriy yuborish sikli (022): fon jarayoni navbatni yuboradi; to'xtatilgach to'xtaydi. DB'siz (fake pool).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startNotifyLoop } from '../src/notify.js';

test('davriy sikl navbatdagi xabarni yuboradi va to\'xtatilganda to\'xtaydi', async () => {
  const sent: number[] = [];
  let pending = true;
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT n.id')) {
        if (!pending) return { rows: [], rowCount: 0 };
        pending = false;
        return { rows: [{ id: 1, text: 'salom', attempts: 0, telegram_id: 777 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  } as never;
  const fetchImpl = async (_u: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body).chat_id);
    return { ok: true, status: 200 };
  };
  const stop = startNotifyLoop(pool, 'tok', fetchImpl, 10);
  await new Promise((r) => setTimeout(r, 80));
  stop();
  assert.deepEqual(sent, [777]);
  const n = sent.length;
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(sent.length, n, 'to\'xtatilgandan keyin ham yuborildi');
});
