import config from '../google-api-config.js';

function mapValues(object, fn) {
  return Object.fromEntries(Object.entries(object).map(([k, v]) => [k, fn(v)]));
}

// Only the app's JSON fields are decoded. Never coerce Firestore-specific types on a rewrite.
function decode(value) {
  if ('mapValue' in value) return mapValues(value.mapValue.fields ?? {}, decode);
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decode);
  if ('integerValue' in value && Number.isSafeInteger(Number(value.integerValue))) return Number(value.integerValue);
  if ('doubleValue' in value && Number.isFinite(value.doubleValue)) return value.doubleValue;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('stringValue' in value) return value.stringValue;
  throw new Error('Unsupported Firestore field type; refusing to convert it.');
}

function encode(value) {
  if (value === null) return { nullValue: null };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  switch (typeof value) {
    case 'object': return { mapValue: { fields: mapValues(value, encode) } };
    case 'boolean': return { booleanValue: value };
    case 'string': return { stringValue: value };
    case 'number': if (Number.isFinite(value)) return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  throw new Error('Invalid value for Firestore');
}

async function readDocument({ uid, token }, request) {
  const project = config.firebaseConfig.projectId;
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${encodeURIComponent(uid)}/academical/state`);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const read = await request(url.href, { headers, signal: AbortSignal.timeout(20000) });
  if (read.status === 404) throw new Error('No cloud state. Sign in and sync in the web app first.');
  if (!read.ok) throw new Error(`Firestore read failed (${read.status})`);
  const document = await read.json();
  if (!document.fields?.events?.arrayValue || !document.updateTime) throw new Error('Invalid cloud calendar state');
  return { document, url, headers };
}

// Keep Firestore's typed values, including fields this CLI doesn't interpret.
export async function snapshotDocument(auth, request = fetch) {
  const { document } = await readDocument(auth, request);
  return document;
}

export async function runWithState(auth, action, dryRun = false, request = fetch) {
  const { document, url, headers } = await readDocument(auth, request);
  const { fields, updateTime } = document;
  const state = {};
  for (const key of ['events', 'paperTasks', 'customCalendars', 'calendarOrderIds', 'calendarNameOverrides', 'calendarColorOverrides', 'archivedCalendarIds', 'deletedCalendarIds']) {
    if (fields[key]) state[key] = decode(fields[key]);
  }
  const before = structuredClone(state);
  const result = action(state);
  const changes = Object.fromEntries(Object.entries(state).filter(([key, value]) => JSON.stringify(before[key]) !== JSON.stringify(value)));
  if (dryRun) return { dryRun: true, result };
  if (!Object.keys(changes).length) return result;
  changes.updatedAt = new Date().toISOString();
  // Atomic compare-and-swap: do not replay an agent's decision against different data.
  url.searchParams.set('currentDocument.updateTime', updateTime);
  for (const key of Object.keys(changes)) url.searchParams.append('updateMask.fieldPaths', key);
  const write = await request(url.href, { method: 'PATCH', headers, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ fields: mapValues(changes, encode) }) });
  if (!write.ok) {
    const error = await write.json().catch(() => ({}));
    if ([409, 412].includes(write.status) || error.error?.status === 'FAILED_PRECONDITION') {
      throw new Error('Calendar changed concurrently. Re-query before retrying.');
    }
    throw new Error(`Firestore write failed (${write.status})`);
  }
  return result;
}
