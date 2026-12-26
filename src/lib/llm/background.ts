import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<true>();

/**
 * Marks unattended work. The router then leaves out subscription CLIs: their terms and token
 * overhead suit a person at the keyboard, not a task that runs all night.
 */
export function runInBackground<T>(work: () => Promise<T>): Promise<T> {
  return storage.run(true, work);
}

export function isBackground(): boolean {
  return storage.getStore() === true;
}
