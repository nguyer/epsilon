export type UploadBatch = {
  names: (string | null)[];
  index: number;
  percent?: number;
  cancel?: (index: number) => void;
};

export function createUploadBatch(
  files: File[],
  publish: (state: UploadBatch) => void,
) {
  const controllers = files.map(() => new AbortController());
  let state: UploadBatch = {
    names: files.map((file) => file.name),
    index: 0,
    cancel(index) {
      if (
        index < state.index ||
        (index === state.index && state.percent === 100)
      )
        return;
      controllers[index].abort();
      state = {
        ...state,
        names: state.names.map((name, i) => (i === index ? null : name)),
      };
      publish(state);
    },
  };
  if (files.length) publish(state);
  return async function runFile(
    index: number,
    upload: (
      report: (percent: number) => void,
      signal: AbortSignal,
    ) => Promise<void>,
  ) {
    const { signal } = controllers[index];
    if (signal.aborted) return;
    const report = (percent?: number) => {
      state = { ...state, index, percent };
      publish(state);
    };
    report();
    try {
      await upload(report, signal);
      report(100);
    } catch (error) {
      if (!signal.aborted || error !== signal.reason) throw error;
    }
  };
}
