export const OFFLINE_QUEUE_MAX_ITEMS = 100;
export const OFFLINE_QUEUE_MAX_BYTES = 256 * 1024;
const DATABASE_NAME = "qr-autonomous-terminal-offline-v1";
const DATABASE_VERSION = 1;

export type OfflineEventType = "clock_in" | "break_start" | "break_end" | "clock_out";
export type OfflineCapturePayload = {
  employeeQrHash: string;
  capturedAtLocal: string;
  localTimeZone: string;
  eventType: OfflineEventType;
  breakRuleId: null;
};
export type OfflineCaptureHeader = {
  id: string;
  sequence: number;
  leaseId: string;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
  bytes: number;
};
export type StoredOfflineCapture = OfflineCaptureHeader & { payload: OfflineCapturePayload };

let databasePromise: Promise<IDBDatabase> | null = null;

export function offlineQueueWouldBeFull(count: number, usedBytes: number, additionBytes = 0) {
  return count >= OFFLINE_QUEUE_MAX_ITEMS || usedBytes + additionBytes > OFFLINE_QUEUE_MAX_BYTES;
}

function openDatabase() {
  if (!globalThis.indexedDB || !globalThis.crypto?.subtle) throw new Error("El almacenamiento cifrado no está disponible en este navegador seguro.");
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("keys")) db.createObjectStore("keys");
      if (!db.objectStoreNames.contains("capability")) db.createObjectStore("capability");
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("captures")) db.createObjectStore("captures", { keyPath: "id" });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); databasePromise = null; };
      resolve(request.result);
    };
    request.onerror = () => { databasePromise = null; reject(request.error ?? new Error("No se pudo abrir el almacenamiento offline.")); };
    request.onblocked = () => reject(new Error("Cierra otras pestañas de la terminal para actualizar el almacenamiento offline."));
  });
  return databasePromise;
}

function requestValue<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falló una operación de almacenamiento offline."));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Falló una transacción offline."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Se canceló una transacción offline."));
  });
}

async function encryptionKey(create: boolean) {
  const db = await openDatabase();
  const readTransaction = db.transaction("keys", "readonly");
  const readDone = transactionDone(readTransaction);
  let key = await requestValue<CryptoKey | undefined>(readTransaction.objectStore("keys").get("aes-gcm-v1"));
  await readDone;
  if (!key && create) {
    const candidate = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const writeTransaction = db.transaction("keys", "readwrite");
    const writeDone = transactionDone(writeTransaction);
    const write = writeTransaction.objectStore("keys").add(candidate, "aes-gcm-v1");
    try {
      await requestValue(write);
      await writeDone;
      key = candidate;
    } catch {
      try { await writeDone; } catch { /* A concurrent tab may have written the key first. */ }
      const retry = db.transaction("keys", "readonly");
      const retryDone = transactionDone(retry);
      key = await requestValue<CryptoKey | undefined>(retry.objectStore("keys").get("aes-gcm-v1"));
      await retryDone;
    }
  }
  if (!key) throw new Error("La clave de cifrado local no está disponible; se conserva la cola sin modificar.");
  return key;
}

async function encrypt(value: unknown, additionalData: string) {
  const key = await encryptionKey(true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(additionalData) }, key, data);
  return { iv: iv.buffer.slice(0), ciphertext, bytes: iv.byteLength + ciphertext.byteLength };
}

async function decrypt<T>(record: { iv: ArrayBuffer; ciphertext: ArrayBuffer }, additionalData: string): Promise<T> {
  const key = await encryptionKey(false);
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: new Uint8Array(record.iv), additionalData: new TextEncoder().encode(additionalData),
  }, key, record.ciphertext);
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

export async function saveOfflineCapability<T>(value: T) {
  const db = await openDatabase();
  const encrypted = await encrypt(value, "capability-v1");
  const transaction = db.transaction("capability", "readwrite");
  transaction.objectStore("capability").put(encrypted, "active");
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("No se pudo guardar la autorización offline."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Se canceló el guardado de la autorización offline."));
  });
}

