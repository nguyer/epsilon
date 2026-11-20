import { convertPcm, type PcmFormat } from "./pcm";
const scope = self as unknown as {
  onmessage:
    | ((
        event: MessageEvent<{ id: number; data: ArrayBuffer; info: PcmFormat }>,
      ) => void)
    | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};
scope.onmessage = ({ data: { id, data, info } }) => {
  try {
    const channels = convertPcm(data, info);
    scope.postMessage(
      { id, channels },
      channels.map((channel) => channel.buffer),
    );
  } catch (error) {
    scope.postMessage({ id, error: (error as Error).message });
  }
};
