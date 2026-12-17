// Finding faces takes seconds of solid work; here it does not hold up the page.
import { analyze, type Analysis } from './analyze';

export interface Job {
  id: number;
  bitmap: ImageBitmap;
  base: string;
}
export type Reply = { id: number } & (
  | { progress: number }
  | { analysis: Analysis }
  | { error: string }
);

// MediaPipe loads its runtime once per model and throws the result away in between, but a module
// only ever runs the first time. It calls this, if present, instead of importing by itself.
Object.assign(self, {
  import: async (url: string) => {
    const runtime = (await import(/* @vite-ignore */ url)) as { default: unknown };
    Object.assign(self, { ModuleFactory: runtime.default });
  },
});

const post = (reply: Reply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

self.onmessage = async ({ data: { id, bitmap, base } }: MessageEvent<Job>) => {
  try {
    const analysis = await analyze(bitmap, base, (progress) => post({ id, progress }));
    post({ id, analysis }, [analysis.maskA.buffer, analysis.maskB.buffer, analysis.maskC.buffer, analysis.maskD.buffer]);
  } catch (e) {
    post({ id, error: String(e) });
  } finally {
    bitmap.close();
  }
};
