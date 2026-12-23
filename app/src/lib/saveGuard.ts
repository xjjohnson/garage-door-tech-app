/**
 * Saving work on this phone. A save that fails (phone storage full, a storage
 * error) used to vanish without a word. Now the newest value per store is kept
 * in memory, the banner says what didn't save, and "Try again" writes it once more.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

type Failed = { label: string; value: string };
const failed = new Map<string, Failed>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/** Writes one store to the phone. On failure the store is remembered as unsaved until a later write or a retry works. */
export function saveLocal(key: string, label: string, value: string): Promise<void> {
  return Promise.resolve()
    .then(() => AsyncStorage.setItem(key, value))
    .then(
    () => {
      if (failed.delete(key)) tell();
    },
    () => {
      failed.set(key, { label, value });
      tell();
    },
  );
}

/** Names of the stores that didn't save, in the order they failed. */
export function unsavedLabels(): string[] {
  return [...new Set([...failed.values()].map((f) => f.label))];
}

/** Writes every unsaved store once more. Returns how many still fail. */
export async function retryUnsaved(): Promise<number> {
  const again = [...failed.entries()];
  await Promise.all(again.map(([key, f]) => saveLocal(key, f.label, f.value)));
  return failed.size;
}

export function onUnsavedChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** For tests. */
export function resetSaveGuard() {
  failed.clear();
  tell();
}
