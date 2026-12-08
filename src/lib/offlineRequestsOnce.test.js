import { runOnce } from '../../lib/offlineRequests';

jest.mock('../../lib/firebaseAdmin', () => {
  const store = new Map();
  let queue = Promise.resolve();
  const ref = path => ({
    path,
    set: async data => { store.set(path, data); },
    delete: async () => { store.delete(path); },
  });
  return {
    __store: store,
    FieldValue: { serverTimestamp: () => 'now' },
    adminDb: {
      collection: name => ({ doc: id => ref(`${name}/${id}`) }),
      // Transactions run one after another, like Firestore's.
      runTransaction: fn => {
        const run = queue.then(() => fn({
          get: async target => ({ exists: store.has(target.path), data: () => store.get(target.path) }),
          set: (target, data) => store.set(target.path, data),
        }));
        queue = run.catch(() => {});
        return run;
      },
    },
  };
});

const { __store: store } = jest.requireMock('../../lib/firebaseAdmin');
const staff = { uid: 'u1' };
beforeEach(() => store.clear());

test('two tabs sending the same offline walk-in save it once', async () => {
  let runs = 0;
  let finish;
  const slow = () => new Promise(resolve => { runs += 1; finish = () => resolve({ reservationId: 'r1' }); });
  const first = runOnce(staff, 'abc', slow);
  const second = runOnce(staff, 'abc', slow);
  await expect(second).rejects.toMatchObject({ code: 'IN_PROGRESS', status: 503 });
  finish();
  await expect(first).resolves.toEqual({ reservationId: 'r1' });
  expect(runs).toBe(1);
  // Sent again later: the first result comes back, nothing is saved twice.
  await expect(runOnce(staff, 'abc', slow)).resolves.toEqual({ reservationId: 'r1', alreadySaved: true });
  expect(runs).toBe(1);
});

test('a refused change frees its id so it can be sent again', async () => {
  await expect(runOnce(staff, 'x1', async () => { throw new Error('Room taken'); })).rejects.toThrow('Room taken');
  await expect(runOnce(staff, 'x1', async () => ({ ok: 1 }))).resolves.toEqual({ ok: 1 });
});
