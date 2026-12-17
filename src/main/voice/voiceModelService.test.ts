import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { VoiceDownloadProgress } from "@shared/voice";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  VOICE_MODEL_FILE_BYTES,
  VOICE_MODEL_FILES,
  VOICE_MODEL_ID,
  VOICE_MODEL_REPO,
  VOICE_MODEL_REVISION,
  VOICE_PROGRESS_STEP,
  type VoiceModelFile,
  VoiceModelService,
} from "./voiceModelService";

function fakeFetch(bytes = 8): { fetchImpl: (url: string) => Promise<Response>; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetchImpl: async (url: string) => {
      urls.push(url);
      return new Response(new Uint8Array(bytes).fill(7), { status: 200 });
    },
  };
}

/** The pinned sizes over 10,000, rounded up: the model's shape, small enough to serve. */
const SMALL_BYTES = Object.fromEntries(
  VOICE_MODEL_FILES.map((file) => [file, Math.ceil(VOICE_MODEL_FILE_BYTES[file] / 10_000)]),
) as Record<VoiceModelFile, number>;

type Serving = {
  /** Chunk sizes the body cycles through; one entry larger than every file sends it whole. */
  chunks: number[];
  contentLength: boolean;
  /** Bytes served beyond (or short of) each file's pinned size. */
  extra: number;
};

/** The chunk ends a file's body reaches, in bytes from its start. */
function chunkEnds(size: number, chunks: number[]): number[] {
  const ends: number[] = [];
  let at = 0;
  for (let k = 0; at < size; k++) {
    at = Math.min(size, at + (chunks[k % chunks.length] as number));
    ends.push(at);
  }
  return ends;
}

/**
 * The model host stood in: each file's body streams in the given chunks and
 * only when the reader asks, so `beforeChunk` sees what the bar said once
 * the service handled every earlier chunk.
 */
function servedBy(
  serving: Serving,
  beforeChunk: (file: VoiceModelFile, delivered: number) => void,
): (url: string) => Promise<Response> {
  return async (url) => {
    const file = url.split(`/resolve/${VOICE_MODEL_REVISION}/`)[1] as VoiceModelFile;
    const size = SMALL_BYTES[file] + serving.extra;
    const ends = chunkEnds(size, serving.chunks);
    let next = 0;
    let delivered = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          beforeChunk(file, delivered);
          const end = ends[next++];
          if (end === undefined) {
            controller.close();
            return;
          }
          controller.enqueue(new Uint8Array(end - delivered).fill(7));
          delivered = end;
        },
      },
      { highWaterMark: 0 },
    );
    const headers: Record<string, string> = serving.contentLength
      ? { "content-length": String(size) }
      : {};
    return new Response(body, { status: 200, headers });
  };
}