export async function loadOfflineCapability<T>() {
  const db = await openDatabase();
  const transaction = db.transaction("capability", "readonly");
  const done = transactionDone(transaction);
  const encrypted = await requestValue<{ iv: ArrayBuffer; ciphertext: ArrayBuffer } | undefined>(transaction.objectStore("capability").get("active"));
  await done;
  return encrypted ? decrypt<T>(encrypted, "capability-v1") : null;
}

export async function enqueueOfflineCapture(
  id: string,
  leaseId: string,
  payload: OfflineCapturePayload,
) {
  const encrypted = await encrypt(payload, `${id}:${leaseId}`);
  const db = await openDatabase();
  return new Promise<OfflineCaptureHeader>((resolve, reject) => {
    const transaction = db.transaction(["captures", "meta"], "readwrite");
    const captures = transaction.objectStore("captures");
    const meta = transaction.objectStore("meta");
    const allRequest = captures.getAll() as IDBRequest<OfflineCaptureHeader[]>;
    const sequenceRequest = meta.get("nextSequence") as IDBRequest<number | undefined>;
    let all: OfflineCaptureHeader[] | undefined;
    let priorSequence: number | undefined;
    let result: OfflineCaptureHeader | undefined;
    let failed: Error | undefined;
    const prepare = () => {
      if (!all || sequenceRequest.readyState !== "done" || result || failed) return;
      const usedBytes = all.reduce((sum, item) => sum + item.bytes, 0);
      if (offlineQueueWouldBeFull(all.length, usedBytes, encrypted.bytes)) {
        failed = new Error("El almacenamiento offline está lleno; conecta la terminal antes de capturar más movimientos.");
        transaction.abort();
        return;
      }
      const sequence = (priorSequence ?? 0) + 1;
      result = { id, sequence, leaseId, ...encrypted };
      captures.add(result);
      meta.put(sequence, "nextSequence");
    };
    allRequest.onsuccess = () => { all = allRequest.result; prepare(); };
    sequenceRequest.onsuccess = () => { priorSequence = sequenceRequest.result; prepare(); };
    allRequest.onerror = sequenceRequest.onerror = () => { failed = new Error("No se pudo consultar la capacidad de la cola offline."); transaction.abort(); };
    transaction.oncomplete = () => result ? resolve(result) : reject(new Error("No se guardó el movimiento offline."));
    transaction.onerror = transaction.onabort = () => reject(failed ?? transaction.error ?? new Error("No se pudo guardar el movimiento offline."));
  });
}

export async function listOfflineCaptures() {
  const db = await openDatabase();
  const transaction = db.transaction("captures", "readonly");
  const done = transactionDone(transaction);
  const headers = await requestValue<OfflineCaptureHeader[]>(transaction.objectStore("captures").getAll());
  await done;
  const records = await Promise.all(headers.map(async (header) => ({
    ...header,
    payload: await decrypt<OfflineCapturePayload>(header, `${header.id}:${header.leaseId}`),
  })));
  return records.sort((a, b) => a.sequence - b.sequence);
}

export async function offlineQueueCapacity() {
  const db = await openDatabase();
  const transaction = db.transaction("captures", "readonly");
  const done = transactionDone(transaction);
  const captures = await requestValue<OfflineCaptureHeader[]>(transaction.objectStore("captures").getAll());
  await done;
  const usedBytes = captures.reduce((sum, item) => sum + item.bytes, 0);
  return {
    count: captures.length,
    usedBytes,
    availableItems: Math.max(0, OFFLINE_QUEUE_MAX_ITEMS - captures.length),
    availableBytes: Math.max(0, OFFLINE_QUEUE_MAX_BYTES - usedBytes),
    full: captures.length >= OFFLINE_QUEUE_MAX_ITEMS || usedBytes >= OFFLINE_QUEUE_MAX_BYTES,
  };
}
