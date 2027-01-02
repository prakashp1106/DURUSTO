/**
 * Automated Firestore Index Configuration Validator (CI & local).
 *
 * Verifies WITHOUT deploying anything:
 *  1. `firestore.indexes.json` is valid JSON with expected top-level shape
 *  2. Every index entry has valid collectionGroup, queryScope, and ordered fields
 *  3. Zero duplicate composite index definitions
 *  4. All required `complaints` composite query indexes are present
 *  5. `firebase.json` references `firestore.indexes.json` for the DURUSTO named database
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

interface IndexField {
  fieldPath: string;
  order?: 'ASCENDING' | 'DESCENDING';
  arrayConfig?: 'CONTAINS';
}

interface FirestoreIndexDef {
  collectionGroup: string;
  queryScope: 'COLLECTION' | 'COLLECTION_GROUP';
  fields: IndexField[];
}

interface IndexesFile {
  indexes: FirestoreIndexDef[];
  fieldOverrides?: unknown[];
}

interface FirebaseConfigFile {
  firestore?: Array<{
    database?: string;
    rules?: string;
    indexes?: string;
  }>;
}

const REQUIRED_DB_ID = 'ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9';
const EXPECTED_INDEXES_FILE = 'firestore.indexes.json';

const REQUIRED_COMPLAINT_INDEXES: string[][] = [
  ['repairId', 'legalHold'],
  ['customerUid', 'status'],
  ['assignedProId', 'status'],
  ['status', 'category'],
  ['status', 'severity'],
  ['category', 'severity'],
  ['status', 'category', 'severity'],
];

function canonicalKey(def: FirestoreIndexDef): string {
  const fieldsSig = def.fields
    .map((f) => `${f.fieldPath}:${f.order || f.arrayConfig || 'NONE'}`)
    .join(',');
  return `${def.collectionGroup}|${def.queryScope}|${fieldsSig}`;
}

export function validateFirestoreIndexes(opts?: {
  indexesRaw?: string;
  firebaseConfigRaw?: string;
}): { totalIndexes: number; complaintIndexes: number } {
  const indexesRaw = opts?.indexesRaw ?? fs.readFileSync(EXPECTED_INDEXES_FILE, 'utf8');
  const firebaseConfigRaw = opts?.firebaseConfigRaw ?? fs.readFileSync('firebase.json', 'utf8');

  let parsedIndexes: IndexesFile;
  try {
    parsedIndexes = JSON.parse(indexesRaw) as IndexesFile;
  } catch (err) {
    throw new Error(`Invalid JSON in ${EXPECTED_INDEXES_FILE}: ${err instanceof Error ? err.message : String(err)}`);
  }

  assert.ok(parsedIndexes && typeof parsedIndexes === 'object', 'Root must be a JSON object');
  assert.ok(Array.isArray(parsedIndexes.indexes), '`indexes` must be an array');
  assert.ok(parsedIndexes.indexes.length > 0, '`indexes` must not be empty');
  if (parsedIndexes.fieldOverrides !== undefined) {
    assert.ok(Array.isArray(parsedIndexes.fieldOverrides), '`fieldOverrides` must be an array when present');
  }

  const seen = new Set<string>();
  const validScopes = new Set(['COLLECTION', 'COLLECTION_GROUP']);
  const validOrders = new Set(['ASCENDING', 'DESCENDING']);

  for (let i = 0; i < parsedIndexes.indexes.length; i += 1) {
    const def = parsedIndexes.indexes[i];
    assert.ok(def && typeof def === 'object', `indexes[${i}] must be an object`);
    assert.ok(
      typeof def.collectionGroup === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(def.collectionGroup),
      `indexes[${i}].collectionGroup is invalid`
    );
    assert.ok(validScopes.has(def.queryScope), `indexes[${i}].queryScope must be COLLECTION or COLLECTION_GROUP`);
    assert.ok(Array.isArray(def.fields) && def.fields.length >= 2, `indexes[${i}].fields must contain >= 2 fields`);

    const fieldNames = new Set<string>();
    for (let j = 0; j < def.fields.length; j += 1) {
      const f = def.fields[j];
      assert.ok(f && typeof f === 'object', `indexes[${i}].fields[${j}] must be an object`);
      assert.ok(
        typeof f.fieldPath === 'string' && f.fieldPath.length >= 1 && f.fieldPath.length <= 128,
        `indexes[${i}].fields[${j}].fieldPath is invalid`
      );
      assert.ok(!fieldNames.has(f.fieldPath), `Duplicate fieldPath "${f.fieldPath}" in indexes[${i}]`);
      fieldNames.add(f.fieldPath);
      const hasOrder = typeof f.order === 'string' && validOrders.has(f.order);
      const hasArray = f.arrayConfig === 'CONTAINS';
      assert.ok(hasOrder !== hasArray, `indexes[${i}].fields[${j}] must define exactly one of order or arrayConfig`);
    }

    const key = canonicalKey(def);
    assert.ok(!seen.has(key), `Duplicate composite index definition detected: ${key}`);
    seen.add(key);
  }

  // Verify every required complaints composite index exists
  const complaintKeys = new Set(
    parsedIndexes.indexes
      .filter((def) => def.collectionGroup === 'complaints' && def.queryScope === 'COLLECTION')
      .map((def) => def.fields.map((f) => `${f.fieldPath}:${f.order || ''}`).join(','))
  );
  for (const required of REQUIRED_COMPLAINT_INDEXES) {
    const sig = required.map((f) => `${f}:ASCENDING`).join(',');
    assert.ok(
      complaintKeys.has(sig),
      `Missing required complaints composite index: (${required.join(', ')})`
    );
  }

  // Verify firebase.json references firestore.indexes.json for the target database
  let parsedFb: FirebaseConfigFile;
  try {
    parsedFb = JSON.parse(firebaseConfigRaw) as FirebaseConfigFile;
  } catch (err) {
    throw new Error(`Invalid JSON in firebase.json: ${err instanceof Error ? err.message : String(err)}`);
  }
  assert.ok(Array.isArray(parsedFb.firestore), 'firebase.json.firestore must be an array');
  const dbEntry = parsedFb.firestore.find((entry) => entry.database === REQUIRED_DB_ID);
  assert.ok(dbEntry, `firebase.json missing Firestore entry for database "${REQUIRED_DB_ID}"`);
  assert.equal(
    dbEntry.indexes,
    EXPECTED_INDEXES_FILE,
    `firebase.json must reference "${EXPECTED_INDEXES_FILE}" for database "${REQUIRED_DB_ID}"`
  );

  return {
    totalIndexes: parsedIndexes.indexes.length,
    complaintIndexes: complaintKeys.size,
  };
}

// Run as CLI when executed directly
if (process.argv[1]?.includes('validate-firestore-indexes')) {
  const result = validateFirestoreIndexes();
  console.log(
    `PASS firestore.indexes.json valid (${result.totalIndexes} composite indexes, ${result.complaintIndexes} complaints indexes, firebase.json mapping OK)`
  );
}
