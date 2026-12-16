import { describe, it, expect } from "vitest";
import type { Checkpoint, CheckpointMetadata } from "@langchain/langgraph";
import { SqliteCheckpointSaver } from "../checkpointer";

const cp = (id: string) => ({ v: 1, id, ts: new Date().toISOString(), channel_values: {}, channel_versions: {}, versions_seen: {} }) as unknown as Checkpoint;
const meta = (step: number, source: string) => ({ source, step, parents: {} }) as unknown as CheckpointMetadata;

async function seed(thread: string) {
  const saver = new SqliteCheckpointSaver();
  for (const [i, id] of ["c1", "c2", "c3"].entries()) {
    await saver.put({ configurable: { thread_id: thread, checkpoint_ns: "" } }, cp(id), meta(i, i === 1 ? "fork" : "loop"));
  }
  return saver;
}

async function ids(gen: AsyncIterable<{ checkpoint: Checkpoint }>) {
  const out: string[] = [];
  for await (const t of gen) out.push(t.checkpoint.id);
  return out;
}

describe("SqliteCheckpointSaver.putWrites", () => {
  it("persists an undefined write value as null instead of throwing on bind", async () => {
    const saver = new SqliteCheckpointSaver();
    const thread = `t-writes-${Date.now()}`;
    await saver.put({ configurable: { thread_id: thread, checkpoint_ns: "" } }, cp("w1"), meta(0, "loop"));
    const config = { configurable: { thread_id: thread, checkpoint_ns: "", checkpoint_id: "w1" } };
    await expect(saver.putWrites(config, [["chan", undefined]], "task-1")).resolves.toBeUndefined();
    const tuple = await saver.getTuple(config);
    expect(tuple?.pendingWrites).toEqual([["task-1", "chan", null]]);
  });
});

describe("SqliteCheckpointSaver.list", () => {
  it("returns newest first and honours limit, before and filter", async () => {
    const thread = `t-list-${Date.now()}`;
    const saver = await seed(thread);
    const config = { configurable: { thread_id: thread, checkpoint_ns: "" } };
    expect(await ids(saver.list(config))).toEqual(["c3", "c2", "c1"]);
    expect(await ids(saver.list(config, { limit: 2 }))).toEqual(["c3", "c2"]);
    expect(await ids(saver.list(config, { before: { configurable: { checkpoint_id: "c3" } } }))).toEqual(["c2", "c1"]);
    expect(await ids(saver.list(config, { before: { configurable: { checkpoint_id: "c3" } }, limit: 1 }))).toEqual(["c2"]);
    expect(await ids(saver.list(config, { filter: { source: "fork" } }))).toEqual(["c2"]);
  });
});