describe("VoiceModelService", () => {
  // Outside issue #1498: the bar counted finished files, so it read 71% once
  // the five small files were in, before the 1.27 GB encoder had sent a byte.
  it("bar follows the bytes received across the missing files, for every set of them (#1498)", async () => {
    const root = scratchDir("infinitary-voice-bytes-");
    const servings: Serving[] = [];
    for (const contentLength of [false, true])
      for (const chunks of [[Number.MAX_SAFE_INTEGER], [1, 7, 1_000, 4_096]])
        for (const extra of [0, 1, -1]) servings.push({ chunks, contentLength, extra });
    const failures: string[] = [];
    let cases = 0;
    for (let set = 1; set < 2 ** VOICE_MODEL_FILES.length; set++) {
      const missing = VOICE_MODEL_FILES.filter((_, i) => set & (1 << i));
      const runBytes = missing.reduce((sum, file) => sum + SMALL_BYTES[file], 0);
      const bytesAhead = (file: VoiceModelFile) =>
        missing
          .slice(0, missing.indexOf(file))
          .reduce((sum, earlier) => sum + SMALL_BYTES[earlier], 0);
      for (const serving of servings) {
        const name = `set ${set}, ${JSON.stringify(serving)}`;
        const dir = join(root, String(cases++));
        for (const file of VOICE_MODEL_FILES.filter((file) => !missing.includes(file))) {
          const path = join(dir, VOICE_MODEL_ID, file);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, "x");
        }
        const events: VoiceDownloadProgress[] = [];
        const service = new VoiceModelService(dir, {
          fileBytes: SMALL_BYTES,
          fetchImpl: servedBy(serving, (file, delivered) => {
            const received = (bytesAhead(file) + Math.min(delivered, SMALL_BYTES[file])) / runBytes;
            const bar = events.at(-1)?.fraction ?? 0;
            if (received - bar >= VOICE_PROGRESS_STEP)
              failures.push(`${name}: ${file} at ${delivered} B received ${received}, bar ${bar}`);
          }),
        });
        await service.ensureModel((progress) => events.push(progress));

        let last = 0;
        for (const event of events) {
          const file = event.file as VoiceModelFile;
          const size = SMALL_BYTES[file];
          const reached = new Set([
            ...chunkEnds(size + serving.extra, serving.chunks).map((end) => Math.min(end, size)),
            size,
          ]);
          const bytes = Math.round(event.fraction * runBytes);
          if (
            event.fileIndex !== missing.indexOf(file) ||
            event.fileCount !== missing.length ||
            event.fraction !== bytes / runBytes ||
            !reached.has(bytes - bytesAhead(file)) ||
            event.fraction < last ||
            event.fraction > 1
          )
            failures.push(`${name}: ${JSON.stringify(event)} after ${last}`);
          last = event.fraction;
        }
        if (last !== 1 || events.at(-1)?.file !== missing.at(-1))
          failures.push(`${name}: ended at ${JSON.stringify(events.at(-1))}`);
      }
    }
    expect(cases).toBe(127 * servings.length);
    expect(failures.slice(0, 5)).toEqual([]);
  }, 60_000);

  // The fix for outside issue #1498 also bounds the window's messages: an
  // event per network chunk sent about 20,000 for the whole model.
  it("sends one progress event per 0.1% of the run's bytes and one per file's end (#1498)", async () => {
    const chunks = [64];
    const events: VoiceDownloadProgress[] = [];
    const service = new VoiceModelService(scratchDir("infinitary-voice-step-"), {
      fileBytes: SMALL_BYTES,
      fetchImpl: servedBy({ chunks, contentLength: true, extra: 0 }, () => {}),
    });
    await service.ensureModel((progress) => events.push(progress));
    const chunkCount = VOICE_MODEL_FILES.reduce(
      (sum, file) => sum + chunkEnds(SMALL_BYTES[file], chunks).length,
      0,
    );
    expect(chunkCount).toBeGreaterThan(2_000);
    expect(events.length).toBeLessThanOrEqual(1 / VOICE_PROGRESS_STEP + VOICE_MODEL_FILES.length);
    expect(events.at(-1)?.fraction).toBe(1);
  });

  it("downloads exactly the pinned manifest from the pinned revision", async () => {
    const dir = scratchDir("infinitary-voice-");
    const { fetchImpl, urls } = fakeFetch();
    const service = new VoiceModelService(dir, { fetchImpl });
    expect(await service.modelReady()).toBe(false);
    const fractions: number[] = [];
    await service.ensureModel((progress) => fractions.push(progress.fraction));
    expect(await service.modelReady()).toBe(true);
    expect(urls).toHaveLength(VOICE_MODEL_FILES.length);
    for (const url of urls) {
      expect(url).toContain(`${VOICE_MODEL_REPO}/resolve/${VOICE_MODEL_REVISION}/`);
    }
    expect(fractions.at(-1)).toBe(1);
    await service.ensureModel();
    expect(urls).toHaveLength(VOICE_MODEL_FILES.length);
  });

  it("never leaves a partial file behind on failure", async () => {
    const dir = scratchDir("infinitary-voice-");
    let calls = 0;
    const service = new VoiceModelService(dir, {
      fetchImpl: async () => {
        calls += 1;
        if (calls > 2) throw new Error("network down");
        return new Response(new Uint8Array(4), { status: 200 });
      },
    });
    await expect(service.ensureModel()).rejects.toThrow("network down");
    expect(await service.modelReady()).toBe(false);
    const files = await readdir(dir, { recursive: true });
    expect(files.filter((file) => String(file).endsWith(".partial"))).toEqual([]);
  });

  it("resolves protocol paths inside the models dir only", async () => {
    const dir = scratchDir("infinitary-voice-");
    const service = new VoiceModelService(dir, fakeFetch());
    expect(service.resolveModelFile("/whisper-large-v3-turbo/config.json")).toBe(
      join(dir, "whisper-large-v3-turbo/config.json"),
    );
    expect(() => service.resolveModelFile("/../outside.txt")).toThrow(/outside/);
    expect(() => service.resolveModelFile("/%2e%2e/outside.txt")).toThrow(/outside/);
  });

  it("writes only manifest files - no audio ever lands on disk (D-13)", async () => {
    const dir = scratchDir("infinitary-voice-");
    const service = new VoiceModelService(dir, fakeFetch());
    await service.ensureModel();
    const entries = (await readdir(dir, { recursive: true })) as string[];
    const files: string[] = [];
    for (const entry of entries) {
      const info = await stat(join(dir, String(entry)));
      if (info.isFile()) files.push(String(entry).replace(/\\/g, "/"));
    }
    expect(files.sort()).toEqual(
      VOICE_MODEL_FILES.map((file) => `whisper-large-v3-turbo/${file}`).sort(),
    );
    // And the content is the fetched model bytes, not anything recorded.
    const sample = await readFile(join(dir, "whisper-large-v3-turbo/config.json"));
    expect([...sample.subarray(0, 2)]).toEqual([7, 7]);
  });

  it("single-flights concurrent downloads", async () => {
    const dir = scratchDir("infinitary-voice-");
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(4).fill(1), { status: 200 }));
    const service = new VoiceModelService(dir, { fetchImpl });
    await Promise.all([service.ensureModel(), service.ensureModel()]);
    expect(fetchImpl).toHaveBeenCalledTimes(VOICE_MODEL_FILES.length);
  });
});
